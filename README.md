# AI Resume Platform

AI Resume Platform is a full-stack application for analyzing resumes, matching candidates to roles, generating interview questions, and building or improving resumes. It combines PDF text extraction in the browser with structured AI responses, JWT-based account security, MongoDB persistence, Redis-backed OTP delivery, and Razorpay subscription payments.

## Core Features

### Resume and Career Tools
- Analyze an uploaded text-based PDF resume against an optional job description and receive an ATS score, category scores, strengths, weaknesses, priorities, keywords, and suggested rewrites.
- Match a candidate to roles using either a resume PDF or manually entered skills and experience.
- Generate technical or HR/behavioral interview questions from a resume PDF or manual candidate information.
- Build a resume from structured form data or improve an existing resume PDF, then export the generated resume as a PDF.
- Export resume analysis and interview preparation reports to PDF or HTML from the browser.

### Accounts and Security
- Register with email/password, verify the address through a Redis-expiring OTP, log in, log out, refresh sessions, and sign in with Google.
- Use 15-minute access cookies/tokens and 7-day refresh cookies/tokens with refresh-token hashing stored in MongoDB.
- Enforce allowed origins for authentication requests and use same-origin API proxying for browser requests.
- Apply general and authentication rate limits; OTP resends are limited by email and failed OTP attempts are locked in Redis.

### Usage and Payments
- Allow three successful AI requests per free account.
- Refund a consumed free request if the AI operation fails.
- Provide paid monthly and six-month plans through Razorpay checkout.
- Persist payment attempts and use idempotency keys, unique database constraints, and a fenced attempt ID to prevent duplicate checkout processing.
- Verify Razorpay webhook signatures and process captured/failed events transactionally, with event de-duplication.

### Reliability and State
- Use Gemini as the primary AI provider with Groq fallback for overload, timeout, and common provider-rate-limit responses.
- Validate AI JSON responses with Zod before returning them.
- Cache tool results and authentication state in TanStack React Query.
- Process OTP emails through a BullMQ queue with retry and exponential backoff.

## Architecture & Engineering Highlights

```mermaid
flowchart LR
    U[Browser] -->|React SPA| F[Frontend: React 19 + Vite]
    F -->|PDF extraction and PDF export| L[Browser PDF.js / jsPDF]
    F -->|Same-origin HTTP + credentials| E[Express API]
    E -->|JWT verification| A[Auth / OTP middleware]
    A --> M[(MongoDB)]
    E --> M
    E -->|BullMQ jobs| R[(Redis)]
    R --> W[Email worker]
    W -->|SMTP| G[Gmail / Nodemailer]
    E -->|Gemini primary| GM[Google Gemini API]
    E -->|Groq fallback| GQ[Groq API]
    E -->|Checkout| P[Razorpay API]
    P -->|Signed webhook| E
```

### Engineering Highlights
- **Authentication:** Access and refresh JWTs are issued in HTTP-only, `SameSite=Lax` cookies. Refresh tokens are stored as hashes rather than raw tokens.
- **AI response contract:** Gemini and Groq are prompted for JSON, then responses are parsed and checked against Zod schemas before reaching the client.
- **AI provider fallback:** Gemini uses a 22-second timeout and Gemini 3.6 Flash is the primary model. Groq OpenAI-compatible GPT OSS 20B is used for overloaded, timed-out, or rate-limited Gemini calls, with a 15-second completion timeout.
- **Quota accounting:** Free usage is reserved atomically with `findOneAndUpdate` and refunded when a successful AI operation is not completed. Pro users bypass the free quota while their subscription date is active.
- **Payment idempotency:** Checkout claims a `(userId, idempotencyKey)` pair with a unique MongoDB index, returns existing open orders, and fences asynchronous finalization with an attempt UUID.
- **Webhook idempotency:** Razorpay event IDs are recorded in MongoDB and webhook updates run in a transaction. Captured payments extend an active subscription from the existing expiry or the current time.
- **OTP delivery:** OTP values are hashed and stored in Redis for 10 minutes. BullMQ retries failed email jobs three times with exponential backoff and limits the email worker to five concurrent jobs.
- **Browser-side PDF handling:** PDF text extraction is capped at five pages and 15,000 characters. Upload validation rejects non-PDFs and files larger than 5 MB.

## Tech Stack

| Area | Technology | Major Version |
|---|---|---:|
| Frontend | React | 19 |
| Frontend | React Router | 7 |
| Frontend | TypeScript | 6 |
| Frontend | Vite | 8 |
| Frontend | Tailwind CSS | 4 |
| Frontend | TanStack React Query | 5 |
| Frontend | React Hook Form + Zod resolvers | 7 / 5 |
| Frontend | Axios | 1 |
| Frontend | PDF.js | 6 |
| Frontend | jsPDF | 4 |
| Backend | Node.js / ESM | ES2020 target |
| Backend | Express | 5 |
| Backend | TypeScript / tsx | 7 / 4 |
| Backend | Zod | 4 |
| Backend | JSON Web Token | 9 |
| Backend | bcrypt | 6 |
| Backend | Helmet / CORS / cookie-parser | 8 / 2.8 / 1.4 |
| Database | MongoDB / Mongoose | 9 |
| Queue / Cache | Redis / ioredis / BullMQ | 6 / 6 |
| AI | Google GenAI SDK | 2 |
| AI | OpenAI-compatible Groq client | 7 |
| Payments | Razorpay SDK | 2 |
| Email | Nodemailer | 10 |
| Tooling | ESLint | 10 |


## Project Structure

```text
AiResume/
├── backend/
│   ├── src/
│   │   ├── config/          # Environment, database, Redis, CORS, plans, AI prompts
│   │   ├── controllers/     # Auth, AI, payment, webhook, and user handlers
│   │   ├── middlewares/     # JWT, origin, validation, rate-limit, errors
│   │   ├── models/          # Mongoose user, payment, and webhook schemas
│   │   ├── queues/          # BullMQ email queue
│   │   ├── routes/          # Express route groups
│   │   ├── services/        # OTP and email services
│   │   ├── utils/           # Tokens, cookies, OTP, API errors, helpers
│   │   ├── validators/      # Zod request and AI response schemas
│   │   ├── workers/         # BullMQ email worker
│   │   ├── app.ts           # Express middleware and route composition
│   │   └── server.ts        # Startup and graceful shutdown
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── api/             # Axios client and API modules
│   │   ├── components/      # Layout, auth, resume, and UI components
│   │   ├── hooks/           # Auth, mutations, tool forms, cached results
│   │   ├── pages/           # Routed application screens
│   │   ├── utils/           # PDF, report, validation, and UI helpers
│   │   ├── App.tsx          # Route and protection definitions
│   │   └── main.tsx         # React, Query, and Google OAuth providers
│   ├── public/
│   ├── package.json
│   └── vite.config.ts
├── .env                     # Frontend environment template in the current repository
└── backend/.env             # Backend environment values
```

## API / Interface Overview

### Frontend Routes

| Route | Access | Responsibility |
|---|---|---|
| `/` | Public | Landing page and pricing |
| `/login` | Public | Email/password and Google login |
| `/register` | Public | Registration and OTP verification |
| `/account` | Protected | Profile and subscription/quota status |
| `/analyze` | Protected | ATS-style resume analysis |
| `/jobmatcher` | Protected | Resume/manual job matching |
| `/interviewprep` | Protected | Technical or HR interview question generation |
| `/resumebuilder` | Protected | Resume creation/improvement and PDF export |

### Backend Route Groups

| Prefix | Authentication | Responsibility |
|---|---|---|
| `POST /api/v1/users/register` | Origin/rate-limit validation | Create or update an unverified account and queue OTP |
| `POST /api/v1/users/verify-otp` | Origin/rate-limit validation | Verify OTP and establish session cookies |
| `POST /api/v1/users/resend-otp` | Origin/rate-limit validation | Resend an OTP when an account is unverified |
| `POST /api/v1/users/login` | Origin/rate-limit validation | Email/password login |
| `POST /api/v1/users/logout` | JWT | Log out and revoke the stored refresh token |
| `GET /api/v1/users/me` | JWT | Return the authenticated user |
| `POST /api/v1/auth/google` | Origin validation | Verify a Google ID credential and create/login a user |
| `POST /api/v1/auth/refresh-token` | Refresh cookie + origin | Rotate refresh and access tokens |
| `POST /api/v1/ai/analyze` | JWT | Analyze resume text and optional job description |
| `POST /api/v1/ai/job-matcher` | JWT | Match resume/manual candidate data to roles |
| `POST /api/v1/ai/interview` | JWT | Generate technical or HR interview questions |
| `POST /api/v1/ai/build-resume` | JWT | Build or improve structured resume data |
| `POST /api/v1/payment/checkout` | JWT | Create or return a Razorpay order |
| `POST /api/v1/webhooks` | Razorpay signature | Process payment captured/failed events |

## Environment Variables

Create separate backend and frontend environment files. The backend schema rejects startup when required values are absent or malformed.

### Backend: `backend/.env`

| Variable | Required | Description | Example |
|---|---:|---|---|
| `PORT` | No | Express listen port; defaults to `4000` | `4000` |
| `NODE_ENV` | No | Runtime mode: `development`, `production`, or `test`; defaults to `development` | `development` |
| `MONGO_URI` | Yes | MongoDB connection URI | `mongodb://127.0.0.1:27017/resume-app` |
| `GOOGLE_CLIENT_ID` | Yes | Google OAuth Web client ID used for ID-token verification | `123456789-example.apps.googleusercontent.com` |
| `ACCESS_TOKEN_SECRET` | Yes | JWT signing secret; | `replace-with-a-long-random-access-secret` |
| `REFRESH_TOKEN_SECRET` | Yes | Refresh JWT signing secret; | `replace-with-a-long-random-refresh-secret` |
| `CORS_ORIGIN` | Yes | Allowed browser origin with no path or trailing slash | `http://localhost:4173` |
| `GOOGLE_API_KEY` | Yes | Google Gemini API key | `replace-with-google-api-key` |
| `GROQ_API_KEY` | Yes | Groq API key used for fallback completions | `replace-with-groq-api-key` |
| `RAZORPAY_KEY_ID` | Yes | Razorpay public key ID | `rzp_test_example` |
| `RAZORPAY_KEY_SECRET` | Yes | Razorpay API secret | `replace-with-razorpay-secret` |
| `RAZORPAY_WEBHOOK_SECRET` | Yes | Razorpay webhook signature secret | `replace-with-webhook-secret` |
| `GMAIL_USER` | Yes | Gmail sender address for OTP email | `sender@example.com` |
| `GMAIL_PASS` | Yes | Gmail app password or equivalent SMTP credential | `replace-with-gmail-app-password` |
| `REDIS_URL` | Yes | Redis connection URL beginning with `redis://` or `rediss://` | `redis://127.0.0.1:6379` |

### Frontend: `frontend/.env`

| Variable | Required | Description | Example |
|---|---:|---|---|
| `VITE_GOOGLE_CLIENT_ID` | Yes | Google OAuth Web client ID used by Google OAuth Provider | `123456789-example.apps.googleusercontent.com` |
| `VITE_API_URL` | No | Base URL for backend API v1 routes; defaults to `http://localhost:4000/api/v1` | `http://localhost:4000/api/v1` |

For Vercel, set `VITE_API_URL=/api/v1` so API calls use the same-origin rewrite in `frontend/vercel.json`. For the Vite preview server, set `CORS_ORIGIN=http://localhost:4173`. For the Vite development server, the backend also allows `http://localhost:5173`.

## Getting Started (Local Development)

### Prerequisites
- A current Node.js LTS release and npm; no exact runtime or package-manager version is pinned.
- A running MongoDB instance.
- A running Redis instance.
- Google OAuth Web client credentials.
- Google Gemini and Groq API keys.
- A Razorpay test account and webhook secret.
- A Gmail account with an app password for OTP email delivery.

### Installation

```sh
# From the repository root
npm install --prefix backend
npm install --prefix frontend
```

Create `backend/.env` and `frontend/.env` using the variable tables above. Replace all dummy credentials with values from your own accounts, and do not commit real secrets.

Start the required local services:

```text
# Example MongoDB URI: mongodb://127.0.0.1:27017/resume-app
# Example Redis URI: redis://127.0.0.1:6379
```

Run the API and frontend in separate terminals:

```sh
npm run dev --prefix backend
```

```sh
npm run dev --prefix frontend
```

The API listens on `http://localhost:4000` by default. Vite serves the frontend on `http://localhost:5173` in development mode.

### Available Scripts

#### Backend

| Command | Description |
|---|---|
| `npm run dev --prefix backend` | Start the Express server and BullMQ email worker with `tsx` watch mode |
| `npm run build --prefix backend` | Compile TypeScript to `backend/dist` |
| `npm start --prefix backend` | Run compiled `backend/dist/server.js`; build first |

#### Frontend

| Command | Description |
|---|---|
| `npm run dev --prefix frontend` | Start the Vite development server |
| `npm run build --prefix frontend` | Run the TypeScript project build and create a Vite production bundle |
| `npm run lint --prefix frontend` | Run ESLint across the frontend |
| `npm run preview --prefix frontend` | Serve the existing `frontend/dist` build locally |

The repository currently has no test script in either package manifest.
