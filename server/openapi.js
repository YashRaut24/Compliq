const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Compliq API",
    version: "1.0.0",
    description:
      "Multi-tenant complaint triage API with AI classification, refund-policy safety checks, HttpOnly cookie auth with refresh rotation, async CSV bulk import jobs, and LLM usage telemetry.",
  },
  servers: [
    {
      url: "http://localhost:3000",
      description: "Local development server",
    },
  ],
  tags: [
    { name: "Health" },
    { name: "Auth" },
    { name: "Businesses" },
    { name: "Complaints" },
    { name: "Bulk Import" },
    { name: "Stats" },
    { name: "Public Intake" },
    { name: "Webhooks" },
  ],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: "compliq_access",
      },
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
    schemas: {
      User: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          email: { type: "string", format: "email" },
          role: { type: "string", enum: ["owner", "member"] },
          emailVerified: { type: "boolean" },
        },
      },
      Business: {
        type: "object",
        properties: {
          _id: { type: "string" },
          owner: { type: "string" },
          name: { type: "string" },
          industry: { type: "string" },
          refundPolicy: { type: "string" },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
        },
      },
      Complaint: {
        type: "object",
        properties: {
          _id: { type: "string" },
          business: { type: "string" },
          message: { type: "string" },
          source: { type: "string", enum: ["email", "whatsapp", "other"] },
          customerContact: { type: "string" },
          issueType: { type: "string", enum: ["refund", "delay", "abuse", "other"] },
          priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
          sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
          status: { type: "string", enum: ["new", "in_review", "resolved"] },
          replyDraft: { type: "string" },
          replyStatus: { type: "string", enum: ["draft", "approved", "sent"] },
          replyApprovedAt: { type: "string", format: "date-time", nullable: true },
          replySentAt: { type: "string", format: "date-time", nullable: true },
          replySentChannel: {
            type: "string",
            enum: ["email", "whatsapp", "other"],
            nullable: true,
          },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
        },
      },
      BulkImportJob: {
        type: "object",
        properties: {
          id: { type: "string" },
          filename: { type: "string" },
          status: {
            type: "string",
            enum: [
              "queued",
              "processing",
              "completed",
              "completed_with_errors",
              "failed",
              "cancelled",
            ],
          },
          total: { type: "integer" },
          processed: { type: "integer" },
          succeeded: { type: "integer" },
          failed: { type: "integer" },
          results: {
            type: "array",
            items: {
              type: "object",
              properties: {
                row: { type: "integer" },
                success: { type: "boolean" },
                complaintId: { type: "string", nullable: true },
                error: { type: "string", nullable: true },
              },
            },
          },
        },
      },
      ErrorResponse: {
        type: "object",
        properties: {
          message: { type: "string" },
          requestId: { type: "string" },
        },
      },
    },
  },
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
  paths: {
    "/health": {
      get: {
        tags: ["Health"],
        security: [],
        summary: "Check API and MongoDB health",
        responses: {
          200: { description: "Connected" },
          503: { description: "Database disconnected" },
        },
      },
    },
    "/api/auth/register": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Create account and set HttpOnly session cookies",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string" },
                  email: { type: "string", format: "email" },
                  password: { type: "string", minLength: 8 },
                },
              },
            },
          },
        },
        responses: {
          201: { description: "Registered" },
          409: { description: "Email already exists" },
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Sign in and set HttpOnly session cookies",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email" },
                  password: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "Signed in" },
          401: { description: "Invalid credentials" },
        },
      },
    },
    "/api/auth/refresh": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Rotate refresh token cookie and issue new access cookie",
        responses: {
          200: { description: "Rotated" },
          401: { description: "Expired or reused token" },
        },
      },
    },
    "/api/auth/logout": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Revoke current refresh session and clear auth cookies",
        responses: { 200: { description: "Signed out" } },
      },
    },
    "/api/auth/logout-all": {
      post: {
        tags: ["Auth"],
        summary: "Revoke all refresh sessions and increment tokenVersion",
        responses: { 200: { description: "Signed out from all devices" } },
      },
    },
    "/api/auth/me": {
      get: {
        tags: ["Auth"],
        summary: "Return the signed-in user profile",
        responses: {
          200: { description: "User profile" },
          401: { description: "Authentication required" },
        },
      },
    },
    "/api/auth/verify-email": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Verify email using single-use token",
        responses: {
          200: { description: "Email verified" },
          400: { description: "Invalid or expired token" },
        },
      },
    },
    "/api/auth/resend-verification": {
      post: {
        tags: ["Auth"],
        summary: "Send a new email verification link",
        responses: { 200: { description: "Verification email sent" } },
      },
    },
    "/api/auth/forgot-password": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Request a password reset email (anti-enumeration)",
        responses: { 200: { description: "Generic confirmation" } },
      },
    },
    "/api/auth/reset-password": {
      post: {
        tags: ["Auth"],
        security: [],
        summary: "Reset password with single-use token and revoke all sessions",
        responses: {
          200: { description: "Password updated" },
          400: { description: "Invalid or expired token" },
        },
      },
    },
    "/api/businesses": {
      get: {
        tags: ["Businesses"],
        summary: "List businesses owned by the signed-in user",
        responses: { 200: { description: "Business list" } },
      },
      post: {
        tags: ["Businesses"],
        summary: "Create a business profile",
        responses: { 201: { description: "Business created" } },
      },
    },
    "/api/businesses/{id}": {
      get: {
        tags: ["Businesses"],
        summary: "Get an owned business profile",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Business" }, 404: { description: "Not found" } },
      },
      patch: {
        tags: ["Businesses"],
        summary: "Update an owned business profile",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Updated" }, 404: { description: "Not found" } },
      },
    },
    "/api/complaints": {
      get: {
        tags: ["Complaints"],
        summary: "List complaints with filters, search, and pagination",
        parameters: [
          { name: "businessId", in: "query", schema: { type: "string" } },
          { name: "category", in: "query", schema: { type: "string" } },
          { name: "urgency", in: "query", schema: { type: "string" } },
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
        ],
        responses: { 200: { description: "Complaint list and pagination" } },
      },
      post: {
        tags: ["Complaints"],
        summary: "Analyze and create a complaint with optional customerContact",
        responses: { 201: { description: "Complaint created" } },
      },
    },
    "/api/complaints/{id}": {
      patch: {
        tags: ["Complaints"],
        summary: "Update complaint status, issueType, priority, or customerContact",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Updated" } },
      },
      delete: {
        tags: ["Complaints"],
        summary: "Delete an owned complaint",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Deleted" } },
      },
    },
    "/api/complaints/{id}/reply": {
      patch: {
        tags: ["Complaints"],
        summary: "Save edited reply draft after policy safety check",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Saved" }, 400: { description: "Safety violation" } },
      },
    },
    "/api/complaints/{id}/reply/approve": {
      post: {
        tags: ["Complaints"],
        summary: "Approve reply draft after policy safety check",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Approved" } },
      },
    },
    "/api/complaints/{id}/reply/send": {
      post: {
        tags: ["Complaints"],
        summary: "Record reply delivery and optionally mark resolved",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Recorded" } },
      },
    },
    "/api/complaints/bulk": {
      post: {
        tags: ["Bulk Import"],
        summary: "Queue an async CSV bulk import job (up to 100 rows, max 2 MB)",
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                properties: {
                  file: { type: "string", format: "binary" },
                },
              },
            },
          },
        },
        responses: { 202: { description: "Queued bulk import job" } },
      },
    },
    "/api/complaints/bulk/jobs": {
      get: {
        tags: ["Bulk Import"],
        summary: "List the 10 most recent bulk import jobs",
        responses: { 200: { description: "Job list" } },
      },
    },
    "/api/complaints/bulk/jobs/{jobId}": {
      get: {
        tags: ["Bulk Import"],
        summary: "Poll progress and per-row results of a bulk import job",
        parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Job status" }, 404: { description: "Not found" } },
      },
    },
    "/api/complaints/bulk/jobs/{jobId}/cancel": {
      post: {
        tags: ["Bulk Import"],
        summary: "Cancel a queued or processing bulk import job",
        parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          200: { description: "Cancelled" },
          409: { description: "Already finished" },
        },
      },
    },
    "/api/stats": {
      get: {
        tags: ["Stats"],
        summary: "Get complaint counts and breakdowns",
        parameters: [{ name: "businessId", in: "query", schema: { type: "string" } }],
        responses: { 200: { description: "Stats summary" } },
      },
    },
    "/api/stats/llm": {
      get: {
        tags: ["Stats"],
        summary: "Get LLM token, latency, and estimated cost telemetry",
        parameters: [
          { name: "businessId", in: "query", schema: { type: "string" } },
          { name: "days", in: "query", schema: { type: "integer", default: 30, minimum: 1, maximum: 90 } },
        ],
        responses: { 200: { description: "LLM usage summary" } },
      },
    },
    "/api/businesses/{id}/inbound-config": {
      get: {
        tags: ["Businesses"],
        summary: "Get public form URL, webhook URLs, and webhook secret",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Inbound config" }, 404: { description: "Not found" } },
      },
    },
    "/api/businesses/{id}/rotate-webhook-secret": {
      post: {
        tags: ["Businesses"],
        summary: "Rotate the business inbound webhook secret / verify token",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Rotated config" }, 404: { description: "Not found" } },
      },
    },
    "/api/public/businesses/{slug}": {
      get: {
        tags: ["Public Intake"],
        security: [],
        summary: "Fetch public business info for the shareable complaint form",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Public form metadata" }, 404: { description: "Form disabled or not found" } },
      },
    },
    "/api/public/businesses/{slug}/complaints": {
      post: {
        tags: ["Public Intake"],
        security: [],
        summary: "Submit a customer complaint via public form (rate-limited, honeypot + optional Turnstile CAPTCHA)",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 201: { description: "Complaint received" }, 400: { description: "Validation or CAPTCHA failed" }, 429: { description: "Rate limit exceeded" } },
      },
    },
    "/api/webhooks/email/{slug}": {
      post: {
        tags: ["Webhooks"],
        security: [],
        summary: "Receive inbound forwarded email complaint (X-Webhook-Secret header)",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 201: { description: "Created" }, 200: { description: "Duplicate ignored" }, 401: { description: "Invalid secret" } },
      },
    },
    "/api/webhooks/whatsapp/{slug}": {
      get: {
        tags: ["Webhooks"],
        security: [],
        summary: "Meta WhatsApp Business webhook verification handshake",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Challenge echoed" }, 403: { description: "Verification failed" } },
      },
      post: {
        tags: ["Webhooks"],
        security: [],
        summary: "Receive WhatsApp Business Cloud API text message events (X-Hub-Signature-256)",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Accepted with created/duplicate counts" }, 401: { description: "Invalid signature" } },
      },
    },
  },
};

module.exports = openApiSpec;
