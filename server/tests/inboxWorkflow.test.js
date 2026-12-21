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
const ComplaintActivity = require("../models/ComplaintActivity");
const { signAuthToken } = require("../services/auth");

function queryChain(value) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => value,
  };
}

function invokeApp(targetApp, { method = "GET", url, headers = {}, body }) {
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
      payloadBuffer = Buffer.from(JSON.stringify(body), "utf8");
      req.headers["content-type"] = "application/json";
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
    res.removeHeader = (name) => resHeaders.delete(name.toLowerCase());
    res.getHeaders = () => Object.fromEntries(resHeaders.entries());
    res.getHeaderNames = () => Array.from(resHeaders.keys());
    res.writeHead = (code, hdrs) => {
      res.statusCode = code;
      if (hdrs && typeof hdrs === "object") {
        for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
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

    if (payloadBuffer) req.push(payloadBuffer);
    req.push(null);
    targetApp(req, res, reject);
  });
}

test("GET /api/complaints supports urgent/oldest/overdue sorting and excludes soft-deleted items", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  let capturedSort = null;
  let capturedFilter = null;
  let aggCalled = false;

  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Complaint, "countDocuments", async () => 1);
  t.mock.method(Complaint, "find", (filter) => {
    capturedFilter = filter;
    return {
      sort(spec) {
        capturedSort = spec;
        return this;
      },
      skip() {
        return this;
      },
      limit() {
        return this;
      },
      lean: async () => [{ _id: new mongoose.Types.ObjectId(), message: "Old ticket" }],
    };
  });
  t.mock.method(Complaint, "aggregate", async (pipeline) => {
    aggCalled = true;
    capturedFilter = pipeline[0]?.$match;
    return [{ _id: new mongoose.Types.ObjectId(), priority: "urgent", message: "Urgent ticket" }];
  });

  const oldestRes = await invokeApp(app, {
    method: "GET",
    url: "/api/complaints?sort=oldest",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(oldestRes.status, 200);
  assert.equal(capturedSort.createdAt, 1);
  assert.equal(capturedFilter.deletedAt, null);

  const urgentRes = await invokeApp(app, {
    method: "GET",
    url: "/api/complaints?sort=urgent",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(urgentRes.status, 200);
  assert.equal(aggCalled, true);
  assert.equal(capturedFilter.deletedAt, null);
});

test("soft delete, restore, and bulk-action endpoints work cleanly", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const id1 = new mongoose.Types.ObjectId();
  const id2 = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  let lastUpdate = null;
  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Complaint, "findOneAndUpdate", (_filter, update) => {
    lastUpdate = update;
    return queryChain({ _id: id1, business: bizId, message: "Test", ...update.$set });
  });
  t.mock.method(Complaint, "updateMany", async (_filter, update) => {
    lastUpdate = update;
    return { modifiedCount: 2 };
  });
  t.mock.method(ComplaintActivity, "create", async () => ({}));

  // Soft delete
  const delRes = await invokeApp(app, {
    method: "DELETE",
    url: `/api/complaints/${id1}`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.softDeleted, true);
  assert.ok(lastUpdate.$set.deletedAt instanceof Date);

  // Restore (Undo)
  const restoreRes = await invokeApp(app, {
    method: "POST",
    url: `/api/complaints/${id1}/restore`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(lastUpdate.$set.deletedAt, null);

  // Bulk resolve
  const bulkResolve = await invokeApp(app, {
    method: "POST",
    url: "/api/complaints/bulk-action",
    headers: { Authorization: `Bearer ${token}` },
    body: { ids: [String(id1), String(id2)], action: "resolve" },
  });
  assert.equal(bulkResolve.status, 200);
  assert.equal(bulkResolve.body.modifiedCount, 2);
  assert.equal(lastUpdate.$set.status, "resolved");

  // Bulk soft delete
  const bulkDelete = await invokeApp(app, {
    method: "POST",
    url: "/api/complaints/bulk-action",
    headers: { Authorization: `Bearer ${token}` },
    body: { ids: [String(id1), String(id2)], action: "delete" },
  });
  assert.equal(bulkDelete.status, 200);
  assert.ok(lastUpdate.$set.deletedAt instanceof Date);
});
