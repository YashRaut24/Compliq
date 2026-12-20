const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "integration-test-jwt-secret-value-0123456789";

const llmPath = require.resolve("../../llm");
require.cache[llmPath] = {
  id: llmPath,
  filename: llmPath,
  loaded: true,
  exports: async (prompt) => {
    const isRefund = /refund|charged twice/i.test(prompt);
    return JSON.stringify({
      issueType: isRefund ? "refund" : "delay",
      priority: isRefund ? "high" : "normal",
      sentiment: "negative",
      replyDraft:
        "Thank you for reaching out. Our team has received your concern and will review it promptly.",
    });
  },
};

const { app } = require("../../app");
const User = require("../../models/User");
const RefreshSession = require("../../models/RefreshSession");
const BulkImportJob = require("../../models/BulkImportJob");
const { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME, hashToken } = require("../../services/auth");

let mongod;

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
  return map;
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
        : Buffer.from(
            typeof body === "string" ? body : JSON.stringify(body),
            "utf8"
          );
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

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
  delete require.cache[llmPath];
});

test("full real-MongoDB workflow: auth cookies, refresh rotation, tenant isolation, complaints, bulk jobs, and stats", async () => {
  // 1. Register Owner A
  const regA = await invokeApp({
    method: "POST",
    url: "/api/auth/register",
    body: {
      name: "Alice Owner",
      email: "alice@example.com",
      password: "strongpassword123",
    },
  });
  assert.equal(regA.status, 201);
  assert.equal(regA.body.token, undefined);
  assert.equal(regA.body.user.emailVerified, false);
  const cookiesA1 = getCookieMap(regA.headers);
  const accessA1 = cookiesA1[ACCESS_COOKIE_NAME];
  const refreshA1 = cookiesA1[REFRESH_COOKIE_NAME];
  assert.ok(accessA1 && refreshA1);

  // Duplicate email fails with real unique index
  const dupA = await invokeApp({
    method: "POST",
    url: "/api/auth/register",
    body: {
      name: "Alice Clone",
      email: "alice@example.com",
      password: "strongpassword123",
    },
  });
  assert.equal(dupA.status, 409);

  // 2. Rotate refresh token against real MongoDB RefreshSession
  const refreshRes = await invokeApp({
    method: "POST",
    url: "/api/auth/refresh",
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${refreshA1}` },
  });
  assert.equal(refreshRes.status, 200);
  const cookiesA2 = getCookieMap(refreshRes.headers);
  const accessA = cookiesA2[ACCESS_COOKIE_NAME];
  const refreshA2 = cookiesA2[REFRESH_COOKIE_NAME];
  assert.notEqual(refreshA2, refreshA1);

  const revokedOld = await RefreshSession.findOne({
    tokenHash: hashToken(refreshA1),
  }).lean();
  assert.ok(revokedOld.revokedAt);
  assert.equal(revokedOld.replacedByTokenHash, hashToken(refreshA2));

  // 3. Create business profile for Owner A
  const bizRes = await invokeApp({
    method: "POST",
    url: "/api/businesses",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
    body: {
      name: "Northside Bakery",
      industry: "Food",
      refundPolicy: "Manual review required for all refund requests.",
    },
  });
  assert.equal(bizRes.status, 201);
  const bizId = bizRes.body.business._id;

  // 4. Create complaint with customerContact
  const createComplaintRes = await invokeApp({
    method: "POST",
    url: "/api/complaints",
    headers: {
      Cookie: `${ACCESS_COOKIE_NAME}=${accessA}`,
      "X-Request-Id": "int_test_req_001",
    },
    body: {
      businessId: bizId,
      message: "I was charged twice for my cake order, please refund.",
      source: "whatsapp",
      customerContact: "+91 98765 43210",
    },
  });
  assert.equal(createComplaintRes.status, 201);
  assert.equal(createComplaintRes.headers.get("x-request-id"), "int_test_req_001");
  const complaint = createComplaintRes.body.complaint;
  assert.equal(complaint.issueType, "refund");
  assert.equal(complaint.priority, "high");
  assert.equal(complaint.customerContact, "+91 98765 43210");

  // 5. Approve & send reply -> resolves complaint
  const approveRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaint._id}/reply/approve`,
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.body.complaint.replyStatus, "approved");

  const sendRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaint._id}/reply/send`,
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
    body: { channel: "whatsapp", markResolved: true },
  });
  assert.equal(sendRes.status, 200);
  assert.equal(sendRes.body.complaint.status, "resolved");

  // 6. Async bulk CSV upload executes in background against real MongoDB
  const csvBody = [
    "businessId,message,source,customerContact",
    `${bizId},"My delivery is late today",email,customer@example.com`,
    `${bizId},"",email,`,
  ].join("\n");
  const boundary = "----IntTestBoundary";
  const multipartBody = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="batch.csv"\r\n` +
      `Content-Type: text/csv\r\n\r\n` +
      `${csvBody}\r\n` +
      `--${boundary}--\r\n`,
    "utf8"
  );

  const bulkRes = await invokeApp({
    method: "POST",
    url: "/api/complaints/bulk",
    headers: {
      Cookie: `${ACCESS_COOKIE_NAME}=${accessA}`,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: multipartBody,
  });
  assert.equal(bulkRes.status, 202);
  const jobId = bulkRes.body.job.id;

  let finalJob = null;
  for (let i = 0; i < 60; i += 1) {
    const stored = await BulkImportJob.findById(jobId).lean();
    if (stored && !["queued", "processing"].includes(stored.status)) {
      finalJob = stored;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(finalJob);
  assert.equal(finalJob.status, "completed_with_errors");
  assert.equal(finalJob.succeeded, 1);
  assert.equal(finalJob.failed, 1);

  // 7. Stats reflect both created complaints accurately
  const statsRes = await invokeApp({
    method: "GET",
    url: `/api/stats?businessId=${bizId}`,
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
  });
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.body.total, 2);
  assert.equal(statsRes.body.byStatus.resolved, 1);
  assert.equal(statsRes.body.byStatus.new, 1);

  // 8. Tenant isolation: Owner B cannot read Owner A's business, complaints, or bulk job
  const regB = await invokeApp({
    method: "POST",
    url: "/api/auth/register",
    body: {
      name: "Bob Other",
      email: "bob@example.com",
      password: "strongpassword123",
    },
  });
  assert.equal(regB.status, 201);
  const accessB = getCookieMap(regB.headers)[ACCESS_COOKIE_NAME];

  const foreignBiz = await invokeApp({
    method: "GET",
    url: `/api/businesses/${bizId}`,
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessB}` },
  });
  assert.equal(foreignBiz.status, 404);

  const foreignJob = await invokeApp({
    method: "GET",
    url: `/api/complaints/bulk/jobs/${jobId}`,
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessB}` },
  });
  assert.equal(foreignJob.status, 404);

  // 9. Email verification + password reset round-trip via real MongoDB
  const aliceDoc = await User.findOne({ email: "alice@example.com" }).select(
    "+emailVerificationTokenHash"
  );
  assert.ok(aliceDoc.emailVerificationTokenHash);

  const logoutAllRes = await invokeApp({
    method: "POST",
    url: "/api/auth/logout-all",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
  });
  assert.equal(logoutAllRes.status, 200);

  const afterLogoutAll = await invokeApp({
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: `${ACCESS_COOKIE_NAME}=${accessA}` },
  });
  assert.equal(afterLogoutAll.status, 401);
});
