const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const llmPath = require.resolve("../llm");

function loadFreshAppWithMockedLlm(mockGenerateText) {
  for (const mod of [
    "../app",
    "../routes/complaintRoutes",
    "../controllers/complaintController",
    "../services/bulkImportQueue",
    "../services/complaintPipeline",
    "../analysis",
  ]) {
    delete require.cache[require.resolve(mod)];
  }
  require.cache[llmPath] = {
    id: llmPath,
    filename: llmPath,
    loaded: true,
    exports: mockGenerateText,
  };
  return require("../app").app;
}

const { app } = require("../app");
const User = require("../models/User");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const BulkImportJob = require("../models/BulkImportJob");
const LlmUsageEvent = require("../models/LlmUsageEvent");
const { parseComplaintCsv } = require("../services/complaintCsv");
const { estimateLlmCostUsd } = require("../services/llmTelemetry");
const { resolveRequestId } = require("../middleware/requestContext");
const { signAuthToken } = require("../services/auth");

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

    targetApp(req, res, reject);
  });
}

test("parseComplaintCsv validates headers, row limits, BOM, and quoted fields", () => {
  assert.throws(
    () => parseComplaintCsv(Buffer.from("businessId,message,source\n", "utf8")),
    /at least one complaint/
  );
  assert.throws(
    () => parseComplaintCsv(Buffer.from("businessId,message\n1,hi\n", "utf8")),
    /headers must be exactly/
  );
  assert.throws(
    () =>
      parseComplaintCsv(
        Buffer.from("businessId,businessId,message\n1,2,hi\n", "utf8")
      ),
    /headers must be exactly/
  );

  const tooManyRows = [
    "businessId,message,source",
    ...Array.from({ length: 101 }, (_, i) => `biz1,msg ${i},email`),
  ].join("\n");
  assert.throws(
    () => parseComplaintCsv(Buffer.from(tooManyRows, "utf8")),
    /more than 100 complaints/
  );

  const bomCsv =
    '\uFEFFbusinessId,message,source\nbiz1,"Delayed, still waiting",whatsapp\n';
  const rows = parseComplaintCsv(Buffer.from(bomCsv, "utf8"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].message, "Delayed, still waiting");
  assert.equal(rows[0].source, "whatsapp");

  const withContactCsv =
    'businessId,message,source,customerContact\nbiz1,"Late order",email,maya@example.com\nbiz1,"Call back",whatsapp,\n';
  const contactRows = parseComplaintCsv(Buffer.from(withContactCsv, "utf8"));
  assert.equal(contactRows.length, 2);
  assert.equal(contactRows[0].customerContact, "maya@example.com");
  assert.equal(contactRows[1].customerContact, undefined);

  assert.throws(
    () =>
      parseComplaintCsv(
        Buffer.from("businessId,message,source,extraCol\n1,hi,email,x\n", "utf8")
      ),
    /headers must be exactly/
  );
});

test("GET /health reflects mongoose connection state", async (t) => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    "readyState"
  );
  let state = 1;
  Object.defineProperty(mongoose.connection, "readyState", {
    configurable: true,
    get: () => state,
  });
  t.after(() => {
    if (prevDescriptor) {
      Object.defineProperty(mongoose.connection, "readyState", prevDescriptor);
    }
  });

  const okRes = await invokeApp(app, { method: "GET", url: "/health" });
  assert.equal(okRes.status, 200);
  assert.deepEqual(okRes.body, { status: "ok", database: "connected" });

  state = 0;
  const errRes = await invokeApp(app, { method: "GET", url: "/health" });
  assert.equal(errRes.status, 503);
  assert.deepEqual(errRes.body, { status: "error", database: "disconnected" });
});

test("GET /api/stats handles zero businesses, multi-business scoping, and validation", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const biz1 = new mongoose.Types.ObjectId();
  const biz2 = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
    })
  );

  let ownedIds = [];
  t.mock.method(Business, "find", () => ({
    distinct: async () => ownedIds,
  }));

  let aggregateCalled = false;
  let capturedMatch = null;
  t.mock.method(Complaint, "aggregate", async (pipeline) => {
    aggregateCalled = true;
    capturedMatch = pipeline[0]?.$match;
    return [
      {
        overview: [{ _id: null, total: 3, unresolved: 2, urgent: 1 }],
        categories: [{ _id: "refund", count: 2 }, { _id: "delay", count: 1 }],
        priorities: [{ _id: "urgent", count: 1 }, { _id: "normal", count: 2 }],
        statuses: [{ _id: "new", count: 2 }, { _id: "resolved", count: 1 }],
        sentiments: [{ _id: "negative", count: 3 }],
      },
    ];
  });

  const emptyRes = await invokeApp(app, {
    method: "GET",
    url: "/api/stats",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(emptyRes.status, 200);
  assert.equal(aggregateCalled, false);
  assert.equal(emptyRes.body.total, 0);
  assert.equal(emptyRes.body.bySentiment.negative, 0);

  const invalidRes = await invokeApp(app, {
    method: "GET",
    url: "/api/stats?businessId=not-an-id",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(invalidRes.status, 400);

  ownedIds = [biz1, biz2];
  const multiRes = await invokeApp(app, {
    method: "GET",
    url: "/api/stats",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(multiRes.status, 200);
  assert.equal(aggregateCalled, true);
  assert.deepEqual(
    capturedMatch.business.$in.map(String),
    [String(biz1), String(biz2)]
  );
  assert.equal(multiRes.body.total, 3);
  assert.equal(multiRes.body.byCategory.refund, 2);
  assert.equal(multiRes.body.byCategory.abuse, 0);
});

test("POST /api/complaints and /api/complaints/bulk surface upstream 429/502 and partial CSV results", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const foreignBizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  let llmCall = 0;
  const mockedApp = loadFreshAppWithMockedLlm(async () => {
    llmCall += 1;
    if (llmCall === 1) {
      const rateLimitErr = new Error("AI service rate limit exceeded.");
      rateLimitErr.statusCode = 429;
      throw rateLimitErr;
    }
    if (llmCall === 2) {
      return JSON.stringify({
        issueType: "delay",
        priority: "normal",
        sentiment: "negative",
        replyDraft: "Sorry for the delay; our team will check on this.",
      });
    }
    const timeoutErr = new Error("AI service timed out.");
    timeoutErr.statusCode = 503;
    throw timeoutErr;
  });

  t.after(() => {
    delete require.cache[llmPath];
    for (const mod of [
      "../app",
      "../routes/complaintRoutes",
      "../controllers/complaintController",
      "../services/bulkImportQueue",
      "../services/complaintPipeline",
      "../analysis",
    ]) {
      delete require.cache[require.resolve(mod)];
    }
  });

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
    })
  );
  t.mock.method(Business, "findOne", (filter) => {
    if (String(filter._id) === String(bizId)) {
      return queryChain({ _id: bizId, owner: userId, refundPolicy: "" });
    }
    return queryChain(null);
  });
  t.mock.method(Complaint, "create", async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
  }));

  const jobs = new Map();
  t.mock.method(BulkImportJob, "create", async (doc) => {
    const job = {
      _id: new mongoose.Types.ObjectId(),
      ...doc,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    jobs.set(String(job._id), job);
    return job;
  });
  t.mock.method(BulkImportJob, "find", (filter) =>
    queryChain(
      Array.from(jobs.values()).filter(
        (job) => String(job.owner) === String(filter.owner)
      )
    )
  );
  t.mock.method(BulkImportJob, "findById", (id) =>
    queryChain(jobs.get(String(id)) || null)
  );
  t.mock.method(BulkImportJob, "findOne", (filter) => {
    const job = jobs.get(String(filter._id));
    if (!job || String(job.owner) !== String(filter.owner)) {
      return queryChain(null);
    }
    return queryChain(job);
  });
  t.mock.method(BulkImportJob, "findOneAndUpdate", (filter, update) => {
    const job = jobs.get(String(filter._id));
    if (!job) return queryChain(null);
    if (filter.owner && String(job.owner) !== String(filter.owner)) {
      return queryChain(null);
    }
    if (typeof filter.status === "string" && job.status !== filter.status) {
      return queryChain(null);
    }
    if (filter.status?.$in && !filter.status.$in.includes(job.status)) {
      return queryChain(null);
    }
    Object.assign(job, update.$set);
    return queryChain(job);
  });
  t.mock.method(BulkImportJob, "findByIdAndUpdate", (id, update) => {
    const job = jobs.get(String(id));
    if (!job) return queryChain(null);
    Object.assign(job, update.$set);
    return queryChain(job);
  });
  t.mock.method(BulkImportJob, "updateOne", async (filter, update) => {
    const job = jobs.get(String(filter._id));
    if (!job) return { modifiedCount: 0 };
    if (update.$inc) {
      for (const [key, delta] of Object.entries(update.$inc)) {
        job[key] = (job[key] || 0) + delta;
      }
    }
    if (update.$push?.results) {
      job.results = [...(job.results || []), update.$push.results];
    }
    return { modifiedCount: 1 };
  });

  // 1. Single complaint surfaces upstream 429 cleanly
  const rateLimitRes = await invokeApp(mockedApp, {
    method: "POST",
    url: "/api/complaints",
    headers: { Authorization: `Bearer ${token}` },
    body: { businessId: String(bizId), message: "Order is late", source: "email" },
  });
  assert.equal(rateLimitRes.status, 429);

  // 2. Bulk CSV returns 202 Accepted immediately and processes in background
  const csvBody = [
    "businessId,message,source",
    `${bizId},"Package arrived late",email`,
    `${foreignBizId},"Foreign tenant attempt",email`,
    `${bizId},"Another delayed order",`,
  ].join("\n");

  const boundary = "----CompliqTestBoundary";
  const multipartBody = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="complaints.csv"\r\n` +
      `Content-Type: text/csv\r\n\r\n` +
      `${csvBody}\r\n` +
      `--${boundary}--\r\n`,
    "utf8"
  );

  const bulkRes = await invokeApp(mockedApp, {
    method: "POST",
    url: "/api/complaints/bulk",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  assert.equal(bulkRes.status, 202);
  assert.equal(bulkRes.body.job.status, "queued");
  assert.equal(bulkRes.body.job.total, 3);
  assert.equal(bulkRes.body.job.rows, undefined);

  // Wait for the background worker tick to finish processing the queued job
  const jobId = bulkRes.body.job.id;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const job = jobs.get(jobId);
    if (job && !["queued", "processing"].includes(job.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  const pollRes = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/complaints/bulk/jobs/${jobId}`,
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(pollRes.status, 200);
  assert.equal(pollRes.body.job.status, "completed_with_errors");
  assert.equal(pollRes.body.job.processed, 3);
  assert.equal(pollRes.body.job.succeeded, 1);
  assert.equal(pollRes.body.job.failed, 2);
  assert.equal(pollRes.body.job.results[0].success, true);
  assert.equal(pollRes.body.job.results[1].success, false);
  assert.equal(pollRes.body.job.results[1].error, "Business not found");
  assert.equal(pollRes.body.job.results[2].success, false);
  assert.equal(pollRes.body.job.results[2].error, "AI service timed out.");

  const listRes = await invokeApp(mockedApp, {
    method: "GET",
    url: "/api/complaints/bulk/jobs",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.jobs.length, 1);

  const cancelFinished = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/complaints/bulk/jobs/${jobId}/cancel`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelFinished.status, 409);

  // Cancel a queued job cleanly
  const queuedId = new mongoose.Types.ObjectId();
  jobs.set(String(queuedId), {
    _id: queuedId,
    owner: userId,
    filename: "queued.csv",
    status: "queued",
    total: 5,
    processed: 0,
    succeeded: 0,
    failed: 0,
    rows: [],
    results: [],
  });
  const cancelRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/complaints/bulk/jobs/${queuedId}/cancel`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.job.status, "cancelled");
});

test("CORS origin matcher supports exact and single-label wildcard origins without matching foreign hosts", async () => {
  const { compileOriginMatcher } = require("../app");

  const vercelPreview = compileOriginMatcher("https://compliq-*.vercel.app");
  assert.equal(
    vercelPreview("https://compliq-904359e0h-yash-rauts-projects-ec01c5bc.vercel.app"),
    true
  );
  assert.equal(vercelPreview("https://compliq.evil.vercel.app"), false);
  assert.equal(vercelPreview("https://evil.com"), false);

  const preflight = await invokeApp(app, {
    method: "OPTIONS",
    url: "/api/complaints",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "Authorization",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "http://localhost:5173"
  );
});

test("request IDs echo safely and GET /api/stats/llm aggregates token, latency, and cost metrics", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner", tokenVersion: 0 });

  assert.equal(resolveRequestId("req_abc12345"), "req_abc12345");
  assert.notEqual(resolveRequestId("bad id with spaces"), "bad id with spaces");

  assert.equal(estimateLlmCostUsd("llama-3.3-70b-versatile", 1000, 500), 0.000985);

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: userId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
      tokenVersion: 0,
    })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Business, "findOne", () =>
    queryChain({ _id: bizId, owner: userId })
  );
  t.mock.method(LlmUsageEvent, "aggregate", async () => [
    {
      overview: [
        {
          _id: null,
          totalCalls: 4,
          successCalls: 3,
          errorCalls: 1,
          promptTokens: 2000,
          completionTokens: 400,
          totalTokens: 2400,
          estimatedCostUsd: 0.001496,
          avgLatencyMs: 312.456,
        },
      ],
      byModel: [
        {
          _id: "llama-3.3-70b-versatile",
          calls: 4,
          totalTokens: 2400,
          estimatedCostUsd: 0.001496,
          avgLatencyMs: 312.456,
        },
      ],
      byOperation: [
        {
          _id: "analyze_complaint",
          calls: 4,
          totalTokens: 2400,
          estimatedCostUsd: 0.001496,
          avgLatencyMs: 312.456,
        },
      ],
    },
  ]);

  const res = await invokeApp(app, {
    method: "GET",
    url: `/api/stats/llm?businessId=${bizId}&days=7`,
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Request-Id": "trace_test_001",
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-request-id"), "trace_test_001");
  assert.equal(res.body.days, 7);
  assert.equal(res.body.totalCalls, 4);
  assert.equal(res.body.totalTokens, 2400);
  assert.equal(res.body.avgLatencyMs, 312.46);
  assert.equal(res.body.byModel[0].model, "llama-3.3-70b-versatile");

  const docsRes = await invokeApp(app, {
    method: "GET",
    url: "/api-docs.json",
  });
  assert.equal(docsRes.status, 200);
  assert.equal(docsRes.body.openapi, "3.0.3");
  assert.ok(docsRes.body.paths["/api/complaints/bulk"]);
  assert.ok(docsRes.body.paths["/api/stats/llm"]);
});
