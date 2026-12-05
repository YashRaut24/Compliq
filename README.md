# Compliq

Compliq is a complaint-triage workspace for small businesses. It classifies customer messages, assigns a priority and sentiment, drafts an empathetic reply, and presents complaints in an inbox and dashboard.

## Features

- Classify complaints as refund, delay, abuse, or other.
- Assign low, normal, high, or urgent priority and positive, neutral, or negative sentiment.
- Generate a reply draft with Groq and run it through a refund-policy safety check.
- Review, edit, and save reply drafts.
- Filter and search complaints; view category, priority, and status charts.
- Create or load a business profile and associate incoming complaints with it.
- Upload CSV files for sequential, row-by-row processing with partial-success results.
- Validate the analysis evaluation dataset and report classification accuracy.

## Screenshots

These screenshots use synthetic demo complaints and do not show live customer or database records.

### Complaint inbox

![Compliq complaint inbox with sample complaints and reply drafts](docs/screenshots/inbox.png)

### Dashboard

![Compliq dashboard with sample complaint totals and charts](docs/screenshots/dashboard.png)

## Architecture

```mermaid
flowchart LR
  Browser["React + Vite UI<br/>Axios · Recharts"] -->|HTTP / JSON| API["Express API"]
  API --> Routes["Complaint · Stats · Business routes"]
  Routes --> Controllers["Controllers + Zod validation"]
  Controllers --> Mongo[("MongoDB<br/>Mongoose models")]
  Controllers --> Pipeline["Complaint pipeline"]
  Pipeline --> LLM["Groq chat completion"]
  Pipeline --> Safety["Reply safety check"]
  Pipeline --> Mongo
  Eval["50 labeled samples<br/>evaluation script"] --> LLM
```

The Express server waits for MongoDB before listening. For a new complaint, the pipeline validates the input, confirms that the business exists, requests structured analysis from Groq, checks the reply draft, and then saves the result. CSV rows go through this same pipeline sequentially; an individual row failure does not discard successful rows.

## Requirements

- Node.js 20.19+ (or 22.12+) and npm.
- MongoDB, running locally or available through a connection URI.
- A Groq API key and a model available to your Groq account for complaint analysis and evaluation.

## Local setup

Open two terminals from the repository root.

### 1. Configure and start the API

```powershell
cd server
npm install
Copy-Item ..\.env.example .env
```

Edit `server/.env` and set `MONGODB_URI`, `JWT_SECRET`, and `GROQ_API_KEY`. `GROQ_MODEL` is optional; the server defaults to `llama-3.3-70b-versatile`. Keep your secrets private and do not commit `.env`.

Start the backend:

```powershell
npm start
```

The server connects to MongoDB and listens on port `3000` by default. Check it at `http://localhost:3000/health`.

### 2. Configure and start the frontend

In the second terminal:

```powershell
cd client
npm install
Set-Content .env "VITE_API_BASE_URL=http://localhost:3000/api"
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). The API allows that origin by default. To use a different frontend origin, set `CLIENT_ORIGIN` in `server/.env`.

In the app, sign up or sign in, then open **Settings** to create a business profile. Its ID is remembered in that browser and used to scope your inbox, dashboard, and submitted complaints.

## API overview

All API paths are relative to `/api`, except `/health`. Protected endpoints require an `Authorization: Bearer <token>` header and scope access to businesses owned by the signed-in user.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Check server and database health. |
| `POST` | `/api/auth/register` | Create an account and return a JWT and user profile. |
| `POST` | `/api/auth/login` | Sign in with email and password and return a JWT. |
| `GET` | `/api/auth/me` | Return the signed-in user profile. |
| `GET` | `/api/complaints` | List complaints owned by the user with pagination; optional `businessId`, `category`, `urgency`, `status`, `search`, `page`, and `limit` query parameters. |
| `POST` | `/api/complaints` | Analyze and create a complaint for an owned business. Requires `businessId` and `message`; `source` is optional (`whatsapp`, `email`, or `other`). |
| `POST` | `/api/complaints/bulk` | Upload a CSV as multipart form field `file`. Requires `businessId,message,source` headers; accepts up to 10 rows and a 1 MB file. |
| `PATCH` | `/api/complaints/:id` | Update an owned complaint's `status`, `issueType`, or `priority`. |
| `DELETE` | `/api/complaints/:id` | Delete an owned complaint. |
| `PATCH` | `/api/complaints/:id/reply` | Update an owned complaint's `replyDraft`, subject to the safety check (resets reply status to `draft`). |
| `POST` | `/api/complaints/:id/reply/approve` | Approve an owned complaint's `replyDraft` after safety validation. |
| `POST` | `/api/complaints/:id/reply/send` | Record reply delivery (`email`, `whatsapp`, or `other`) and optionally resolve the complaint. |
| `GET` | `/api/stats` | Get complaint totals and category, priority, status, and sentiment breakdowns (optional `businessId` filter). |
| `GET` | `/api/businesses` | List business profiles owned by the user. |
| `GET` | `/api/businesses/:id` | Load an owned business profile. |
| `POST` | `/api/businesses` | Create a business profile owned by the signed-in user. |
| `PATCH` | `/api/businesses/:id` | Update an owned business profile. |

Example complaint request:

```json
{
  "businessId": "YOUR_BUSINESS_OBJECT_ID",
  "message": "My delivery is late and I need it for tonight's event.",
  "source": "email"
}
```

The bulk endpoint returns a result for each CSV data row, including its row number and any failure reason. CSV files must contain exactly the required headers.

## Evaluation

The evaluation set contains **50 labeled complaints**. The script compares the model's `issueType`, `priority`, and `sentiment` with the labels, and reports exact matches across all three fields. It validates analysis output and does not score reply-draft quality.

Validate the dataset without making model calls:

```powershell
node eval/testAnalysis.js --validate-only
```

Run the first 13 samples or the full set:

```powershell
node eval/testAnalysis.js --limit=13
node eval/testAnalysis.js
```

### Observed result

On **2026-11-12**, a 13-sample run using `openai/gpt-oss-20b` returned **12 valid responses out of 13**; one request failed with a Groq `429` rate-limit response. Among the 12 valid responses:

| Measure | Result |
| --- | ---: |
| Issue type | 12/12 (100.0%) |
| Priority | 10/12 (83.3%) |
| Sentiment | 12/12 (100.0%) |
| Exact match across all three labels | 10/12 (83.3%) |

These are subset results, not a verified score for all 50 samples. The script uses a live LLM, so results can vary with the model, prompt, and rate limits. Run the full command above to measure the current 50-sample result; do not infer full-set accuracy from this subset.

## Development checks

Run these from `client/`:

```powershell
npm run lint
npm run build
```
