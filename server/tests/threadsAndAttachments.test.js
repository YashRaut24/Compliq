const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const { app } = require("../app");
const User = require("../models/User");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const { signAuthToken } = require("../services/auth");
const {
  sanitizeOriginalName,
  resolveSafeFilePath,
} = require("../services/attachmentStorage");

function queryChain(value) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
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
      payloadBuffer = Buffer.isBuffer(body)
        ? body
        : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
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

test("attachment storage blocks path traversal and sanitizes original filenames", () => {
  assert.equal(sanitizeOriginalName("../../etc/passwd"), "passwd");
  assert.equal(sanitizeOriginalName("my<script>.png"), "my_script_.png");
  assert.equal(resolveSafeFilePath("../secret.env"), null);
  assert.equal(resolveSafeFilePath("sub/file.png"), null);
  assert.ok(resolveSafeFilePath("safe-uuid.png"));
});

test("multi-turn thread enforces policy safety, auto-reopens resolved complaints, and matches email webhook replies", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const complaintId = new mongoose.Types.ObjectId();
  const shortId = String(complaintId).slice(-6);
  const slug = "bakery-thread-test";
  const secret = "thread-webhook-secret-123";
  const token = signAuthToken({ _id: ownerId, role: "owner", tokenVersion: 0 });

  const complaintDoc = {
    _id: complaintId,
    business: bizId,
    message: "Order arrived late",
    source: "email",
    customerContact: "maya@example.com",
    issueType: "refund",
    status: "resolved",
    thread: [],
    reopenedAt: null,
    lastCustomerReplyAt: null,
  };

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: ownerId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
      tokenVersion: 0,
    })
  );
  t.mock.method(Business, "find", () => ({ distinct: async () => [bizId] }));
  t.mock.method(Business, "findById", () =>
    queryChain({ _id: bizId, refundPolicy: "" })
  );
  t.mock.method(Business, "findOne", () =>
    queryChain({
      _id: bizId,
      owner: ownerId,
      slug,
      inboundWebhookSecret: secret,
    })
  );
  t.mock.method(Complaint, "findOne", () => queryChain(complaintDoc));
  t.mock.method(Complaint, "find", () => queryChain([complaintDoc]));
  t.mock.method(Complaint, "findOneAndUpdate", (_filter, update) => {
    if (update.$set) Object.assign(complaintDoc, update.$set);
    if (update.$push?.thread) complaintDoc.thread.push(update.$push.thread);
    return queryChain(complaintDoc);
  });

  // 1. Unsafe team reply is blocked by refund-policy guardrail
  const unsafeTeam = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/thread`,
    headers: { Authorization: `Bearer ${token}` },
    body: {
      sender: "team",
      body: "Your refund has been approved and sent!",
    },
  });
  assert.equal(unsafeTeam.status, 400);

  // 2. Safe team reply succeeds
  const safeTeam = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/thread`,
    headers: { Authorization: `Bearer ${token}` },
    body: {
      sender: "team",
      body: "Our team is reviewing your request and will update you soon.",
    },
  });
  assert.equal(safeTeam.status, 201);
  assert.equal(safeTeam.body.reopened, false);
  assert.equal(complaintDoc.thread.length, 1);

  // 3. Customer follow-up on resolved complaint automatically reopens it
  const reopenRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/thread`,
    headers: { Authorization: `Bearer ${token}` },
    body: {
      sender: "customer",
      body: "Actually, I still have not received the order update.",
    },
  });
  assert.equal(reopenRes.status, 201);
  assert.equal(reopenRes.body.reopened, true);
  assert.equal(complaintDoc.status, "in_review");
  assert.ok(complaintDoc.reopenedAt);

  // 4. Inbound email reply referencing #<shortId> appends to thread & reopens again
  complaintDoc.status = "resolved";
  const emailFollowUp = await invokeApp({
    method: "POST",
    url: `/api/webhooks/email/${slug}`,
    headers: { "X-Webhook-Secret": secret },
    body: {
      from: "maya@example.com",
      subject: `Re: Your inquiry (#${shortId})`,
      text: "Following up again — still waiting!",
    },
  });
  assert.equal(emailFollowUp.status, 200);
  assert.equal(emailFollowUp.body.threaded, true);
  assert.equal(emailFollowUp.body.reopened, true);
  assert.equal(complaintDoc.status, "in_review");
  assert.equal(complaintDoc.thread.length, 3);
});

test("attachment endpoint rejects disallowed MIME types with 400", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const complaintId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: ownerId, role: "owner", tokenVersion: 0 });

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: ownerId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
      tokenVersion: 0,
    })
  );

  const boundary = "----AttachBoundary";
  const multipart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="evil.exe"\r\n` +
      `Content-Type: application/x-msdownload\r\n\r\n` +
      `MZfakebinary\r\n` +
      `--${boundary}--\r\n`,
    "utf8"
  );

  const res = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/attachments`,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: multipart,
  });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /PNG, JPEG, WebP, GIF/);
});
