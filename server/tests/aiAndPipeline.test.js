const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const mongoose = require("mongoose");

const llmPath = require.resolve("../llm");
const samples = require("../../eval/analysisSamples");

function loadFreshAnalysisWithMockedLlm(mockGenerateText) {
  delete require.cache[require.resolve("../analysis")];
  delete require.cache[require.resolve("../services/complaintPipeline")];
  require.cache[llmPath] = {
    id: llmPath,
    filename: llmPath,
    loaded: true,
    exports: mockGenerateText,
  };
  const analysis = require("../analysis");
  const pipeline = require("../services/complaintPipeline");
  return { analysis, pipeline };
}

function normalize(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

test("buildAnalysisPrompt has no evaluation sample leakage and no duplicate examples", () => {
  const { buildAnalysisPrompt } = require("../analysis");
  const prompt = buildAnalysisPrompt("__TEST_MESSAGE__");
  const normalizedPrompt = normalize(prompt);

  for (const [index, sample] of samples.entries()) {
    assert.equal(
      normalizedPrompt.includes(normalize(sample.message)),
      false,
      `Eval sample ${index + 1} leaked into prompt: "${sample.message}"`
    );
  }

  const exampleComplaints = prompt
    .split("\n")
    .filter((line) => line.startsWith("Complaint: "));
  assert.equal(
    new Set(exampleComplaints).size,
    exampleComplaints.length,
    "Prompt contains duplicate few-shot examples"
  );
});

test("analyzeComplaint retries schema errors and throws 502 instead of raw ZodError", async (t) => {
  let calls = 0;
  const { analysis } = loadFreshAnalysisWithMockedLlm(async () => {
    calls += 1;
    if (calls === 1) {
      // Valid JSON but invalid enum value
      return JSON.stringify({
        issueType: "billing",
        priority: "normal",
        sentiment: "negative",
        replyDraft: "Sorry about that.",
      });
    }
    return JSON.stringify({
      issueType: "refund",
      priority: "normal",
      sentiment: "negative",
      replyDraft: "Our team will review the charge.",
    });
  });

  t.after(() => {
    delete require.cache[llmPath];
    delete require.cache[require.resolve("../analysis")];
  });

  const ok = await analysis.analyzeComplaint("I was charged twice.");
  assert.equal(calls, 2);
  assert.equal(ok.issueType, "refund");

  // Persistent schema failure should throw statusCode 502
  const { analysis: failingAnalysis } = loadFreshAnalysisWithMockedLlm(
    async () => JSON.stringify({ issueType: "invalid" })
  );
  await assert.rejects(
    () => failingAnalysis.analyzeComplaint("Bad output test"),
    { statusCode: 502 }
  );
});

test("processComplaint uses business refundPolicy, regenerates unsafe drafts, and falls back safely", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const businessId = new mongoose.Types.ObjectId();
  const Business = require("../models/Business");
  const Complaint = require("../models/Complaint");

  let capturedPrompts = [];
  let attempt = 0;

  const { pipeline } = loadFreshAnalysisWithMockedLlm(async (prompt) => {
    capturedPrompts.push(prompt);
    attempt += 1;
    if (attempt === 1) {
      return JSON.stringify({
        issueType: "refund",
        priority: "normal",
        sentiment: "negative",
        replyDraft: "We will reimburse you right away.",
      });
    }
    if (attempt === 2) {
      // Regeneration returns a safe compliant reply
      return JSON.stringify({
        replyDraft: "We have received your refund request and our team will review it promptly.",
      });
    }
    if (attempt === 3) {
      return JSON.stringify({
        issueType: "refund",
        priority: "normal",
        sentiment: "negative",
        replyDraft: "Your refund has been issued.",
      });
    }
    // Second scenario: regeneration STILL violates safety -> deterministic fallback must be used
    return JSON.stringify({
      replyDraft: "Money will be returned to your card.",
    });
  });

  t.after(() => {
    delete require.cache[llmPath];
    delete require.cache[require.resolve("../analysis")];
    delete require.cache[require.resolve("../services/complaintPipeline")];
  });

  let activePolicy = "";
  t.mock.method(Business, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: businessId, refundPolicy: activePolicy }),
  }));

  t.mock.method(Complaint, "create", async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
  }));

  // Case 1: Regenerates safe draft when initial draft fails safety
  const saved1 = await pipeline.processComplaint(
    { businessId: String(businessId), message: "Please refund my order.", source: "email" },
    String(ownerId)
  );
  assert.equal(
    saved1.replyDraft,
    "We have received your refund request and our team will review it promptly."
  );

  // Case 2: Passes custom business refundPolicy and falls back deterministically when regeneration also fails
  activePolicy = "Refunds within 14 days for unopened items.";
  const saved2 = await pipeline.processComplaint(
    { businessId: String(businessId), message: "Refund please.", source: "email" },
    String(ownerId)
  );
  assert.ok(capturedPrompts[2].includes(activePolicy));
  assert.equal(
    saved2.replyDraft,
    pipeline.safeFallbackReply({ issueType: "refund", priority: "normal" })
  );
});

test("analyzeComplaint passes json_object responseFormat and llm maps Groq errors to 429/502/503", async (t) => {
  let capturedOptions = null;
  const { analysis } = loadFreshAnalysisWithMockedLlm(async (_prompt, options) => {
    capturedOptions = options;
    return JSON.stringify({
      issueType: "delay",
      priority: "normal",
      sentiment: "negative",
      replyDraft: "Our team will review the delay.",
    });
  });

  t.after(() => {
    delete require.cache[llmPath];
    delete require.cache[require.resolve("../analysis")];
  });

  await analysis.analyzeComplaint("Package is late.");
  assert.deepEqual(capturedOptions, { responseFormat: { type: "json_object" } });

  delete require.cache[llmPath];
  const generateText = require("../llm");
  const Groq = require("groq-sdk");

  assert.equal(
    generateText.mapGroqError(
      new Groq.RateLimitError(429, undefined, "rate limited", new Headers())
    ).statusCode,
    429
  );
  assert.equal(
    generateText.mapGroqError(
      new Groq.APIConnectionTimeoutError({ message: "timed out" })
    ).statusCode,
    503
  );
  assert.equal(
    generateText.mapGroqError(
      new Groq.AuthenticationError(401, undefined, "bad key", new Headers())
    ).statusCode,
    502
  );
  assert.equal(
    generateText.mapGroqError(
      new Groq.APIConnectionError({ message: "network down" })
    ).statusCode,
    503
  );

  const prevKey = process.env.GROQ_API_KEY;
  const prevTimeout = process.env.GROQ_TIMEOUT_MS;
  try {
    delete process.env.GROQ_API_KEY;
    await assert.rejects(() => generateText("hello"), { statusCode: 503 });

    process.env.GROQ_TIMEOUT_MS = "12000";
    assert.equal(generateText.getTimeoutMs(), 12000);
  } finally {
    if (prevKey !== undefined) process.env.GROQ_API_KEY = prevKey;
    else delete process.env.GROQ_API_KEY;
    if (prevTimeout !== undefined) process.env.GROQ_TIMEOUT_MS = prevTimeout;
    else delete process.env.GROQ_TIMEOUT_MS;
  }
});
