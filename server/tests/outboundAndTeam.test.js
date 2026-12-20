const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const { app } = require("../app");
const User = require("../models/User");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const WorkspaceInvite = require("../models/WorkspaceInvite");
const ComplaintActivity = require("../models/ComplaintActivity");
const { signAuthToken, hashToken } = require("../services/auth");
const {
  getDeliveryCapabilities,
  sendEmailViaResend,
  sendWhatsAppViaCloudApi,
} = require("../services/outboundMailer");
const { getRetryDelayMs } = require("../services/deliveryRetryQueue");
const { extractWhatsAppStatuses } = require("../controllers/inboundController");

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

    app(req, res, reject);
  });
}

test("outbound providers send payloads, detect retryable errors, and parse delivery webhooks", async (t) => {
  const prevResend = process.env.RESEND_API_KEY;
  const prevFrom = process.env.OUTBOUND_EMAIL_FROM;
  const prevWaToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const prevWaPhone = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const prevWebhookSecret = process.env.RESEND_WEBHOOK_SECRET;

  t.after(() => {
    process.env.RESEND_API_KEY = prevResend || "";
    process.env.OUTBOUND_EMAIL_FROM = prevFrom || "";
    process.env.WHATSAPP_ACCESS_TOKEN = prevWaToken || "";
    process.env.WHATSAPP_PHONE_NUMBER_ID = prevWaPhone || "";
    process.env.RESEND_WEBHOOK_SECRET = prevWebhookSecret || "";
  });

  process.env.RESEND_API_KEY = "re_test_key";
  process.env.OUTBOUND_EMAIL_FROM = "support@example.com";
  process.env.WHATSAPP_ACCESS_TOKEN = "wa_test_token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789";
  process.env.RESEND_WEBHOOK_SECRET = "delivery_secret_123";

  assert.deepEqual(getDeliveryCapabilities(), { email: true, whatsapp: true });
  assert.equal(getRetryDelayMs(1), 10_000);
  assert.equal(getRetryDelayMs(2), 60_000);

  let callCount = 0;
  t.mock.method(global, "fetch", async () => {
    callCount += 1;
    if (callCount === 1) {
      return new Response(JSON.stringify({ id: "em_live_1" }), { status: 200 });
    }
    if (callCount === 2) {
      return new Response(
        JSON.stringify({ messages: [{ id: "wamid.live.1" }] }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ message: "rate limited" }), {
      status: 429,
    });
  });

  const emailRes = await sendEmailViaResend({
    to: "maya@example.com",
    subject: "Update",
    text: "We are reviewing your order.",
  });
  assert.deepEqual(emailRes, { provider: "resend", externalId: "em_live_1" });

  const waRes = await sendWhatsAppViaCloudApi({
    to: "+91 98765 43210",
    text: "Thanks for reaching out!",
  });
  assert.deepEqual(waRes, {
    provider: "whatsapp_cloud",
    externalId: "wamid.live.1",
  });

  await assert.rejects(
    () =>
      sendEmailViaResend({
        to: "maya@example.com",
        subject: "Update",
        text: "Retry test",
      }),
    (err) => err.retryable === true && err.statusCode === 503
  );

  // WhatsApp status webhook parser
  const parsedStatuses = extractWhatsAppStatuses({
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [
                {
                  id: "wamid.live.1",
                  status: "failed",
                  errors: [{ title: "Message undeliverable" }],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(parsedStatuses.length, 1);
  assert.equal(parsedStatuses[0].status, "failed");
  assert.equal(parsedStatuses[0].error, "Message undeliverable");

  // Resend bounce delivery webhook
  let capturedUpdate = null;
  t.mock.method(Complaint, "findOneAndUpdate", (_filter, update) => {
    capturedUpdate = update.$set;
    return queryChain({ _id: new mongoose.Types.ObjectId() });
  });

  const badSecret = await invokeApp({
    method: "POST",
    url: "/api/webhooks/delivery/email",
    headers: { "X-Webhook-Secret": "bad" },
    body: { type: "email.bounced", data: { email_id: "em_live_1" } },
  });
  assert.equal(badSecret.status, 401);

  const bounceOk = await invokeApp({
    method: "POST",
    url: "/api/webhooks/delivery/email",
    headers: { "X-Webhook-Secret": "delivery_secret_123" },
    body: {
      type: "email.bounced",
      data: {
        email_id: "em_live_1",
        bounce: { message: "Mailbox does not exist" },
      },
    },
  });
  assert.equal(bounceOk.status, 200);
  assert.equal(bounceOk.body.status, "bounced");
  assert.equal(capturedUpdate.replyDeliveryStatus, "bounced");
  assert.equal(capturedUpdate.replyDeliveryError, "Mailbox does not exist");
});

test("team RBAC, invites, complaint assignment, internal notes, and audit activity log", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const complaintId = new mongoose.Types.ObjectId();

  const ownerToken = signAuthToken({ _id: ownerId, role: "owner", tokenVersion: 0 });
  const memberToken = signAuthToken({ _id: memberId, role: "member", tokenVersion: 0 });

  const businessDoc = {
    _id: bizId,
    owner: ownerId,
    name: "Northside Bakery",
    members: [],
  };

  t.mock.method(User, "findById", (id) => {
    if (String(id) === String(ownerId)) {
      return queryChain({
        _id: ownerId,
        name: "Maya Owner",
        email: "maya@example.com",
        role: "owner",
        tokenVersion: 0,
      });
    }
    if (String(id) === String(memberId)) {
      return queryChain({
        _id: memberId,
        name: "Sam Member",
        email: "sam@example.com",
        role: "member",
        tokenVersion: 0,
      });
    }
    return queryChain(null);
  });

  t.mock.method(Business, "find", () => ({
    distinct: async () => [bizId],
  }));
  t.mock.method(Business, "findById", () => queryChain(businessDoc));
  t.mock.method(Business, "updateOne", async (_filter, update) => {
    if (update.$push?.members) {
      businessDoc.members.push(update.$push.members);
    }
    if (update.$pull?.members) {
      businessDoc.members = businessDoc.members.filter(
        (m) => String(m.user) !== String(update.$pull.members.user)
      );
    }
    return { modifiedCount: 1 };
  });

  let savedInvite = null;
  t.mock.method(WorkspaceInvite, "create", async (doc) => {
    savedInvite = { _id: new mongoose.Types.ObjectId(), ...doc };
    return savedInvite;
  });
  t.mock.method(WorkspaceInvite, "findOne", (filter) =>
    queryChain(
      savedInvite && filter.tokenHash === savedInvite.tokenHash
        ? savedInvite
        : null
    )
  );
  t.mock.method(WorkspaceInvite, "updateOne", async (_filter, update) => {
    if (savedInvite) Object.assign(savedInvite, update.$set);
    return { modifiedCount: 1 };
  });

  const complaintDoc = {
    _id: complaintId,
    business: bizId,
    message: "Order delayed",
    assignedTo: null,
    internalNotes: [],
  };
  t.mock.method(Complaint, "findOne", () => queryChain(complaintDoc));
  t.mock.method(Complaint, "findOneAndUpdate", (_filter, update) => {
    if (update.$set) Object.assign(complaintDoc, update.$set);
    if (update.$push?.internalNotes) {
      complaintDoc.internalNotes.push(update.$push.internalNotes);
    }
    return queryChain(complaintDoc);
  });

  t.mock.method(ComplaintActivity, "find", () =>
    queryChain([
      {
        _id: new mongoose.Types.ObjectId(),
        actorName: "Maya Owner",
        action: "note_added",
        details: { preview: "Called courier" },
        createdAt: new Date(),
      },
    ])
  );

  // 1. Member cannot invite teammates (403 RBAC check)
  const memberInviteAttempt = await invokeApp({
    method: "POST",
    url: `/api/businesses/${bizId}/invites`,
    headers: { Authorization: `Bearer ${memberToken}` },
    body: { email: "new@example.com", role: "member" },
  });
  assert.equal(memberInviteAttempt.status, 403);

  // 2. Owner creates invite
  const ownerInvite = await invokeApp({
    method: "POST",
    url: `/api/businesses/${bizId}/invites`,
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { email: "sam@example.com", role: "member" },
  });
  assert.equal(ownerInvite.status, 201);
  assert.ok(savedInvite);

  // 3. Accept invite adds Sam as member
  const rawToken = "z".repeat(32);
  savedInvite.tokenHash = hashToken(rawToken);
  const acceptRes = await invokeApp({
    method: "POST",
    url: "/api/businesses/invites/accept",
    headers: { Authorization: `Bearer ${memberToken}` },
    body: { token: rawToken },
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(businessDoc.members.length, 1);

  // 4. Cannot remove primary owner (400)
  const removePrimary = await invokeApp({
    method: "DELETE",
    url: `/api/businesses/${bizId}/members/${ownerId}`,
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(removePrimary.status, 400);

  // 5. Assign complaint rejects non-member (400), accepts member (200)
  const assignOutsider = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/assign`,
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { assignedTo: String(outsiderId) },
  });
  assert.equal(assignOutsider.status, 400);

  const assignMember = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/assign`,
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { assignedTo: String(memberId) },
  });
  assert.equal(assignMember.status, 200);
  assert.equal(String(assignMember.body.complaint.assignedTo), String(memberId));

  // 6. Add internal note & fetch audit log
  const noteRes = await invokeApp({
    method: "POST",
    url: `/api/complaints/${complaintId}/notes`,
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { text: "Called courier, replacement arriving tomorrow." },
  });
  assert.equal(noteRes.status, 201);
  assert.equal(noteRes.body.complaint.internalNotes.length, 1);

  const actRes = await invokeApp({
    method: "GET",
    url: `/api/complaints/${complaintId}/activity`,
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(actRes.status, 200);
  assert.equal(actRes.body.activity[0].action, "note_added");
});
