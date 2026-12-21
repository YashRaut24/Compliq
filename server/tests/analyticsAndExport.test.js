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

function invokeApp(targetApp, { method = "GET", url, headers = {} }) {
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
      let parsed = raw;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        // Keep raw CSV text.
      }
      resolve({ status: res.statusCode, headers: resHeaders, body: parsed, raw });
      return res;
    };

    req.push(null);
    targetApp(req, res, reject);
  });
}

test("GET /api/stats supports days filter, channel breakdown, and zero-filled trend line", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });
  const todayKey = new Date().toISOString().slice(0, 10);

  let capturedMatch = null;
  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Complaint, "aggregate", async (pipeline) => {
    capturedMatch = pipeline[0]?.$match;
    return [
      {
        overview: [{ _id: null, total: 5, unresolved: 2, urgent: 1 }],
        categories: [{ _id: "refund", count: 3 }, { _id: "delay", count: 2 }],
        priorities: [{ _id: "urgent", count: 1 }, { _id: "normal", count: 4 }],
        statuses: [{ _id: "new", count: 2 }, { _id: "resolved", count: 3 }],
        sentiments: [{ _id: "negative", count: 5 }],
        channels: [{ _id: "email", count: 3 }, { _id: "whatsapp", count: 2 }],
        trend: [{ _id: todayKey, count: 5, resolved: 3 }],
        slaDocs: [],
      },
    ];
  });

  const res = await invokeApp(app, {
    method: "GET",
    url: "/api/stats?days=7",
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(res.status, 200);
  assert.ok(capturedMatch.createdAt?.$gte instanceof Date);
  assert.equal(res.body.days, 7);
  assert.deepEqual(res.body.byChannel, { email: 3, whatsapp: 2, other: 0 });
  assert.equal(res.body.trend.length, 7);
  const lastPoint = res.body.trend[res.body.trend.length - 1];
  assert.equal(lastPoint.date, todayKey);
  assert.equal(lastPoint.count, 5);
  assert.equal(lastPoint.resolved, 3);
});

test("GET /api/complaints/export returns filtered RFC4180 CSV and neutralizes formula injection", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const complaintId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  let capturedFilter = null;
  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Complaint, "find", (filter) => {
    capturedFilter = filter;
    return queryChain([
      {
        _id: complaintId,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        source: "whatsapp",
        intakeChannel: "webhook_whatsapp",
        issueType: "refund",
        priority: "urgent",
        sentiment: "negative",
        status: "new",
        customerContact: "+919876543210",
        message: '=SUM(A1:A2), "charged twice"',
        replyDraft: "We are reviewing your request.",
        replyStatus: "draft",
        firstResponseAt: null,
        resolvedAt: null,
      },
    ]);
  });

  const res = await invokeApp(app, {
    method: "GET",
    url: `/api/complaints/export?category=refund&urgency=urgent&days=30`,
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(res.headers.get("content-disposition"), /compliq-complaints-30d\.csv/);
  assert.equal(capturedFilter.issueType, "refund");
  assert.equal(capturedFilter.priority, "urgent");
  assert.ok(capturedFilter.createdAt?.$gte instanceof Date);
  assert.ok(res.raw.includes("id,createdAt,source"));
  // Neutralizes formula prefix and escapes quotes/commas properly
  assert.ok(res.raw.includes(`"'=SUM(A1:A2), ""charged twice"""`));
  // Phone starting with + is also formula-safe
  assert.ok(res.raw.includes(`'+919876543210`));
});
