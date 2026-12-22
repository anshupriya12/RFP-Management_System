# AI-Powered RFP Management System
<img width="938" height="412" alt="{176D1EEE-39AE-46F7-83A5-0B23F6592481}" src="https://github.com/user-attachments/assets/0746c468-5e52-4a0a-bc4f-a4833453b924" />

An end-to-end system to automate Request for Proposal (RFP) workflows using email-based vendor communication and AI-driven analysis.
Procurement teams can send RFPs via email, collect vendor responses automatically, and analyze them in a structured, intelligent manner.

## 1. Project Setup
### a. Prerequisites

Make sure the following are installed:
- Node.js: v20
- Package Manager: npm (backend) and pnpm (frontend)
- Docker Desktop: runs PostgreSQL and Redis for local development (see `docker-compose.yml`)

Email Account:
- SMTP access (for sending RFP emails)
- IMAP access (for receiving vendor replies)

AI API Key: Google Gemini API key

### b. Install Steps (Frontend & Backend) 
Start PostgreSQL and Redis from the repository root:
`docker compose up -d`
Wait until `docker compose ps` shows both services as healthy.

Backend Setup
`cd Brfp`
`npm install`

Frontend Setup
`cd frfp`
`pnpm install`

### c. Environment Configuration (Email, DB, AI)

Copy `Brfp/.env.example` to `Brfp/.env` and `frfp/.env.example` to `frfp/.env` (never commit `.env` files).
The database values in `Brfp/.env.example` already match `docker-compose.yml`; fill in the Gemini, SMTP and IMAP values:

- PORT=3000
- CORS_ORIGIN=http://localhost:5173 (comma-separated list of allowed frontend origins)

- DB_NAME=rfp
- DB_USER=rfp
- DB_PASSWORD=rfp_dev_password
- DB_HOST=localhost
- DB_PORT=5432

- GEMINI_API_KEY=your_gemini_api_key

- SMTP_HOST=smtp.gmail.com
- SMTP_PORT=465
- SMTP_USER=your_email@gmail.com
- SMTP_PASS=your_email_app_password

- IMAP_HOST=imap.gmail.com
- IMAP_PORT=993
- IMAP_USER=your_email@gmail.com
- IMAP_PASS=your_email_app_password

- REDIS_URL=redis://127.0.0.1:6379

Optional: `GEMINI_MODEL`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_RATE_LIMIT_PER_MINUTE` (see `Brfp/.env.example` and `docs/AI_PIPELINE.md`), `SMTP_SECURE` (defaults to true on port 465), `MAIL_REPLY_PLUS_ADDRESSING` (default true), `MAIL_SEND_PER_MINUTE` (default 20), `MAIL_MAX_ATTACHMENT_MB` and `MAIL_MAX_ATTACHMENTS` (default 20 each) and `STORAGE_DIR` (where received emails and attachments are kept; default `Brfp/storage`, which git ignores). TLS certificates are always verified; if your network inspects TLS, set `NODE_EXTRA_CA_CERTS` in the shell instead of disabling checks.


### d. Create the database tables

The schema is managed by migrations in `Brfp/migrations/`. Run them once after setup, and again whenever you pull new ones (the backend processes refuse to start while any are pending):

`cd Brfp`
`npm run db:migrate`

`npm run db:status` lists applied and pending migrations; `npm run db:migrate:undo` reverts the latest one. A database created by an older version of the app (which built tables at startup) is adopted without changes.

### e. Create the first user (login)

Every page and API route needs a login. Create the first admin once (the password is asked at a hidden prompt; it must be at least 12 characters):

`cd Brfp`
`npm run user:create -- --email you@company.example --name "Your Name" --role admin`

Roles:

| Role | May use |
|---|---|
| `admin` | everything, including user management (`/api/v1/users`) |
| `buyer` | vendors, RFP templates, creating and sending RFPs, analysis |
| `evaluator` | analysis pages only (read) |

Admins create further users with the same command or the API (`POST /api/v1/users`); there is no user-management page yet. Deactivating a user (`PATCH /api/v1/users/:id` with `{"active": false}`) logs them out everywhere at once.

Set `SESSION_SECRET` in `Brfp/.env` (see `.env.example`). It is required in production (and so in Docker); without it in development, a random one is used and everyone is logged out when the API restarts. With Docker: `docker compose --profile app run --rm api node scripts/createUser.js --email ... --name ... --role admin`.

### f. The three backend processes

The backend is one codebase with three processes. **All three must run** for the full workflow:

| Process | Command (in `Brfp/`) | What it does | Copies |
|---|---|---|---|
| API | `npm run dev` (or `npm start`) | HTTP API for the frontend | any number |
| Worker | `npm run dev:worker` (or `npm run start:worker`) | Drafts RFPs, sends RFP emails to vendors, scores vendor replies | any number |
| Mail ingestion | `npm run dev:mail` (or `npm run start:mail`) | Watches the mailbox, stores replies, queues them | **exactly one** |

The `dev:*` commands restart on code changes (nodemon); the `start*` commands don't. Each process shuts down cleanly on Ctrl+C or SIGTERM: it stops taking new work, finishes what is running (requests, the current job, emails being saved), then closes its connections. Without the worker, RFPs are not drafted, emails to vendors stay "Queued", and replies are stored but never scored; without mail ingestion, replies are never collected.

**How mail ingestion reads the mailbox.** It opens `INBOX` read-only and remembers the last message it processed (an IMAP UID, stored in the `mail_ingest_state` table), so it never changes read/unread flags and never misses mail: replies that arrive while it is stopped, or that someone has already opened, are picked up the next time it runs. On its first run it looks at mail from the day before the oldest RFP. Each email is stored at most once (by its Message-ID).

**How a reply becomes a proposal (P1.5).** Each email is matched to the invitation it answers: first by its reply headers (the Message-ID of the RFP email), then by the `+rfp-<token>` address it was sent to (so it also works when a mail client drops the headers, or the vendor writes a new email), and for RFPs sent before P1.4 by the old lists. The sender must be the invited vendor's address or a colleague at the same company domain (on public domains such as gmail.com only the exact address counts). A matched reply is filed under one **proposal** per RFP and vendor: its text and every attachment become **documents**, and the original `.eml` is kept. Attachments are checked by their content, not their name: PDF, DOCX, XLSX, CSV, PNG and JPEG up to 20 MB are stored; others (programs, old `.doc`/`.xls`, files with macros, archives, a file whose name lies about its type, too large, empty, more than 20 per email) are listed as rejected with the reason, and their bytes are not kept. A reply from anyone else is kept as `sender_mismatch` and not scored; an email that is clearly about an RFP (sent to a `+rfp-` address, or with a reference like `RFP-2026-0012` in the subject) but matches no invitation is kept as `unmatched`. All other mail in the mailbox is ignored and not stored. Files are stored under their SHA-256 in `STORAGE_DIR`.

**How the text of a document is read (P1.6).** Every stored document (the email text and each accepted file) is queued for text extraction, which the worker process runs: PDF page by page (pdf.js), Word split at its headings (mammoth, tables kept as rows), Excel and CSV in blocks of 200 rows with their cell range (read-excel-file, csv-parse). Each piece is stored with a locator such as `page 4` or `Prices!A1:C200`, so later steps can cite where a value came from. A page with almost no text is flagged as probably scanned (`low_text`); OCR for those comes later (P2.4). Files come from outside, so each one is parsed in a separate process with a memory limit and a 60-second timeout, and Office files that would unpack to more than 200 MB are refused before parsing. The proposals panel shows, for each file, whether its text was read.

**How a proposal's facts are extracted (P1.7).** Once every document of a proposal has been read, the worker sends all its pages to Gemini in one call and asks for the commercial facts (currency, total price, tax, line items, delivery, warranty, support, payment terms, validity) and the vendor's value for each RFP requirement. Every value must come with its evidence: the page label and the vendor's exact words. Code then checks each one against the stored text: `verified` (the quote is on that page and the numbers match it), `quote_not_found` (the quote is not there: possibly invented), `inconsistent` (a number not in its quote, or quantity × price or the line totals not adding up) or `missing` (not stated, never assumed). The AI never scores or judges; it only reads. A proposal whose text has not changed is never sent again. The proposals panel shows how many values were verified, need checking or were not stated.

**How a person reviews the values (P1.8).** "Review values" on a proposal opens a page with every extracted value next to the vendor's words; "Open page" shows the stored page text with those words highlighted (the original file stays downloadable). A buyer or evaluator confirms a value or corrects it (typed per field: a whole number of days, a 3-letter currency, a line item…), with an optional note. A correction keeps what the AI read, and every change is written to the audit log. Once no value is left that code could not confirm (quote not found, numbers that do not match), they mark the review complete and the proposal becomes `verified`. A later change reopens it. When a new document leads to a new extraction, a review is kept only where the AI found exactly the same value with the same quote; anything that changed is reviewed again.

**How proposals are compared (P1.9).** "Evaluate proposals" on a sent RFP opens the evaluation. Code, not the AI, scores the reviewed proposals: a mandatory requirement not met or not stated disqualifies; the others get 0–100 for technical compliance, price, delivery, warranty and payment terms by fixed formulas, a weighted total and a rank. Every score opens to show its calculation ("60,000 ÷ 62,500 × 100 = 96.0") and anything flagged for a person (a missing value, another currency, a requirement code could not compare). The top proposal is *recommended*; a tie or a lead under 2 points is marked as close. Each run is stored with a snapshot of what it used, and the page says when something has changed since. Formulas and a worked example: [docs/EVALUATION.md](docs/EVALUATION.md).

**How an RFP is decided (P1.10).** On the evaluation page a buyer awards the recommended proposal, awards another ranked one (an *override*, with a reason of at least 20 characters), rejects all proposals, or closes the RFP to ask for new ones (*rebid*; both need a reason). Awards need an up-to-date evaluation, and a reason too when the top proposals tie or a mandatory requirement has to be checked by hand. A decision is final: the RFP becomes `awarded` or `cancelled`, and its reviewed values, extractions and evaluations are locked. Vendors are not told automatically. "Show history" on the RFP page lists who did what, when and why.

### g. How to Run Everything Locally
1. Start PostgreSQL and Redis: `docker compose up -d` (repository root)
2. Apply database migrations: `cd Brfp` then `npm run db:migrate`
3. In three terminals, in `Brfp/`: `npm run dev`, `npm run dev:worker`, `npm run dev:mail`
4. Start the frontend: `cd frfp` then `pnpm dev`, and log in with the user from step e.

Frontend: http://localhost:5173
Backend: http://localhost:3000

**Or run the backend in Docker** (instead of step 2 and 3; needs `Brfp/.env`):
`docker compose --profile app up -d --build` builds one image and starts `migrate` (runs once), `api`, `worker` and `mail-ingest`; received emails and attachments are kept in the `storage-data` volume, shared by the three. Stop with `docker compose --profile app down`. Don't run the npm processes at the same time.

### h. Run the tests
Backend unit tests (no Docker needed)
`cd Brfp`
`npm test`

Backend integration tests (needs `docker compose up -d`; uses a separate `rfp_test` database)
`cd Brfp`
`npm run test:integration`

Frontend lint, type-check and tests
`cd frfp`
`pnpm lint`
`pnpm typecheck`
`pnpm test`

See `docs/TESTING_STRATEGY.md` for how the tests are organised.

## 2. Tech Stack
Frontend: React, TypeScript, Vite, Tailwind CSS, Axios
Backend: Node.js, Express.js, Sequelize ORM, PostgreSQL, Redis, Nodemailer, ImapFlow + Mailparser

## 3. API Documentation

All routes are under `/api/v1`. Every response carries an `X-Request-Id` header.

**Authentication.** `POST /auth/login` with `{ email, password }` sets an httpOnly session cookie (`rfp.sid`); `POST /auth/logout` ends the session; `GET /auth/me` returns the current user. Every other route except `/health` needs that cookie (401 `UNAUTHENTICATED` without it, 403 `FORBIDDEN` for the wrong role). Every POST/PUT/PATCH must also send `X-Requested-With: XMLHttpRequest` (403 `CSRF_CHECK_FAILED` otherwise). Login answers 401 `INVALID_CREDENTIALS` for any wrong email/password, and 429 `TOO_MANY_ATTEMPTS` after 10 failures for one email in 15 minutes.

Successful responses look like `{ "success": true, "message": "...", "data": ... }`.

Errors always look like this (internal details are only in the server log, findable by `requestId`):

`{ "success": false, "message": "vendor_ids must be positive integers", "code": "VALIDATION_ERROR", "requestId": "...", "errors": [{ "field": "vendor_ids.0", "message": "..." }] }`

Codes: `VALIDATION_ERROR` (400), `INVALID_JSON` (400), `UNKNOWN_VENDORS` (400), `CANNOT_CHANGE_SELF` (400), `UNAUTHENTICATED` / `INVALID_CREDENTIALS` (401), `FORBIDDEN` / `CSRF_CHECK_FAILED` (403), `NOT_FOUND` (404), `CONFLICT` / `NOT_READY` / `INVALID_STATUS` / `DRAFT_IN_PROGRESS` / `RFP_LOCKED` / `RFP_NOT_APPROVED` / `SENDING_IN_PROGRESS` (409), `SESSION_EXPIRED` (410), `PAYLOAD_TOO_LARGE` (413), `TOO_MANY_ATTEMPTS` (429), `INTERNAL_ERROR` (500), `QUEUE_UNAVAILABLE` (503).

The endpoint list below predates the current code in places; it is rewritten in `docs/API_DOCUMENTATION.md`.

RFP APIs (P1.3). Buyers write; evaluators may read (admins always may).

| Route | What it does |
|---|---|
| POST `/rfps` `{ request }` | Creates a draft RFP and queues the AI draft. **202** `data: { id, reference, ai_draft_status: 'pending' }`. 503 `QUEUE_UNAVAILABLE` if Redis is down (the RFP then shows `failed`). |
| GET `/rfps` | List: `id, reference, title, status, ai_draft_status, submission_deadline, createdAt`. |
| GET `/rfps/:id` | The whole RFP: details, `sections` `[{ key, title, content, source }]`, `requirements`, `criteria`, `open_questions` `[{ id, field, question, source, answer, dismissed }]`, and `approval_problems` (why it cannot be approved yet). Poll it while `ai_draft_status` is `pending`/`processing`. |
| PATCH `/rfps/:id` | Any of `title`, `currency` (3 letters), `budget_amount`, `submission_deadline` (YYYY-MM-DD), `sections`. A changed section becomes `source: 'user'`. |
| PUT `/rfps/:id/requirements` `{ requirements }` | Replaces the list. Changed or new rows become `source: 'user'`. |
| PUT `/rfps/:id/criteria` `{ criteria: [{ key, weight }] }` | Keys: `technical`, `price`, `delivery`, `warranty`, `payment_terms` (defaults 35/30/15/10/10). |
| POST `/rfps/:id/answers` `{ answers: [{ id, answer } or { id, dismissed: true }], redraft = true }` | Saves answers; with `redraft` the AI drafts again (**202**), keeping everything the buyer wrote. |
| POST `/rfps/:id/redraft` | Drafts again (for example after `failed`). **202**. |
| POST `/rfps/:id/approve` | `draft → approved`, recorded in `audit_logs`. 409 `NOT_READY` with the reasons in `errors`. |
| POST `/rfps/:id/invitations` `{ vendor_ids }` | Sends the **approved** RFP to registered vendors (P1.4; 409 `RFP_NOT_APPROVED` otherwise). Queues one email per vendor and answers **202** `data: { queued, skipped }` at once; the worker sends them. Vendors whose earlier email failed are tried again; vendors who already have it (queued, sending, sent, replied) are `skipped` (200 if nothing was queued). `vendor_ids`: 1–50 positive integers; unknown ids → 400 `UNKNOWN_VENDORS`, nothing queued. 503 `QUEUE_UNAVAILABLE` if Redis is down. Recorded in `audit_logs`. |
| GET `/rfps/:id/invitations` | Each vendor's status: `[{ id, vendor: { id, name, email }, status, error_code, sent_at }]`. Poll it while any is `queued` or `sending`. Buyers and evaluators. |
| GET `/rfps/:id/proposals` | Proposals received by email (P1.5): `[{ id, status, vendor: { id, name, email }, last_received_at, documents: [{ id, source, filename, mime_type, size_bytes, status, reject_reason, received_at, downloadable, text_status, text_error, page_count }], extraction: { total, verified, quote_not_found, inconsistent, missing, … } | null }]`. `source` is `email_body` or `attachment`; rejected attachments carry `reject_reason` (`type_not_allowed`, `type_mismatch`, `macros_not_allowed`, `too_large`, `empty`, `too_many_files`). Never includes email text or storage details. Buyers and evaluators. |
| GET `/proposals/:id/extraction` | The current extraction of a proposal (P1.7): `{ proposal: { id, rfp_id, status }, current: { id, status, prompt_version, model, page_count, created_at, summary, fields: [{ id, field_key, item_index, requirement, value, unit, verification, verification_note, ai: { value, unit, verification } \| null, review: { by, at, note } \| null, updated_at, evidence: { document_id, filename, source, locator, quote } \| null }] } \| null, runs: [...] }`. Buyers and evaluators. |
| GET `/rfps/:id/evaluations` | The latest evaluation (P1.9): `{ rfp, reviewed_proposals, stale, current: { id, created_at, created_by, engine_version, context, criteria, recommendation: { proposal_id, total, gap, close, tie } \| null, results: [{ proposal_id, vendor, status: ranked \| disqualified \| excluded, rank, total, reasons, requirements, inputs, scores: [{ criterion_key, weight, score, weighted, explanation, flags }] }] } \| null, runs: [...] }`. Buyers and evaluators. |
| POST `/rfps/:id/evaluations` | Runs the evaluation now and stores it (201, same shape). 409 `RFP_NOT_SENT`, `NOTHING_TO_EVALUATE` (no reviewed proposal) or `CRITERIA_INVALID` (weights ≠ 100). Buyers and evaluators. |
| GET `/rfps/:id/decision` | The decision, or what can be decided now (P1.10): `{ rfp, decision: { outcome, evaluation_id, selected, recommended, is_override, reason, decided_by, decided_at } \| null, can_decide, evaluation_id, options: [{ proposal_id, vendor, rank, total, is_override, reason_required, reason_required_because }] }`. `evaluation_id` is null when there is no up-to-date evaluation. Buyers and evaluators. |
| POST `/rfps/:id/decision` | `{ outcome: 'award', evaluation_id, proposal_id, reason? }` or `{ outcome: 'reject_all' \| 'rebid', reason }` (201, same shape as GET). Final. 400 `REASON_REQUIRED`; 409 `ALREADY_DECIDED`, `RFP_NOT_SENT`, `SENDING_IN_PROGRESS`, `EVALUATION_CHANGED`, `EVALUATION_STALE` or `NOT_AWARDABLE`. **Buyers only.** |
| GET `/rfps/:id/audit` | The RFP's history, oldest first (P1.10): `[{ id, at, actor, action, entity, proposal_id, vendor, field_key, before, after, reason }]`. Buyers and evaluators. |
| PATCH `/extracted-fields/:id` | Review one value (P1.8): `{ action: 'confirm', updated_at, note? }` → `human_verified`, or `{ action: 'edit', value, unit?, updated_at, note? }` → `human_edited` (`value: null` = not stated; checked against the field's type, 400 otherwise). 409 `FIELD_CHANGED` if someone changed it since `updated_at`, `OLD_EXTRACTION` for a field of an older run, `REVIEW_NOT_OPEN` while the proposal is being extracted, `ALREADY_EDITED` to confirm a corrected value. Returns `{ field_id, proposal_status }`. Buyers and evaluators. |
| POST `/proposals/:id/review-complete` | Proposal `needs_review → verified` (P1.8). 409 `REVIEW_INCOMPLETE` while a value is `quote_not_found`, `inconsistent` or `conflicting`. Buyers and evaluators. |
| POST `/proposals/:id/extract` | Extracts the proposal again (202, status `processing`). No AI call if nothing changed. 409 `DOCUMENTS_PENDING` while its documents are being read. Buyers. |
| GET `/documents/:id/pages` | The text read from a document (P1.6): `{ document: { id, filename, source, text_status, text_error, page_count }, pages: [{ position, locator, content, char_count, low_text }] }`. `pages` is empty until the text is read. 404 for rejected attachments. Buyers and evaluators. |
| GET `/documents/:id/download` | The stored file, always as a download (`Content-Disposition: attachment`, `nosniff`, not cached). 404 for rejected attachments and email text, which have no file. Buyers and evaluators. |

Edits: 409 `DRAFT_IN_PROGRESS` while the AI drafts, 409 `SENDING_IN_PROGRESS` while emails are queued or being sent, 409 `RFP_LOCKED` once sent. Editing an approved RFP returns it to `draft` (audited).

**The invitation email** is built from the database: subject `RFP-2026-0012: <title>`; HTML and plain-text versions with the reference, title, deadline, sections and requirements (never the budget); its own Message-ID; and, unless `MAIL_REPLY_PLUS_ADDRESSING=false`, a `Reply-To` of `<SMTP_USER local part>+rfp-<token>@<domain>`, which identifies the invitation if a mail client drops the reply headers. `error_code` on a failed invitation: `SMTP_REJECTED` (the server refused it: check the address), `SMTP_AUTH_FAILED`, `SMTP_ERROR` (unreachable after 3 attempts), `SEND_UNCERTAIN` (interrupted after handing it to the server: it may have arrived), `RFP_NOT_APPROVED`, `VENDOR_INACTIVE` (deactivated before it was sent), `QUEUE_UNAVAILABLE`, `SEND_FAILED`.

(iii) Sending RFPs: see POST/GET `/rfps/:id/invitations` above (P1.4). `POST /send-email` was removed.

(iv) Vendor APIs (P1.11, buyers). A vendor is `{ id, vendor_name, vendor_email, description, is_active, createdAt, updatedAt }`.
1. GET `/api/v1/vendors` → all vendors by name, inactive ones included.
2. POST `/api/v1/vendors` with `{ vendor_name, vendor_email, description }` → 201. An email already in use, also with other capitals: 409 `EMAIL_TAKEN` (with `errors[]` for `vendor_email`).
3. PATCH `/api/v1/vendors/:id` with `{ updated_at, ... }` and any of the three fields or `is_active`. `updated_at` is the `updatedAt` you loaded: 409 `VENDOR_CHANGED` if someone changed the vendor since.

Vendors are deactivated, never deleted: an inactive vendor cannot be sent RFPs (409 `VENDOR_INACTIVE`), but its replies to RFPs it already has are still accepted. After an email address changes, replies from the address an RFP was sent to are accepted too.

(v) Analysis APIs
Get All Procurements
GET `/analysis/get-procurements`

Get Vendor Replies for a Procurement
GET `/analysis/get-procurements/:procurementRequestId` 

## 4. Decisions & Assumptions
(i) Email-first interaction instead of vendor accounts
(ii) AI used as an assistant, not a decision maker
(iii) Template-based RFP structure
(iv) No authentication layer

 ## 5 AI Tools Usage
 (i) ChatGPT & GitHub Copilot
 (ii) Generating boilerplate Express and React code
 (iii) Improving prompt logic for AI response analysis
 (iv) Designing database models and API structure

 
