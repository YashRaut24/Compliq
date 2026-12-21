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
const Notification = require("../models/Notification");
const { signAuthToken } = require("../services/auth");
const {
  computeSlaDeadlines,
  evaluateComplaintSla,
  notifyHighRiskComplaint,
} = require("../services/slaService");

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

test("computeSlaDeadlines and evaluateComplaintSla handle defaults, overrides, overdue, and resolved", () => {
  const createdAt = new Date("2026-01-01T10:00:00.000Z");

  const defaultUrgent = computeSlaDeadlines({ createdAt, priority: "urgent" });
  assert.equal(
    defaultUrgent.slaResponseDueAt.toISOString(),
    "2026-01-01T10:30:00.000Z"
  );
  assert.equal(
    defaultUrgent.slaResolutionDueAt.toISOString(),
    "2026-01-01T12:00:00.000Z"
  );

  const customDeadlines = computeSlaDeadlines({
    createdAt,
    priority: "urgent",
    business: {
      slaConfig: {
        firstResponseMinutes: { urgent: 15 },
        resolutionMinutes: { urgent: 60 },
      },
    },
  });
  assert.equal(
    customDeadlines.slaResponseDueAt.toISOString(),
    "2026-01-01T10:15:00.000Z"
  );
  assert.equal(
    customDeadlines.slaResolutionDueAt.toISOString(),
    "2026-01-01T11:00:00.000Z"
  );

  // Overdue awaiting first response
  const overdueEval = evaluateComplaintSla(
    {
      createdAt,
      priority: "urgent",
      status: "new",
      ...defaultUrgent,
    },
    new Date("2026-01-01T10:45:00.000Z")
  );
  assert.equal(overdueEval.isOverdue, true);
  assert.equal(overdueEval.isResponseOverdue, true);
  assert.equal(overdueEval.isResolutionOverdue, false);
  assert.equal(overdueEval.breachedKind, "response");

  // Responded on time, now past resolution deadline
  const resOverdue = evaluateComplaintSla(
    {
      createdAt,
      priority: "urgent",
      status: "in_review",
      firstResponseAt: new Date("2026-01-01T10:20:00.000Z"),
      ...defaultUrgent,
    },
    new Date("2026-01-01T12:30:00.000Z")
  );
  assert.equal(resOverdue.isOverdue, true);
  assert.equal(resOverdue.isResponseOverdue, false);
  assert.equal(resOverdue.isResolutionOverdue, true);
  assert.equal(resOverdue.breachedKind, "resolution");
  assert.equal(resOverdue.firstResponseMinutes, 20);
  assert.equal(resOverdue.metResponseSla, true);

  // Resolved complaint is never overdue
  const resolvedEval = evaluateComplaintSla(
    {
      createdAt,
      priority: "urgent",
      status: "resolved",
      firstResponseAt: new Date("2026-01-01T10:10:00.000Z"),
      resolvedAt: new Date("2026-01-01T11:00:00.000Z"),
      ...defaultUrgent,
    },
    new Date("2026-01-05T10:00:00.000Z")
  );
  assert.equal(resolvedEval.isOverdue, false);
  assert.equal(resolvedEval.firstResponseMinutes, 10);
  assert.equal(resolvedEval.resolutionMinutes, 60);
  assert.equal(resolvedEval.metResponseSla, true);
});

test("notifyHighRiskComplaint fires for urgent and abuse complaints and respects alertsEnabled", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const inserted = [];

  t.mock.method(User, "findById", () =>
    queryChain({ _id: ownerId, email: "owner@northside.co" })
  );
  t.mock.method(Notification, "insertMany", async (docs) => {
    inserted.push(...docs);
    return docs;
  });

  const business = {
    _id: bizId,
    name: "Northside Clinic",
    owner: ownerId,
    members: [{ user: memberId, role: "member" }],
    slaConfig: { alertsEnabled: true, alertEmail: "" },
  };

  // Normal delay skips alerts
  const normalResult = await notifyHighRiskComplaint({
    complaint: { _id: new mongoose.Types.ObjectId(), issueType: "delay", priority: "normal", message: "Slightly late" },
    business,
  });
  assert.equal(normalResult.notified, false);
  assert.equal(inserted.length, 0);

  // Urgent complaint notifies owner + member
  const urgentResult = await notifyHighRiskComplaint({
    complaint: { _id: new mongoose.Types.ObjectId(), issueType: "delay", priority: "urgent", message: "Critical outage" },
    business,
  });
  assert.equal(urgentResult.notified, true);
  assert.equal(urgentResult.kind, "urgent_complaint");
  assert.equal(inserted.length, 2);

  // Abuse complaint notifies with abuse_complaint kind
  const abuseResult = await notifyHighRiskComplaint({
    complaint: { _id: new mongoose.Types.ObjectId(), issueType: "abuse", priority: "high", message: "Staff shouted at me" },
    business,
  });
  assert.equal(abuseResult.notified, true);
  assert.equal(abuseResult.kind, "abuse_complaint");
  assert.equal(inserted.length, 4);

  // Disabled alerts skip cleanly
  const disabledResult = await notifyHighRiskComplaint({
    complaint: { _id: new mongoose.Types.ObjectId(), issueType: "abuse", priority: "urgent", message: "Ignored" },
    business: { ...business, slaConfig: { alertsEnabled: false } },
  });
  assert.equal(disabledResult.notified, false);
  assert.equal(disabledResult.reason, "alerts_disabled");
});

test("GET /api/stats returns SLA overdue count and avg first-response / resolution metrics", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });
  const now = Date.now();

  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Complaint, "aggregate", async () => [
    {
      overview: [{ _id: null, total: 2, unresolved: 1, urgent: 1 }],
      categories: [{ _id: "refund", count: 2 }],
      priorities: [{ _id: "urgent", count: 1 }, { _id: "normal", count: 1 }],
      statuses: [{ _id: "new", count: 1 }, { _id: "resolved", count: 1 }],
      sentiments: [{ _id: "negative", count: 2 }],
      slaDocs: [
        {
          priority: "urgent",
          status: "new",
          createdAt: new Date(now - 90 * 60_000),
          firstResponseAt: null,
          resolvedAt: null,
          slaResponseDueAt: new Date(now - 60 * 60_000),
          slaResolutionDueAt: new Date(now + 30 * 60_000),
        },
        {
          priority: "normal",
          status: "resolved",
          createdAt: new Date(now - 120 * 60_000),
          firstResponseAt: new Date(now - 100 * 60_000), // 20 min
          resolvedAt: new Date(now - 60 * 60_000), // 60 min
          slaResponseDueAt: new Date(now + 300 * 60_000),
          slaResolutionDueAt: new Date(now + 1000 * 60_000),
        },
      ],
    },
  ]);

  const res = await invokeApp(app, {
    method: "GET",
    url: "/api/stats",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.overdue, 1);
  assert.equal(res.body.responseOverdue, 1);
  assert.equal(res.body.resolutionOverdue, 0);
  assert.equal(res.body.avgFirstResponseMinutes, 20);
  assert.equal(res.body.avgResolutionMinutes, 60);
  assert.equal(res.body.slaComplianceRate, 100);
});

test("notification endpoints list alerts and mark read / read-all", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const notifId = new mongoose.Types.ObjectId();
  const token = signAuthToken({ _id: userId, role: "owner" });

  t.mock.method(User, "findById", () =>
    queryChain({ _id: userId, name: "Owner", email: "owner@example.com", role: "owner" })
  );
  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
    select() {
      return this;
    },
    lean: async () => [],
  }));
  t.mock.method(Complaint, "find", () => queryChain([]));
  t.mock.method(Notification, "find", () =>
    queryChain([
      {
        _id: notifId,
        business: bizId,
        complaint: null,
        kind: "urgent_complaint",
        title: "Urgent complaint alert",
        message: "Immediate attention needed",
        emailSent: true,
        readAt: null,
        createdAt: new Date(),
      },
    ])
  );
  t.mock.method(Notification, "countDocuments", async () => 1);
  t.mock.method(Notification, "findOneAndUpdate", () =>
    queryChain({ _id: notifId, readAt: new Date() })
  );
  let markedAll = false;
  t.mock.method(Notification, "updateMany", async () => {
    markedAll = true;
    return { modifiedCount: 1 };
  });

  const listRes = await invokeApp(app, {
    method: "GET",
    url: "/api/notifications",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.unreadCount, 1);
  assert.equal(listRes.body.notifications[0].kind, "urgent_complaint");

  const readRes = await invokeApp(app, {
    method: "POST",
    url: `/api/notifications/${notifId}/read`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(readRes.status, 200);
  assert.ok(readRes.body.notification.readAt);

  const readAllRes = await invokeApp(app, {
    method: "POST",
    url: "/api/notifications/read-all",
    headers: { Authorization: `Bearer ${token}` },
    body: {},
  });
  assert.equal(readAllRes.status, 200);
  assert.equal(markedAll, true);
});
