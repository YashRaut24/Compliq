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
const { parseComplaintCsv } = require("../services/complaintCsv");
const { signAuthToken } = require("../services/auth");

function queryChain(value) {
  return {
    select() {
      return this;
    },
    sort() {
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

  const elevenRows = [
    "businessId,message,source",
    ...Array.from({ length: 11 }, (_, i) => `biz1,msg ${i},email`),
  ].join("\n");
  assert.throws(
    () => parseComplaintCsv(Buffer.from(elevenRows, "utf8")),
    /more than 10 complaints/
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

  // 1. Single complaint surfaces upstream 429 cleanly
  const rateLimitRes = await invokeApp(mockedApp, {
    method: "POST",
    url: "/api/complaints",
    headers: { Authorization: `Bearer ${token}` },
    body: { businessId: String(bizId), message: "Order is late", source: "email" },
  });
  assert.equal(rateLimitRes.status, 429);

  // 2. Bulk CSV partial success across valid row, foreign business row, and upstream 503 row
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

  assert.equal(bulkRes.status, 200);
  assert.equal(bulkRes.body.total, 3);
  assert.equal(bulkRes.body.succeeded, 1);
  assert.equal(bulkRes.body.failed, 2);
  assert.equal(bulkRes.body.results[0].success, true);
  assert.equal(bulkRes.body.results[1].success, false);
  assert.equal(bulkRes.body.results[1].error, "Business not found");
  assert.equal(bulkRes.body.results[2].success, false);
  assert.equal(bulkRes.body.results[2].error, "AI service timed out.");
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
