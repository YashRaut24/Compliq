const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const { app } = require("../app");
const User = require("../models/User");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const { parseComplaintCsv } = require("../services/complaintCsv");
const { signAuthToken } = require("../services/auth");

function queryChain(value, recorder) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    skip(n) {
      if (recorder) recorder.skip = n;
      return this;
    },
    limit(n) {
      if (recorder) recorder.limit = n;
      return this;
    },
    lean: async () => value,
  };
}

function invokeApp({ method = "GET", url, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = {};
    for (const [k, v] of Object.entries(headers)) {
      req.headers[k.toLowerCase()] = v;
    }
    req.socket = { remoteAddress: "127.0.0.1" };
    req.connection = req.socket;
    req.httpVersion = "1.1";
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    let payloadBuffer = null;
    if (body !== undefined) {
      const jsonStr = typeof body === "string" ? body : JSON.stringify(body);
      payloadBuffer = Buffer.from(jsonStr, "utf8");
      if (!req.headers["content-type"]) {
        req.headers["content-type"] = "application/json";
      }
      req.headers["content-length"] = String(payloadBuffer.length);
    }

    const res = new EventEmitter();
    const resHeaders = new Map();
    const chunks = [];
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;
    res.setHeader = (name, value) => {
      resHeaders.set(name.toLowerCase(), value);
      return res;
    };
    res.getHeader = (name) => resHeaders.get(name.toLowerCase());
    res.hasHeader = (name) => resHeaders.has(name.toLowerCase());
    res.removeHeader = (name) => {
      resHeaders.delete(name.toLowerCase());
    };
    res.getHeaders = () => Object.fromEntries(resHeaders.entries());
    res.getHeaderNames = () => Array.from(resHeaders.keys());
    res.writeHead = (statusCode, reasonOrHeaders, maybeHeaders) => {
      res.statusCode = statusCode;
      const hdrs =
        typeof reasonOrHeaders === "object" ? reasonOrHeaders : maybeHeaders;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          res.setHeader(k, v);
        }
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return true;
    };
    res.end = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      res.headersSent = true;
      res.writableEnded = true;
      res.emit("finish");
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({ status: res.statusCode, headers: resHeaders, body: parsed });
      return res;
    };

    if (payloadBuffer) {
      req.push(payloadBuffer);
    }
    req.push(null);

    app(req, res, reject);
  });
}

function setupOwnedTenantMocks(t) {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
    })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Business, "findOne", (filter) => {
    if (String(filter._id) === String(bizId)) {
      return queryChain({ _id: bizId, owner: userId, name: "Workspace", refundPolicy: "" });
    }
    return queryChain(null);
  });
  t.mock.method(Business, "findById", (id) => {
    if (String(id) === String(bizId)) {
      return queryChain({ _id: bizId, refundPolicy: "" });
    }
    return queryChain(null);
  });

  return { userId, bizId, token };
}

test("parseComplaintCsv treats blank source cells as undefined for default fallback", () => {
  const bizId = new mongoose.Types.ObjectId().toString();
  const csv = `businessId,message,source\n${bizId},"Late order",\n`;
  const rows = parseComplaintCsv(Buffer.from(csv, "utf8"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].businessId, bizId);
  assert.equal(rows[0].message, "Late order");
  assert.equal(rows[0].source, undefined);
});

test("GET /api/complaints supports server-side search and pagination", async (t) => {
  const { bizId, token } = setupOwnedTenantMocks(t);
  const complaintId = new mongoose.Types.ObjectId();
  const recorder = {};
  let capturedFilter = null;

  t.mock.method(Complaint, "find", (filter) => {
    capturedFilter = filter;
    return queryChain(
      [
        {
          _id: complaintId,
          business: bizId,
          message: "Order (delayed) [urgent]",
          source: "email",
          issueType: "delay",
          priority: "high",
          sentiment: "negative",
          status: "new",
        },
      ],
      recorder
    );
  });
  t.mock.method(Complaint, "countDocuments", async () => 25);

  const res = await invokeApp({
    method: "GET",
    url: `/api/complaints?businessId=${bizId}&search=${encodeURIComponent("(delayed)")}&page=2&limit=10`,
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(res.status, 200);
  assert.equal(recorder.skip, 10);
  assert.equal(recorder.limit, 10);
  assert.ok(Array.isArray(capturedFilter.$or));
  assert.equal(capturedFilter.$or.length, 5);
  assert.equal(capturedFilter.$or[0].message.test("Order (delayed)"), true);
  assert.deepEqual(res.body.pagination, {
    page: 2,
    limit: 10,
    total: 25,
    totalPages: 3,
    hasNextPage: true,
    hasPrevPage: true,
  });
});

test("PATCH /api/complaints/:id updates triage fields and DELETE removes owned complaint", async (t) => {
  const { bizId, token } = setupOwnedTenantMocks(t);
  const complaintId = new mongoose.Types.ObjectId();
  const foreignId = new mongoose.Types.ObjectId();

  t.mock.method(Complaint, "findOneAndUpdate", (filter, update) => {
    if (String(filter._id) !== String(complaintId)) {
      return queryChain(null);
    }
    return queryChain({
      _id: complaintId,
      business: bizId,
      message: "Late package",
      ...update.$set,
    });
  });

  t.mock.method(Complaint, "findOneAndDelete", (filter) => {
    if (String(filter._id) !== String(complaintId)) {
      return queryChain(null);
    }
    return queryChain({ _id: complaintId });
  });

  const emptyPatch = await invokeApp({
    method: "PATCH",
    url: `/api/complaints/${complaintId}`,
    headers: { Authorization: `Bearer ${token}` },
    body: {},
  });
  assert.equal(emptyPatch.status, 400);

  const validPatch = await invokeApp({
    method: "PATCH",
    url: `/api/complaints/${complaintId}`,
    headers: { Authorization: `Bearer ${token}` },
    body: {
      status: "in_review",
      priority: "urgent",
      issueType: "delay",
      customerContact: "maya@example.com",
    },
  });
  assert.equal(validPatch.status, 200);
  assert.equal(validPatch.body.complaint.status, "in_review");
  assert.equal(validPatch.body.complaint.priority, "urgent");
  assert.equal(validPatch.body.complaint.issueType, "delay");
  assert.equal(validPatch.body.complaint.customerContact, "maya@example.com");

  const foreignPatch = await invokeApp({
    method: "PATCH",
    url: `/api/complaints/${foreignId}`,
    headers: { Authorization: `Bearer ${token}` },
    body: { status: "resolved" },
  });
  assert.equal(foreignPatch.status, 404);

  const foreignDelete = await invokeApp({
    method: "DELETE",
    url: `/api/complaints/${foreignId}`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(foreignDelete.status, 404);

  const validDelete = await invokeApp({
    method: "DELETE",
    url: `/api/complaints/${complaintId}`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(validDelete.status, 200);
  assert.equal(validDelete.body.deletedId, String(complaintId));
});

test("reply approval, delivery, and draft reset enforce safety and ownership", async (t) => {
  const { bizId, token } = setupOwnedTenantMocks(t);
  const complaintId = new mongoose.Types.ObjectId();

  let currentDoc = {
    _id: complaintId,
    business: bizId,
    message: "Can I get a refund?",
    source: "whatsapp",
    status: "new",
    replyDraft: "We will review your request promptly.",
    replyStatus: "draft",
    replyApprovedAt: null,
    replySentAt: null,
    replySentChannel: null,
  };

  t.mock.method(Complaint, "findOne", (filter) => {
    if (String(filter._id) !== String(complaintId)) {
      return queryChain(null);
    }
    return queryChain(currentDoc);
  });

  t.mock.method(Complaint, "findOneAndUpdate", (filter, update) => {
    if (String(filter._id) !== String(complaintId)) {
      return queryChain(null);
    }
    currentDoc = { ...currentDoc, ...update.$set };
    return queryChain(currentDoc);
  });

  // Approve valid draft
  const approveRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/approve`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.body.complaint.replyStatus, "approved");
  assert.ok(approveRes.body.complaint.replyApprovedAt);

  // Send reply & mark resolved
  const sendRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/send`,
    headers: { Authorization: `Bearer ${token}` },
    body: { markResolved: true },
  });
  assert.equal(sendRes.status, 200);
  assert.equal(sendRes.body.complaint.replyStatus, "sent");
  assert.equal(sendRes.body.complaint.replySentChannel, "whatsapp");
  assert.equal(sendRes.body.complaint.status, "resolved");
  assert.equal(sendRes.body.delivery.mode, "recorded");

  // Editing the reply resets approval/delivery status back to draft
  const editRes = await invokeApp({
    method: "PATCH",
    url: `/api/complaints/${complaintId}/reply`,
    headers: { Authorization: `Bearer ${token}` },
    body: { replyDraft: "Thank you for your patience; our team is reviewing this." },
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.body.complaint.replyStatus, "draft");
  assert.equal(editRes.body.complaint.replyApprovedAt, null);
  assert.equal(editRes.body.complaint.replySentAt, null);

  // Unsafe draft cannot be approved or sent
  currentDoc = {
    ...currentDoc,
    replyDraft: "Your refund has been approved.",
  };
  const unsafeApprove = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/approve`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(unsafeApprove.status, 400);

  const unsafeSend = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/send`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(unsafeSend.status, 400);
});
