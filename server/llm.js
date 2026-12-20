const Groq = require("groq-sdk");
const { recordLlmUsage } = require("./services/llmTelemetry");

const DEFAULT_TIMEOUT_MS = 25000;
const DEFAULT_MAX_RETRIES = 1;

let groq;
let configuredApiKey;
let configuredTimeout;

function httpError(message, statusCode, cause) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (cause) {
    error.cause = cause;
  }
  return error;
}

function getTimeoutMs() {
  const parsed = Number(process.env.GROQ_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw httpError("AI service is not configured", 503);
  }

  const timeout = getTimeoutMs();
  if (!groq || configuredApiKey !== apiKey || configuredTimeout !== timeout) {
    groq = new Groq({
      apiKey,
      timeout,
      maxRetries: DEFAULT_MAX_RETRIES,
    });
    configuredApiKey = apiKey;
    configuredTimeout = timeout;
  }

  return groq;
}

function mapGroqError(error) {
  if (error?.statusCode) {
    return error;
  }

  if (error instanceof Groq.RateLimitError || error?.status === 429) {
    return httpError(
      "AI service rate limit exceeded. Please try again shortly.",
      429,
      error
    );
  }

  if (
    error instanceof Groq.APIConnectionTimeoutError ||
    error?.name === "APIConnectionTimeoutError"
  ) {
    return httpError(
      "AI service timed out. Please try again.",
      503,
      error
    );
  }

  if (
    error instanceof Groq.AuthenticationError ||
    error instanceof Groq.PermissionDeniedError ||
    error?.status === 401 ||
    error?.status === 403
  ) {
    return httpError(
      "AI service authentication failed.",
      502,
      error
    );
  }

  if (
    error instanceof Groq.APIConnectionError ||
    error instanceof Groq.InternalServerError ||
    (typeof error?.status === "number" && error.status >= 500)
  ) {
    return httpError(
      "AI service is temporarily unavailable. Please try again later.",
      503,
      error
    );
  }

  if (error instanceof Groq.APIError || typeof error?.status === "number") {
    return httpError(
      "Upstream AI service rejected the request.",
      502,
      error
    );
  }

  return httpError("Upstream AI service error.", 502, error);
}

async function generateText(prompt, options = {}) {
  if (typeof prompt !== "string" || prompt.trim() === "") {
    throw new Error("Prompt must be a non-empty string");
  }

  const client = getGroqClient();
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const payload = {
    model,
    messages: [{ role: "user", content: prompt }],
  };

  if (options.responseFormat) {
    payload.response_format = options.responseFormat;
  }

  const startTime = process.hrtime.bigint();
  let completion;
  try {
    completion = await client.chat.completions.create(payload);
  } catch (error) {
    const mapped = mapGroqError(error);
    const latencyMs = Number(process.hrtime.bigint() - startTime) / 1e6;
    recordLlmUsage({
      model,
      latencyMs,
      status: "error",
      errorStatusCode: mapped.statusCode || 502,
    });
    throw mapped;
  }

  const latencyMs = Number(process.hrtime.bigint() - startTime) / 1e6;
  const usage = completion?.usage || {};
  const text = completion?.choices?.[0]?.message?.content;

  if (typeof text !== "string" || text.trim() === "") {
    recordLlmUsage({
      model: completion?.model || model,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
      totalTokens: usage.total_tokens,
      latencyMs,
      status: "error",
      errorStatusCode: 502,
    });
    throw httpError("AI service returned an empty response.", 502);
  }

  recordLlmUsage({
    model: completion?.model || model,
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
    latencyMs,
    status: "success",
  });

  return text;
}

generateText.mapGroqError = mapGroqError;
generateText.getTimeoutMs = getTimeoutMs;

module.exports = generateText;
