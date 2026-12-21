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
const Notification = require("../models/Notification");
const WorkspaceInvite = require("../models/WorkspaceInvite");
const LlmUsageEvent = require("../models/LlmUsageEvent");
const RefreshSession = require("../models/RefreshSession");
const { signAuthToken, hashPassword } = require("../services/auth");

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

test("DELETE /api/businesses/:id enforces ownership and cascades cleanup", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const foreignBizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: ownerId, role: "owner" });

  t.mock.method(User, "findById", () =>
    queryChain({ _id: ownerId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "findOneAndDelete", (filter) => {
    if (String(filter._id) === String(bizId) && String(filter.owner) === String(ownerId)) {
      return queryChain({ _id: bizId, owner: ownerId });
    }
    return queryChain(null);
  });

  const deletedCollections = [];
  t.mock.method(Complaint, "deleteMany", async () => { deletedCollections.push("complaints"); });
  t.mock.method(ComplaintActivity, "deleteMany", async () => { deletedCollections.push("activity"); });
  t.mock.method(Notification, "deleteMany", async () => { deletedCollections.push("notifications"); });
  t.mock.method(WorkspaceInvite, "deleteMany", async () => { deletedCollections.push("invites"); });
  t.mock.method(LlmUsageEvent, "deleteMany", async () => { deletedCollections.push("llm"); });

  const badIdRes = await invokeApp(app, {
    method: "DELETE",
    url: "/api/businesses/not-an-id",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(badIdRes.status, 400);

  const notFoundRes = await invokeApp(app, {
    method: "DELETE",
    url: `/api/businesses/${foreignBizId}`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(notFoundRes.status, 404);
  assert.equal(deletedCollections.length, 0);

  const okRes = await invokeApp(app, {
    method: "DELETE",
    url: `/api/businesses/${bizId}`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.deletedId, String(bizId));
  assert.equal(deletedCollections.length, 5);
});

test("PATCH /api/auth/me and POST /api/auth/change-password work with validation and session rotation", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const currentHash = await hashPassword("OldPassword123!");
  const token = signAuthToken({ _id: userId, role: "owner", tokenVersion: 0 });
  let savedName = "Old Name";
  let savedVersion = 0;

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: savedName,
      email: "rohan@example.com",
      role: "owner",
      emailVerified: true,
      passwordHash: currentHash,
      tokenVersion: savedVersion,
    })
  );
  t.mock.method(User, "findByIdAndUpdate", (_id, update) => {
    if (update.$set?.name) savedName = update.$set.name;
    if (update.$inc?.tokenVersion) savedVersion += update.$inc.tokenVersion;
    return queryChain({
      _id: userId,
      name: savedName,
      email: "rohan@example.com",
      role: "owner",
      emailVerified: true,
      tokenVersion: savedVersion,
    });
  });
  let revoked = false;
  t.mock.method(RefreshSession, "updateMany", async () => {
    revoked = true;
    return { modifiedCount: 1 };
  });
  let newSessionCreated = false;
  t.mock.method(RefreshSession, "create", async (doc) => {
    newSessionCreated = true;
    return doc;
  });

  // Profile name update
  const profileRes = await invokeApp(app, {
    method: "PATCH",
    url: "/api/auth/me",
    headers: { Authorization: `Bearer ${token}` },
    body: { name: "Rohan Mehta" },
  });
  assert.equal(profileRes.status, 200);
  assert.equal(profileRes.body.user.name, "Rohan Mehta");

  // Reject wrong current password
  const wrongPassRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/change-password",
    headers: { Authorization: `Bearer ${token}` },
    body: { currentPassword: "WrongPassword!", newPassword: "NewPassword123!" },
  });
  assert.equal(wrongPassRes.status, 401);

  // Reject reusing same password
  const samePassRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/change-password",
    headers: { Authorization: `Bearer ${token}` },
    body: { currentPassword: "OldPassword123!", newPassword: "OldPassword123!" },
  });
  assert.equal(samePassRes.status, 400);

  // Change password rotates sessions and returns updated user
  const changeRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/change-password",
    headers: { Authorization: `Bearer ${token}` },
    body: { currentPassword: "OldPassword123!", newPassword: "NewPassword456!" },
  });
  assert.equal(changeRes.status, 200);
  assert.equal(revoked, true);
  assert.equal(newSessionCreated, true);
  assert.equal(savedVersion, 1);
  assert.ok(changeRes.headers.get("set-cookie"));
});
