const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const { app } = require("../app");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  getJwtSecret,
  hashPassword,
  verifyPassword,
  hashToken,
  signAuthToken,
  parseCookies,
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

function getCookieMap(headers) {
  const raw = headers.get("set-cookie");
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const map = {};
  for (const header of list) {
    const first = header.split(";")[0];
    const idx = first.indexOf("=");
    if (idx > 0) {
      map[first.slice(0, idx).trim()] = decodeURIComponent(
        first.slice(idx + 1).trim()
      );
    }
  }
  return { list, map };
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
  assert.deepEqual(parseCookies("a=1; compliq_access=xyz%201"), {
    a: "1",
    compliq_access: "xyz 1",
  });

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
    ["POST", "/api/auth/logout-all"],
    ["POST", "/api/auth/resend-verification"],
    ["GET", "/api/businesses"],
    ["POST", "/api/businesses"],
    ["GET", `/api/businesses/${fakeId}`],
    ["PATCH", `/api/businesses/${fakeId}`],
    ["GET", "/api/complaints"],
    ["POST", "/api/complaints"],
    ["POST", "/api/complaints/bulk"],
    ["GET", "/api/complaints/bulk/jobs"],
    ["GET", `/api/complaints/bulk/jobs/${fakeId}`],
    ["POST", `/api/complaints/bulk/jobs/${fakeId}/cancel`],
    ["PATCH", `/api/complaints/${fakeId}/reply`],
    ["GET", "/api/stats"],
    ["GET", "/api/stats/llm"],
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

test("rejects tampered tokens, deleted users, and revoked tokenVersion with 401", async (t) => {
  const missingUserId = new mongoose.Types.ObjectId().toString();
  const token = signAuthToken({
    _id: missingUserId,
    role: "owner",
    tokenVersion: 0,
  });

  let dbUser = null;
  t.mock.method(User, "findById", () => queryChain(dbUser));

  const resDeleted = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${token}` },
  });
  assert.equal(resDeleted.status, 401);

  dbUser = {
    _id: missingUserId,
    name: "Owner",
    email: "owner@example.com",
    role: "owner",
    tokenVersion: 2,
  };
  const resRevoked = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${token}` },
  });
  assert.equal(resRevoked.status, 401);

  const resTampered = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=invalid.jwt.token` },
  });
  assert.equal(resTampered.status, 401);
});

test("register, login, HttpOnly cookies, refresh rotation, reuse detection, logout, and logout-all", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const passwordHash = await hashPassword("supersecret123");
  let existsResult = null;
  let tokenVersion = 0;
  const sessions = new Map();

  t.mock.method(User, "exists", async () => existsResult);
  t.mock.method(User, "create", async (data) => ({
    _id: userId,
    name: data.name,
    email: data.email,
    role: data.role,
    emailVerified: data.emailVerified,
    tokenVersion: 0,
    passwordHash: data.passwordHash,
  }));
  t.mock.method(User, "findOne", () => ({
    select: async () => ({
      _id: userId,
      name: "Maya",
      email: "maya@example.com",
      role: "owner",
      emailVerified: false,
      tokenVersion,
      passwordHash,
    }),
  }));
  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Maya",
      email: "maya@example.com",
      role: "owner",
      emailVerified: false,
      tokenVersion,
    })
  );
  t.mock.method(User, "findByIdAndUpdate", async (_id, update) => {
    if (update.$inc?.tokenVersion) tokenVersion += update.$inc.tokenVersion;
    return { _id: userId, tokenVersion };
  });

  t.mock.method(RefreshSession, "create", async (doc) => {
    const record = {
      _id: new mongoose.Types.ObjectId(),
      ...doc,
      revokedAt: null,
      replacedByTokenHash: null,
    };
    sessions.set(record.tokenHash, record);
    return record;
  });
  t.mock.method(RefreshSession, "findOne", (filter) =>
    queryChain(sessions.get(filter.tokenHash) || null)
  );
  t.mock.method(RefreshSession, "findOneAndUpdate", (filter, update) => {
    for (const record of sessions.values()) {
      if (
        String(record._id) === String(filter._id) &&
        record.revokedAt === null
      ) {
        Object.assign(record, update.$set);
        return queryChain(record);
      }
    }
    return queryChain(null);
  });
  t.mock.method(RefreshSession, "updateOne", async (filter, update) => {
    const record = sessions.get(filter.tokenHash);
    if (record && (!("revokedAt" in filter) || record.revokedAt === filter.revokedAt)) {
      Object.assign(record, update.$set);
    }
    return { modifiedCount: record ? 1 : 0 };
  });
  t.mock.method(RefreshSession, "updateMany", async (filter, update) => {
    let count = 0;
    for (const record of sessions.values()) {
      if (String(record.user) === String(filter.user) && record.revokedAt === null) {
        Object.assign(record, update.$set);
        count += 1;
      }
    }
    return { modifiedCount: count };
  });

  // 1. Register issues HttpOnly cookies and does not expose JWT in JSON body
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
  assert.equal(regRes.body.token, undefined);
  assert.equal(regRes.body.user.email, "maya@example.com");
  assert.equal(regRes.body.user.emailVerified, false);
  const regCookies = getCookieMap(regRes.headers);
  assert.ok(regCookies.map[ACCESS_COOKIE_NAME]);
  assert.ok(regCookies.map[REFRESH_COOKIE_NAME]);
  assert.ok(regCookies.list.every((cookie) => cookie.includes("HttpOnly")));

  // 2. Duplicate registration returns 409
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

  // 3. Invalid login returns 401, valid login issues HttpOnly cookies
  const badLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: { email: "maya@example.com", password: "wrong-password" },
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: { email: "maya@example.com", password: "supersecret123" },
  });
  assert.equal(goodLogin.status, 200);
  assert.equal(goodLogin.body.token, undefined);
  const loginCookies = getCookieMap(goodLogin.headers);
  const firstAccess = loginCookies.map[ACCESS_COOKIE_NAME];
  const firstRefresh = loginCookies.map[REFRESH_COOKIE_NAME];
  assert.ok(firstAccess && firstRefresh);

  // 4. /api/auth/me works with HttpOnly cookie
  const meRes = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${firstAccess}` },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.user.id, String(userId));

  // 5. Refresh rotates token
  const refreshRes = await invokeApp({
    method: "POST",
    url: "/api/auth/refresh",
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${firstRefresh}` },
  });
  assert.equal(refreshRes.status, 200);
  const rotatedCookies = getCookieMap(refreshRes.headers);
  const secondAccess = rotatedCookies.map[ACCESS_COOKIE_NAME];
  const secondRefresh = rotatedCookies.map[REFRESH_COOKIE_NAME];
  assert.ok(secondRefresh && secondRefresh !== firstRefresh);

  // 6. Replaying revoked refresh token triggers reuse detection and invalidates all sessions
  const reuseRes = await invokeApp({
    method: "POST",
    url: "/api/auth/refresh",
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${firstRefresh}` },
  });
  assert.equal(reuseRes.status, 401);
  assert.equal(tokenVersion, 1);
  const staleAccessRes = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${secondAccess}` },
  });
  assert.equal(staleAccessRes.status, 401);

  // 7. Re-login, logout revokes session and clears cookies
  const reLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: { email: "maya@example.com", password: "supersecret123" },
  });
  const reCookies = getCookieMap(reLogin.headers);
  const logoutRes = await invokeApp({
    method: "POST",
    url: "/api/auth/logout",
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${reCookies.map[REFRESH_COOKIE_NAME]}` },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(
    sessions.get(hashToken(reCookies.map[REFRESH_COOKIE_NAME])).revokedAt !== null,
    true
  );
  const clearedCookies = getCookieMap(logoutRes.headers);
  assert.ok(clearedCookies.list.every((cookie) => cookie.includes("Max-Age=0")));

  // 8. logout-all revokes all active sessions and increments tokenVersion
  const multiLogin = await invokeApp({
    method: "POST",
    url: "/api/auth/login",
    body: { email: "maya@example.com", password: "supersecret123" },
  });
  const multiCookies = getCookieMap(multiLogin.headers);
  const prevVersion = tokenVersion;
  const logoutAllRes = await invokeApp({
    method: "POST",
    url: "/api/auth/logout-all",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${multiCookies.map[ACCESS_COOKIE_NAME]}` },
  });
  assert.equal(logoutAllRes.status, 200);
  assert.equal(tokenVersion, prevVersion + 1);
});

test("email verification, forgot password anti-enumeration, reset password, and CSRF origin check", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  let storedResetHash = null;
  let storedVerifyHash = null;
  let tokenVersion = 0;
  let revokedAll = false;

  t.mock.method(User, "findOne", (filter) =>
    queryChain(
      filter.email === "maya@example.com"
        ? { _id: userId, name: "Maya", email: "maya@example.com" }
        : null
    )
  );
  t.mock.method(User, "findByIdAndUpdate", async (_id, update) => {
    if (update.$set?.passwordResetTokenHash) {
      storedResetHash = update.$set.passwordResetTokenHash;
    }
    if (update.$set?.emailVerificationTokenHash) {
      storedVerifyHash = update.$set.emailVerificationTokenHash;
    }
    return { _id: userId };
  });
  t.mock.method(User, "findOneAndUpdate", (filter, update) => {
    if (
      filter.emailVerificationTokenHash &&
      filter.emailVerificationTokenHash === storedVerifyHash
    ) {
      storedVerifyHash = null;
      return queryChain({
        _id: userId,
        name: "Maya",
        email: "maya@example.com",
        role: "owner",
        emailVerified: true,
      });
    }
    if (
      filter.passwordResetTokenHash &&
      filter.passwordResetTokenHash === storedResetHash
    ) {
      storedResetHash = null;
      if (update.$inc?.tokenVersion) tokenVersion += update.$inc.tokenVersion;
      return queryChain({
        _id: userId,
        name: "Maya",
        email: "maya@example.com",
        role: "owner",
        tokenVersion,
      });
    }
    return queryChain(null);
  });
  t.mock.method(RefreshSession, "updateMany", async () => {
    revokedAll = true;
    return { modifiedCount: 1 };
  });

  // CSRF origin rejection on state-changing request
  const csrfRes = await invokeApp({
    method: "POST",
    url: "/api/auth/forgot-password",
    headers: { Origin: "https://evil.example.com" },
    body: { email: "maya@example.com" },
  });
  assert.equal(csrfRes.status, 403);

  // Forgot password returns identical 200 message for unknown & known emails
  const unknownForgot = await invokeApp({
    method: "POST",
    url: "/api/auth/forgot-password",
    body: { email: "nobody@example.com" },
  });
  const knownForgot = await invokeApp({
    method: "POST",
    url: "/api/auth/forgot-password",
    body: { email: "maya@example.com" },
  });
  assert.equal(unknownForgot.status, 200);
  assert.equal(knownForgot.status, 200);
  assert.equal(unknownForgot.body.message, knownForgot.body.message);
  assert.ok(storedResetHash);

  // Reset password rejects invalid token, accepts matching token and revokes sessions
  const badReset = await invokeApp({
    method: "POST",
    url: "/api/auth/reset-password",
    body: { token: "x".repeat(32), password: "newstrongpassword1" },
  });
  assert.equal(badReset.status, 400);

  const rawResetToken = "a".repeat(32);
  storedResetHash = hashToken(rawResetToken);
  const goodReset = await invokeApp({
    method: "POST",
    url: "/api/auth/reset-password",
    body: { token: rawResetToken, password: "newstrongpassword1" },
  });
  assert.equal(goodReset.status, 200);
  assert.equal(tokenVersion, 1);
  assert.equal(revokedAll, true);
  assert.equal(storedResetHash, null);

  // Email verification accepts valid token once and rejects invalid/replayed token
  const rawVerifyToken = "v".repeat(32);
  storedVerifyHash = hashToken(rawVerifyToken);
  const verifyOk = await invokeApp({
    method: "POST",
    url: "/api/auth/verify-email",
    body: { token: rawVerifyToken },
  });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.body.user.emailVerified, true);

  const verifyReplay = await invokeApp({
    method: "POST",
    url: "/api/auth/verify-email",
    body: { token: rawVerifyToken },
  });
  assert.equal(verifyReplay.status, 400);
});

test("enforces tenant ownership on businesses, complaints, replies, and stats", async (t) => {
  const userAId = new mongoose.Types.ObjectId();
  const bizAId = new mongoose.Types.ObjectId();
  const bizBId = new mongoose.Types.ObjectId();
  const complaintBId = new mongoose.Types.ObjectId();

  const tokenA = signAuthToken({ _id: userAId, role: "owner", tokenVersion: 0 });

  t.mock.method(User, "findById", (id) => {
    if (String(id) === String(userAId)) {
      return queryChain({
        _id: userAId,
        name: "Owner A",
        email: "a@example.com",
        role: "owner",
        tokenVersion: 0,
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
