const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.PORT = process.env.E2E_PORT || "3100";
process.env.CLIENT_ORIGIN = process.env.E2E_CLIENT_ORIGIN || "http://localhost:4173";
process.env.JWT_SECRET = "e2e-local-test-secret-0123456789abcdef";
process.env.AUTH_COOKIE_SECURE = "false";
process.env.AUTH_COOKIE_SAMESITE = "lax";

// Deterministic AI stub so E2E tests never depend on external Groq keys or rate limits.
const llmPath = require.resolve("../llm");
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
        "Thank you for reaching out. Our team has received your complaint and will review it promptly.",
    });
  },
};

const { app } = require("../app");

let server;
let mongod;

async function start() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const port = Number(process.env.PORT);
  server = app.listen(port, "localhost", () => {
    process.stdout.write(`E2E API ready on http://localhost:${port}\n`);
  });
}

async function shutdown() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect().catch(() => {});
  if (mongod) {
    await mongod.stop().catch(() => {});
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

start().catch((error) => {
  process.stderr.write(`Failed to start E2E server: ${error.stack || error}\n`);
  process.exit(1);
});
