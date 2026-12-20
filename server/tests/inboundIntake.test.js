const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests-only";

const llmPath = require.resolve("../llm");

function loadFreshAppWithMockedLlm(mockGenerateText) {
  for (const mod of [
    "../app",
    "../routes/inboundRoutes",
    "../controllers/inboundController",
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

const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const User = require("../models/User");
const { signAuthToken } = require("../services/auth");
const {
  verifyMetaSignature,
  extractEmailWebhookFields,
  extractWhatsAppMessages,
} = require("../controllers/inboundController");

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

test("inbound helper parsers extract email and WhatsApp fields and validate HMAC signatures", () => {
  const email = extractEmailWebhookFields({
    data: {
      from: "Maya Patel <maya@example.com>",
      subject: "Late delivery",
      text: "My package is 2 days overdue.",
      message_id: "msg-123",
    },
  });
  assert.equal(email.from, "maya@example.com");
  assert.equal(email.messageId, "msg-123");
  assert.ok(email.message.includes("Late delivery"));
  assert.ok(email.message.includes("overdue"));

  const wa = extractWhatsAppMessages({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: "wamid.abc",
                  from: "919876543210",
                  type: "text",
                  text: { body: "Please help with my refund" },
                },
                { id: "wamid.img", from: "919876543210", type: "image" },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(wa.length, 1);
  assert.equal(wa[0].externalMessageId, "wamid.abc");
  assert.equal(wa[0].customerContact, "+919876543210");

  const raw = Buffer.from('{"hello":"world"}', "utf8");
  const sig = `sha256=${crypto.createHmac("sha256", "sec123").update(raw).digest("hex")}`;
  assert.equal(verifyMetaSignature(raw, sig, "sec123"), true);
  assert.equal(verifyMetaSignature(raw, sig, "wrong"), false);
});

test("public intake form, email webhook, WhatsApp webhook, deduplication, and inbound config", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const bizId = new mongoose.Types.ObjectId();
  const secret = "webhook-secret-token-value-12345";
  const slug = "northside-bakery-abc123";
  let llmCalls = 0;

  const mockedApp = loadFreshAppWithMockedLlm(async () => {
    llmCalls += 1;
    return JSON.stringify({
      issueType: "delay",
      priority: "normal",
      sentiment: "negative",
      replyDraft: "Sorry for the delay; our team will review this promptly.",
    });
  });

  t.after(() => {
    delete require.cache[llmPath];
    for (const mod of [
      "../app",
      "../routes/inboundRoutes",
      "../controllers/inboundController",
      "../services/complaintPipeline",
      "../analysis",
    ]) {
      delete require.cache[require.resolve(mod)];
    }
  });

  let publicFormEnabled = true;
  const savedComplaints = [];

  t.mock.method(User, "findById", () =>
    queryChain({
      _id: ownerId,
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
      tokenVersion: 0,
    })
  );
  t.mock.method(Business, "findOne", (filter) => {
    if (filter.slug === slug || String(filter._id) === String(bizId)) {
      return queryChain({
        _id: bizId,
        owner: ownerId,
        name: "Northside Bakery",
        industry: "Retail",
        refundPolicy: "Manual review.",
        slug,
        publicFormEnabled,
        inboundWebhookSecret: secret,
      });
    }
    return queryChain(null);
  });
  t.mock.method(Business, "findOneAndUpdate", (_filter, update) =>
    queryChain({
      _id: bizId,
      owner: ownerId,
      name: "Northside Bakery",
      industry: "Retail",
      slug,
      publicFormEnabled,
      inboundWebhookSecret: update.$set?.inboundWebhookSecret || secret,
    })
  );
  t.mock.method(Complaint, "findOne", (filter) => {
    const match = savedComplaints.find(
      (doc) =>
        String(doc.business) === String(filter.business) &&
        doc.externalMessageId === filter.externalMessageId
    );
    return queryChain(match || null);
  });
  t.mock.method(Complaint, "create", async (doc) => {
    const created = { _id: new mongoose.Types.ObjectId(), ...doc };
    savedComplaints.push(created);
    return created;
  });

  // 1. Public business lookup exposes only safe fields
  const pubBiz = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/public/businesses/${slug}`,
  });
  assert.equal(pubBiz.status, 200);
  assert.equal(pubBiz.body.business.name, "Northside Bakery");
  assert.equal(pubBiz.body.business.inboundWebhookSecret, undefined);
  assert.equal(pubBiz.body.business.refundPolicy, undefined);

  // 2. Honeypot submission is silently swallowed without calling LLM or saving
  const botRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/public/businesses/${slug}/complaints`,
    body: {
      message: "Buy spam pills now!",
      website: "https://spam.example.com",
    },
  });
  assert.equal(botRes.status, 201);
  assert.equal(llmCalls, 0);
  assert.equal(savedComplaints.length, 0);

  // 3. Valid public submission creates complaint and hides internal triage fields
  const custRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/public/businesses/${slug}/complaints`,
    body: {
      message: "My birthday cake arrived late today.",
      source: "email",
      customerContact: "maya@example.com",
    },
  });
  assert.equal(custRes.status, 201);
  assert.ok(custRes.body.referenceId);
  assert.equal(custRes.body.complaint, undefined);
  assert.equal(llmCalls, 1);
  assert.equal(savedComplaints[0].intakeChannel, "public_form");

  // 4. Disabled public form returns 404
  publicFormEnabled = false;
  const disabledRes = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/public/businesses/${slug}`,
  });
  assert.equal(disabledRes.status, 404);
  publicFormEnabled = true;

  // 5. Email webhook rejects wrong secret, accepts valid secret, deduplicates repeats
  const badEmail = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/email/${slug}`,
    headers: { "X-Webhook-Secret": "wrong-secret" },
    body: { from: "a@b.com", text: "Help!" },
  });
  assert.equal(badEmail.status, 401);

  const emailPayload = {
    from: "Alice <alice@example.com>",
    subject: "Delayed order",
    text: "Still waiting for delivery.",
    messageId: "em-001",
  };
  const emailOk = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/email/${slug}`,
    headers: { "X-Webhook-Secret": secret },
    body: emailPayload,
  });
  assert.equal(emailOk.status, 201);
  assert.equal(emailOk.body.duplicate, false);

  const emailDup = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/email/${slug}`,
    headers: { "X-Webhook-Secret": secret },
    body: emailPayload,
  });
  assert.equal(emailDup.status, 200);
  assert.equal(emailDup.body.duplicate, true);

  // 6. WhatsApp webhook verification handshake + HMAC POST + dedupe
  const waVerifyFail = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/webhooks/whatsapp/${slug}?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=12345`,
  });
  assert.equal(waVerifyFail.status, 403);

  const waVerifyOk = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/webhooks/whatsapp/${slug}?hub.mode=subscribe&hub.verify_token=${secret}&hub.challenge=challenge_ok`,
  });
  assert.equal(waVerifyOk.status, 200);
  assert.equal(waVerifyOk.body, "challenge_ok");

  const waRaw = Buffer.from(
    JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.001",
                    from: "919876543210",
                    type: "text",
                    text: { body: "Order hasn't arrived yet" },
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
    "utf8"
  );
  const waBadSig = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/whatsapp/${slug}`,
    headers: { "X-Hub-Signature-256": "sha256=invalid" },
    body: waRaw,
  });
  assert.equal(waBadSig.status, 401);

  const waSig = `sha256=${crypto.createHmac("sha256", secret).update(waRaw).digest("hex")}`;
  const waOk = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/whatsapp/${slug}`,
    headers: { "X-Hub-Signature-256": waSig },
    body: waRaw,
  });
  assert.equal(waOk.status, 200);
  assert.equal(waOk.body.created, 1);

  const waDup = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/webhooks/whatsapp/${slug}`,
    headers: { "X-Hub-Signature-256": waSig },
    body: waRaw,
  });
  assert.equal(waDup.status, 200);
  assert.equal(waDup.body.duplicates, 1);

  // 7. Owner inbound-config + secret rotation
  const token = signAuthToken({ _id: ownerId, role: "owner", tokenVersion: 0 });
  const cfgRes = await invokeApp(mockedApp, {
    method: "GET",
    url: `/api/businesses/${bizId}/inbound-config`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cfgRes.status, 200);
  assert.ok(cfgRes.body.inbound.publicFormUrl.endsWith(`/submit/${slug}`));

  const rotRes = await invokeApp(mockedApp, {
    method: "POST",
    url: `/api/businesses/${bizId}/rotate-webhook-secret`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(rotRes.status, 200);
  assert.notEqual(rotRes.body.inbound.webhookSecret, secret);
});
