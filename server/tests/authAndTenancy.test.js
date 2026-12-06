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
const {
  getJwtSecret,
  hashPassword,
  verifyPassword,
  signAuthToken,
} = require("../services/auth");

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

test("auth helpers hash/verify passwords and require JWT_SECRET in production", async () => {
  const hash = await hashPassword("correct-horse-battery");
  assert.notEqual(hash, "correct-horse-battery");
  assert.equal(await verifyPassword("correct-horse-battery", hash), true);
  assert.equal(await verifyPassword("wrong-password", hash), false);

  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.JWT_SECRET;
    assert.throws(() => getJwtSecret(), /JWT_SECRET is required in production/);
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_SECRET = prevSecret;
  }
});

test("unauthenticated requests are rejected with 401 across all protected routes", async () => {
  const fakeId = new mongoose.Types.ObjectId().toString();
  const protectedCalls = [
    ["GET", "/api/auth/me"],
    ["GET", "/api/businesses"],
    ["POST", "/api/businesses"],
    ["GET", `/api/businesses/${fakeId}`],
    ["PATCH", `/api/businesses/${fakeId}`],
    ["GET", "/api/complaints"],
    ["POST", "/api/complaints"],
    ["POST", "/api/complaints/bulk"],
    ["PATCH", `/api/complaints/${fakeId}/reply`],
    ["GET", "/api/stats"],
  ];

  for (const [method, url] of protectedCalls) {
    const res = await invokeApp({ method, url });
    assert.equal(
      res.status,
      401,
      `Expected 401 for ${method} ${url}, got ${res.status}`
    );
  }
});

test("rejects tampered tokens and deleted users with 401", async (t) => {
  const missingUserId = new mongoose.Types.ObjectId().toString();
  const token = signAuthToken({ _id: missingUserId, role: "owner" });

  t.mock.method(User, "findById", () => queryChain(null));

  const resDeleted = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(resDeleted.status, 401);

  const resTampered = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Authorization: "Bearer invalid.jwt.token" },
  });
  assert.equal(resTampered.status, 401);
});

test("register, duplicate email conflict, login, and /api/auth/me", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const passwordHash = await hashPassword("supersecret123");
  let existsResult = null;

  t.mock.method(User, "exists", async () => existsResult);
  t.mock.method(User, "create", async (data) => ({
    _id: userId,
    name: data.name,
    email: data.email,
    role: data.role,
    passwordHash: data.passwordHash,
  }));
  t.mock.method(User, "findOne", () => ({
    select: async () => ({
      _id: userId,
      name: "Maya",
      email: "maya@example.com",
      role: "owner",
      passwordHash,
    }),
  }));
  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Maya",
      email: "maya@example.com",
      role: "owner",
    })
  );

  const regRes = await invokeApp({
    method: "POST",
    url: "/api/auth/register",
    body: {
      name: "Maya",
      email: "Maya@Example.com",
      password: "supersecret123",
    },
  });
  assert.equal(regRes.status, 201);
  assert.equal(typeof regRes.body.token, "string");
  assert.equal(regRes.body.user.email, "maya@example.com");
  assert.equal(regRes.body.user.passwordHash, undefined);

  existsResult = { _id: userId };
  const dupRes = await invokeApp({
    method: "POST",
    url: "/api/auth/register",
    body: {
      name: "Maya",
      email: "maya@example.com",
      password: "supersecret123",
    },
  });
  assert.equal(dupRes.status, 409);

  const badLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: {
      email: "maya@example.com",
      password: "wrong-password",
    },
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: {
      email: "maya@example.com",
      password: "supersecret123",
    },
  });
  assert.equal(goodLogin.status, 200);

  const meRes = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Authorization: `Bearer ${goodLogin.body.token}` },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.user.id, String(userId));
});

test("enforces tenant ownership on businesses, complaints, replies, and stats", async (t) => {
  const userAId = new mongoose.Types.ObjectId();
  const bizAId = new mongoose.Types.ObjectId();
  const bizBId = new mongoose.Types.ObjectId();
  const complaintBId = new mongoose.Types.ObjectId();

  const tokenA = signAuthToken({ _id: userAId, role: "owner" });

  t.mock.method(User, "findById", (id) => {
    if (String(id) === String(userAId)) {
      return queryChain({
        _id: userAId,
        name: "Owner A",
        email: "a@example.com",
        role: "owner",
      });
    }
    return queryChain(null);
  });

  t.mock.method(Business, "find", (filter) => {
    assert.equal(String(filter.owner), String(userAId));
    return {
      sort: () => ({
        lean: async () => [
          { _id: bizAId, owner: userAId, name: "Cafe A", industry: "Food" },
        ],
      }),
      distinct: async () => [bizAId],
    };
  });

  t.mock.method(Business, "findOne", (filter) => {
    if (
      String(filter._id) === String(bizAId) &&
      String(filter.owner) === String(userAId)
    ) {
      return queryChain({ _id: bizAId, owner: userAId, name: "Cafe A" });
    }
    return queryChain(null);
  });

  t.mock.method(Business, "create", async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
  }));

  let complaintFindCalled = false;
  let capturedComplaintFilter = null;
  t.mock.method(Complaint, "find", (filter) => {
    complaintFindCalled = true;
    capturedComplaintFilter = filter;
    return queryChain([]);
  });
  t.mock.method(Complaint, "countDocuments", async () => 0);

  let aggregateCalled = false;
  let capturedAggregateMatch = null;
  t.mock.method(Complaint, "aggregate", async (pipeline) => {
    aggregateCalled = true;
    capturedAggregateMatch = pipeline[0]?.$match;
    return [
      {
        overview: [],
        categories: [],
        priorities: [],
        statuses: [],
        sentiments: [],
      },
    ];
  });

  t.mock.method(Complaint, "findOne", (filter) => {
    assert.ok(Array.isArray(filter.business?.$in));
    assert.deepEqual(filter.business.$in.map(String), [String(bizAId)]);
    return queryChain(null);
  });

  t.mock.method(Complaint, "findOneAndUpdate", (filter) => {
    assert.ok(Array.isArray(filter.business?.$in));
    assert.deepEqual(filter.business.$in.map(String), [String(bizAId)]);
    return queryChain(null);
  });

  const listBizRes = await invokeApp({
    method: "GET",
    url: "/api/businesses",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(listBizRes.status, 200);
  assert.equal(listBizRes.body.businesses.length, 1);
  assert.equal(listBizRes.body.businesses[0]._id, String(bizAId));

  const createBizRes = await invokeApp({
    method: "POST",
    url: "/api/businesses",
    headers: { Authorization: `Bearer ${tokenA}` },
    body: { name: "Bakery A", industry: "Food" },
  });
  assert.equal(createBizRes.status, 201);
  assert.equal(createBizRes.body.business.owner, String(userAId));

  const foreignBizRes = await invokeApp({
    method: "GET",
    url: `/api/businesses/${bizBId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(foreignBizRes.status, 404);

  const foreignComplaintsRes = await invokeApp({
    method: "GET",
    url: `/api/complaints?businessId=${bizBId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(foreignComplaintsRes.status, 404);
  assert.equal(complaintFindCalled, false);

  const ownComplaintsRes = await invokeApp({
    method: "GET",
    url: "/api/complaints",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(ownComplaintsRes.status, 200);
  assert.equal(complaintFindCalled, true);
  assert.equal(String(capturedComplaintFilter.business), String(bizAId));

  const foreignStatsRes = await invokeApp({
    method: "GET",
    url: `/api/stats?businessId=${bizBId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(foreignStatsRes.status, 404);
  assert.equal(aggregateCalled, false);

  const ownStatsRes = await invokeApp({
    method: "GET",
    url: `/api/stats?businessId=${bizAId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(ownStatsRes.status, 200);
  assert.equal(String(capturedAggregateMatch.business), String(bizAId));

  const foreignCreateComplaintRes = await invokeApp({
    method: "POST",
    url: "/api/complaints",
    headers: { Authorization: `Bearer ${tokenA}` },
    body: {
      businessId: String(bizBId),
      message: "Late delivery",
      source: "email",
    },
  });
  assert.equal(foreignCreateComplaintRes.status, 404);

  const foreignReplyRes = await invokeApp({
    method: "PATCH",
    url: `/api/complaints/${complaintBId}/reply`,
    headers: { Authorization: `Bearer ${tokenA}` },
    body: { replyDraft: "We will review your request." },
  });
  assert.equal(foreignReplyRes.status, 404);
});
