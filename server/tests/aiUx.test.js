const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const llmPath = require.resolve("../llm");
function loadFreshAppWithMockedLlm(mockFn) {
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
    exports: mockFn,
  };
  return require("../app").app;
}

const User = require("../models/User");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const ComplaintActivity = require("../models/ComplaintActivity");
const checkReplySafety = require("../services/replySafety");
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

test("checkReplySafety reports exact offending phrase and violation code", () => {
  assert.throws(
    () =>
      checkReplySafety("Good news, your refund has been approved today.", {
        source: "human",
      }),
    (err) => {
      assert.equal(err.code, "EXECUTION_CLAIM");
      assert.match(err.offendingPhrase, /refund has been approved/i);
      assert.match(err.message, /flagged phrase/i);
      return true;
    }
  );

  assert.throws(
    () =>
      checkReplySafety("We can refund your order right away.", {
        source: "human",
      }),
    (err) => {
      assert.equal(err.code, "POLICY_DECISION");
      assert.match(err.offendingPhrase, /we can refund/i);
      return true;
    }
  );
});

test("reply edit surfaces offending phrase and regenerate draft supports tone options", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const complaintId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  let capturedPrompt = "";
  const mockedApp = loadFreshAppWithMockedLlm(async (prompt) => {
    capturedPrompt = prompt;
    return JSON.stringify({
      replyDraft: "Thank you for contacting us. Our team is reviewing your request.",
    });
  });

  t.after(() => {
    delete require.cache[llmPath];
  });

  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Business, "findById", () =>
    queryChain({ _id: bizId, owner: userId, refundPolicy: "" })
  );
  t.mock.method(Complaint, "findOne", () =>
    queryChain({
      _id: complaintId,
      business: bizId,
      message: "My parcel is delayed by 3 days.",
      issueType: "delay",
      priority: "normal",
      sentiment: "negative",
      replyDraft: "Initial draft.",
    })
  );
  t.mock.method(Complaint, "findOneAndUpdate", (_filter, update) =>
    queryChain({
      _id: complaintId,
      business: bizId,
      message: "My parcel is delayed by 3 days.",
      issueType: "delay",
      priority: "normal",
      sentiment: "negative",
      ...update.$set,
    })
  );
  t.mock.method(ComplaintActivity, "create", async () => ({}));

  // Editing with unsafe phrasing returns flagged phrase and code
  const unsafeRes = await invokeApp(mockedApp, {
    method: "PATCH",
    url: `/api/complaints/${complaintId}/reply`,
    headers: { Authorization: `Bearer ${token}` },
    body: { replyDraft: "We promise to issue a refund immediately." },
  });
  assert.equal(unsafeRes.status, 400);
  assert.equal(unsafeRes.body.code, "EXECUTION_CLAIM");
  assert.ok(unsafeRes.body.offendingPhrase);
  assert.match(unsafeRes.body.message, /flagged phrase/i);

  // Invalid tone rejected
  const badToneRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/regenerate`,
    headers: { Authorization: `Bearer ${token}` },
    body: { tone: "sarcastic" },
  });
  assert.equal(badToneRes.status, 400);

  // Valid tone ("formal") succeeds and includes formal instruction in prompt
  const regenRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/complaints/${complaintId}/reply/regenerate`,
    headers: { Authorization: `Bearer ${token}` },
    body: { tone: "formal" },
  });
  assert.equal(regenRes.status, 200);
  assert.equal(regenRes.body.tone, "formal");
  assert.equal(regenRes.body.usedFallback, false);
  assert.match(capturedPrompt, /formal business tone/i);
});
