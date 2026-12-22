# Changelog

Changes to the RFP Management System, newest first. Roadmap task IDs refer to `ENHANCEMENT_PLAN.md`.

## Unreleased

### Documentation
- The README now explains the problem, the solution, the tech stack and the setup. The API reference moved to `docs/API.md` (with the user and what-if routes added and the analysis routes corrected), and the step-by-step workflow to `docs/HOW_IT_WORKS.md`.

### P2.6 — Evaluation report and "what if" weights
- **Printable evaluation report** ("Printable report" on the evaluation page): the ranking, every score with its calculation, requirement results, disqualified and not-evaluated proposals with reasons, and the decision with its reason. "Print / save as PDF" uses the browser; nothing new on the server. It warns when the evaluation is out of date.
- **"What if the weights were different?"** on the evaluation page: type other weights (they must add up to 100) and see each proposal's rank and points with the RFP's weights and with yours, and whether the recommendation would change. Calculated by the same engine from the same reviewed values; nothing is saved, and the recommendation and the decision do not change.
- **API:** `POST /rfps/:id/evaluations/what-if` (buyers and evaluators). No database change.
- The navigation bar is no longer printed (also on the printable RFP).

### Fix — two mistakes found by the first real accuracy run
- **Units with extra words:** the evaluation engine reads a known unit followed by other words as that unit, so a vendor's "36 months on-site" now meets "on-site warranty ≥ 3 years" instead of being impossible to compare. Engine `v2`: earlier evaluations show as out of date and can be run again.
- **Extraction prompt v2** (`extract_proposal@v2`): asks for the bare unit of each requirement ("months", not "months on-site"), and keeps a warranty out of support terms unless support or maintenance (helpdesk, hours, response times, SLA) is stated. v1 is kept, and proposals already extracted with it keep their values.

### Fix — Gemini refused every extraction request
- With the real API, every proposal extraction failed with 400 ("the specified schema produces a constraint that has too many states"): the JSON schema sent to Gemini carried a size or range limit on almost every field. The tests use a fake Gemini, so this was found by the first real run of the accuracy evaluation.
- The schema sent to Gemini now leaves out size and range limits (`src/ai/client.js`); the answer is still checked against the full Zod schema, with one repair attempt. This covers every prompt (drafting, reply scoring, extraction).
- `npm run eval:extraction -- --per-minute <n>` spaces out the AI calls for a key with a requests-per-minute limit (Gemini's free tier allows 5).

### P1.12 — Extraction accuracy evaluation
- **`npm run eval:extraction`** measures how often the AI's extracted values are right, on 14 invented proposals for 2 RFPs (PDF, DOCX, XLSX, CSV, email) with hand-written answers: correct, invented, missed, evidence verified, and wrong but shown as verified. Results are saved per prompt version and model. Not run with the real API yet, and the answers are waiting for a person's check (`Brfp/eval/extraction/CHECKLIST.md`).
- It runs the app's own code: the step that builds the model's input is now shared (`services/extraction/modelInput.js`; the worker's input and its hash are unchanged). The AI gateway also returns the tokens used.
- CI tests the dataset and the scoring; it never calls Gemini.

### P1.11 — Vendor management
- **Vendors page:** a list with search, and one form to add or edit a vendor, with problems shown at their field. It replaces the three-step chat, which could only add. Changing an email address shows a warning to check it with the vendor.
- **Deactivate instead of delete:** an inactive vendor is not offered for new RFPs, and an invitation still queued for it is not sent (`VENDOR_INACTIVE`). Its history and its replies stay.
- **Address changes keep replies working:** each invitation stores the address it was sent to (`sent_to_email`); replies are accepted from that address and the current one.
- **Safe:** one vendor per email, ignoring capitals; an edit based on an outdated version gets 409 instead of overwriting; every addition and change is audited (`vendor.create`, `vendor.update`).
- **API:** `GET` / `POST /vendors`, `PATCH /vendors/:id` (buyers). Removed: `get-all-vendors`, `start-chat-session`, `create-vendor`, `enter-vendor`.
- **Database:** migration `0014`; drops `conversations`, and is refused while a chat holds an unregistered vendor. The `uuid` dependency is gone.

### P1.10 — Decision workflow and history
- **Decide on the evaluation page:** award the recommended proposal, award another ranked one (override), reject all, or rebid. A reason of at least 20 characters is required for an override, a rejection, a rebid, a tie, and a proposal with a mandatory requirement to check by hand. Buyers and admins decide; evaluators read.
- **Safe by construction:** awards need the latest, up-to-date evaluation; one decision per RFP (unique index), final, saved with the RFP's status and an audit entry or not at all. Afterwards reviews, extractions and evaluations of the RFP are refused (409 `RFP_DECIDED`).
- **History** ("Show history" on the RFP page): every audit entry of the RFP, with who, when and why. Creating an RFP is now audited too (`rfp.create`); older RFPs start at their first recorded action. Edits to a draft are still not audited.
- **Database:** migration `0013` (`decisions`). **API:** `GET` / `POST /rfps/:id/decision`, `GET /rfps/:id/audit`.

### P1.9 — Deterministic evaluation engine
- **Pure engine** (`src/evaluation/`): requirements compared by code (numbers with unit conversion, text, yes/no); a mandatory requirement not met or not stated disqualifies; 0–100 scores for technical compliance, price (including tax, never across currencies), delivery, warranty and payment terms; weighted total, rank, and a recommendation marked close under 2 points or on a tie. Every score carries its calculation and flags. The roadmap's worked example (93.8 / disqualified / 92.5) is a test.
- **Only reviewed proposals are scored**; the others are listed as not evaluated, with the reason.
- **Stored with a snapshot** (migration `0012`: `evaluations`, `evaluation_results`, `evaluation_scores`): weights, requirements, values used. Earlier runs are kept and unchanged; the latest says when it is out of date. Each run is audited.
- **API:** `GET` / `POST /rfps/:id/evaluations` (buyers, evaluators).
- **Evaluation page** (`/rfps/:id/evaluation`, "Evaluate proposals" in the RFP editor): recommendation, comparison table with explanations, disqualified and not-evaluated proposals with reasons, requirement results, earlier runs.
- The Analysis page (the old AI 1–10 reply scores) is unchanged.

### P1.8 — Human review of extracted values
- **Review page** (`/proposals/:id/review`, linked from the proposals panel as "Review values"): every value grouped as commercial terms, line items and requirements, with its status, the vendor's words and "Open page", which shows the stored page text with the quote highlighted. A filter shows only the values that need checking.
- **Confirm or correct** (`PATCH /extracted-fields/:id`, buyers and evaluators): `human_verified` or `human_edited`, with an optional note. Corrections are checked against each field's type (`services/extraction/reviewRules.js`). The AI's value is kept (migration `0011`: `ai_value`, `ai_unit`, `ai_verification`, `reviewed_by_user_id`, `reviewed_at`, `review_note`). A corrected currency becomes the unit of the money values.
- **Safe with several reviewers:** a change made since the page was loaded gives 409 instead of being overwritten; fields of an older run and proposals being extracted cannot be changed.
- **Review complete** (`POST /proposals/:id/review-complete`): allowed once no value is `quote_not_found`, `inconsistent` or `conflicting`; the proposal becomes `verified` and records who and when. A later change reopens it.
- **Audited:** every confirmation, correction, completion and reopening is in `audit_logs`, in the same transaction as the change.
- **New runs keep reviews** of values the AI found again unchanged (same value and quote); anything else is reviewed again.

### P1.7 — Structured proposal extraction with verified evidence
- **Each proposal is extracted once all its documents are read** (queue `proposal-extract`, `workers/proposalExtract.js`): one Gemini call with all its pages (prompt `extract_proposal@v1`), returning commercial terms, up to 50 line items and the vendor's value for each RFP requirement. Every value carries evidence: a page label and the vendor's exact words. The model never sees database ids, and never scores.
- **Verification by code** (`services/extraction/verify.js`): `verified`, `quote_not_found`, `inconsistent` (a number not in its quote, quantity × unit price ≠ line total, line totals ≠ total before or after tax) or `missing`.
- **Runs are kept** (migration `0010`: `proposal_extractions`, `extracted_fields`); the latest succeeded run is current. **No repeat calls:** a run with the same input hash (prompt version, model, requirements, page texts) is never repeated.
- **Proposal status:** `received → processing → needs_review | failed`. A proposal over 400,000 characters fails as `input_too_large` instead of being cut.
- **API:** `GET /proposals/:id/extraction` (buyers, evaluators), `POST /proposals/:id/extract` (buyers); `GET /rfps/:id/proposals` adds each proposal's field counts.
- **Frontend:** the proposals panel shows "Extracting prices and terms…", then "Extracted N values: X verified, Y to check, Z not stated".
- **Fix (P1.6):** documents are now parsed in a child process instead of a worker thread. Under Jest, the thread crashed the whole test process with a segmentation fault in about one run in four (Node 20); a child process cannot take its parent down, also in production.

### P1.6 — Text extraction from vendor documents
- **Every stored document is read into pages of text** (migration `0009`: `document_pages`, and `documents.text_status`, `text_error`, `page_count`), by a new job on the `document-process` queue (`workers/documentProcess.js`), queued by mail ingestion after an email is saved. Documents stored before P1.6, or saved while Redis was down, are queued when the worker starts.
- **Extractors** (`services/documents/`): PDF per page with pdf.js (`pdfjs-dist` 5.5.207, pinned: 5.6–6.2 have a scripting advisory, and 6.x needs Node 22; JavaScript evaluation is off), DOCX per section with mammoth, XLSX with read-excel-file and CSV with csv-parse in blocks of 200 rows. Each page has a locator (`page 4`, `section 2: Pricing`, `Prices!A1:C200`, `rows 1-200`, `email body`).
- **Scanned pages** (fewer than 30 visible characters) are flagged `low_text`, and the document too; images are one empty `low_text` page. OCR comes with P2.4.
- **Untrusted files are parsed in a separate thread** (`runExtraction.js`): 512 MB heap limit, 60 s timeout, a crash ends only the thread. DOCX/XLSX that would unpack to more than 200 MB are refused before parsing. Failures are recorded with a reason (`encrypted`, `unreadable`, `timeout`…); a temporary error (database, disk) is retried, then the document is marked `processing_failed`.
- **Idempotent:** a document already read is skipped; pages are replaced in one transaction with the document row locked. The stored file's SHA-256 is checked before it is read.
- **API:** `GET /documents/:id/pages` (buyers and evaluators); `GET /rfps/:id/proposals` adds `text_status`, `text_error` and `page_count` to each document.
- **Frontend:** the proposals panel shows per file "Reading text…", "Text read (N pages)", "Looks scanned", or why the text could not be read, and checks again every 5 s while a file is being read.

### P1.5 — Inbound pipeline: proposals and attachments
- **Replies are matched to the exact invitation** (`services/ingest/matchInvitation.js`): by their reply headers (the invitation's Message-ID), then by the `+rfp-<token>` address they were sent to (works without reply headers and after a re-send), and through the old lists only for RFPs sent before P1.4. The send worker no longer writes `sent_vendors` / `email_message_id`.
- **Sender check:** the invited address or a colleague at the same company domain is accepted; on public mail domains (gmail.com…) only the exact address. Anyone else is kept as `sender_mismatch`, without a proposal, and not scored.
- **Proposals and documents** (migration `0008`): one proposal per RFP and vendor, and one document per email body and attachment. Existing replies were backfilled.
- **Attachments are checked by their content**, not their name (`services/ingest/fileType.js`, our own sniffer: magic bytes, and the ZIP index for DOCX/XLSX without decompressing). PDF, DOCX, XLSX, CSV, PNG and JPEG up to `MAIL_MAX_ATTACHMENT_MB` (20) are stored, at most `MAIL_MAX_ATTACHMENTS` (20) per email. Programs, old `.doc`/`.xls`, files with macros, archives, misnamed, empty or oversized files are recorded as rejected with the reason; their bytes are not kept. Inline signature images are skipped.
- **The original email is kept** (`.eml`), and files are stored under their SHA-256 in `STORAGE_DIR` (`services/storage.js`; temporary file then rename; a Docker volume `storage-data`). Vendor file names are never used as paths.
- **Unrelated mail is not stored.** An email that is clearly about an RFP (sent to a `+rfp-` address, or with an RFP reference in the subject) but matches no invitation is kept as `unmatched`.
- **IMAP library:** `imap` (unmaintained) replaced by `imapflow`; the mailbox is still opened read-only with a UID cursor. A late event from an old connection no longer triggers a reconnect.
- **API:** `GET /rfps/:id/proposals` and `GET /documents/:id/download` (always a download, `nosniff`, not cached), for buyers and evaluators.
- **Frontend:** a "Proposals received" panel on sent RFPs: each vendor's documents, download links, and why a file was not kept.

### P1.4 — Invitations through a queue
- **Sending no longer happens inside the HTTP request.** `POST /api/v1/rfps/:id/invitations` records one invitation per vendor and answers 202 at once; the worker sends one email per job (queue `rfp-invitations`, `workers/sendInvitation.js`), at most `MAIL_SEND_PER_MINUTE` (default 20) a minute.
- **Each vendor succeeds or fails on its own.** Temporary SMTP errors (connection, timeouts, 4xx) are retried 3 times with backoff; permanent ones (5xx, bad login) fail at once. Every invitation ends `sent` or `failed` with a code the editor explains.
- **No double sends.** The invitation is marked `sending` (migration `0007`) before the email goes to the SMTP server; a job that finds it still `sending` (the worker stopped mid-send) marks it `SEND_UNCERTAIN` instead of sending again, and the buyer decides.
- **The email:** subject `RFP-2026-0012: <title>`; a plain-text version next to the HTML; a Message-ID chosen and saved before sending; a `Reply-To` plus-address with a per-invitation token (`MAIL_REPLY_PLUS_ADDRESSING`, default on), for reply matching in P1.5.
- **Retry failed:** sending again re-queues failed vendors only; vendors who already have the RFP are skipped.
- **Safety:** the RFP cannot be edited while emails are queued or sending (409 `SENDING_IN_PROGRESS`); a job for an RFP that is no longer approved sends nothing. Queuing is recorded in `audit_logs` (`rfp.invitations_queued`). The `sent_vendors` / `email_message_id` lists are appended atomically, so concurrent sends cannot lose an entry.
- **The API no longer needs SMTP:** the mail transport is created on first use, in the worker.
- **Frontend:** the "Send to vendors" panel shows each vendor's status (queued, sending, sent, failed with the reason), checks again every 2 s while sending, offers only vendors who do not have the RFP yet, and has "Retry failed". Evaluators see the statuses read-only.
- **Removed:** `POST /api/v1/send-email` (and `recordSendResults`).

### P1.3 — Intelligent RFP drafting
- **Structured drafts:** a new prompt (`draft_rfp@v2`) returns sections, measurable requirements (category, mandatory, metric, comparator, target, unit), currency, budget, deadline and clarification questions. **Unknown values are null with a question; nothing is invented.** Code adds a question for every needed value the AI left out (`services/rfpContent.js`).
- **Drafting runs in the background** (queue `rfp-drafts` in the worker process). `POST /api/v1/rfps` answers 202 at once; `ai_draft_status` shows pending, processing, ready or failed (migration `0006`).
- **New `/rfps` API:** read, edit details and sections, replace requirements, set criteria weights (defaults 35/30/15/10/10), answer or dismiss questions, draft again with the answers, approve. A second draft keeps everything the buyer wrote.
- **Approval:** `draft → approved` needs a finished draft, at least one requirement, targets for measurable requirements, weights that add up to 100, no open questions and a deadline. Approval and its withdrawal (any edit after approval) are written to `audit_logs`.
- **Sending:** only approved RFPs are sent (409 `RFP_NOT_APPROVED`). The email is built from the database: reference, title, deadline, sections and a requirements table. The budget is never sent. A sent RFP cannot be edited.
- **Frontend:** the RFPs page (new request and list) and a new editor (`/rfps/:id`) with drafting progress, questions, sections, requirements, weights with a running total, approval with the reasons it is blocked, and vendor sending once approved. Printable view at `/rfps/:id/print`. Evaluators see RFPs read-only.
- **Removed:** `POST /request-proposal`, `GET/POST /template-items` and the 13-checkbox template modal (replaced by structured requirements). The `ProcurementTemplates` table and its data are kept.
- RFPs created before P1.3 still open: their old sections show as text sections.

### P1.2 — LLM gateway
- **One gateway for every Gemini call** (`Brfp/src/ai/`, documented in `docs/AI_PIPELINE.md`). It replaces `geminiService.js` and `aiAnalyzer.js`, which each created their own client.
  - The model comes from `GEMINI_MODEL`.
  - Each call has a timeout (`AI_TIMEOUT_MS`).
  - Retries are limited to 429, 5xx and timeouts (`AI_MAX_RETRIES`), with exponential backoff and full jitter.
  - JSON output is constrained by a schema generated from Zod and validated with Zod, with one repair attempt.
- **Versioned prompts:** `draft_rfp@v1` and `score_reply@v1`, with the same instructions as before. Buyer and vendor text is now placed between delimiters that the text cannot close.
- **Every attempt is recorded in `ai_calls`:** prompt id and version, model, tokens, latency, status, and the RFP or reply it was for. Prompt and output text are never logged or stored.
- **Reply worker:**
  - Invalid AI output or a rejected request now fails the reply at once, instead of being asked again three times.
  - Temporary outages are still retried by BullMQ.
  - New rate limit: `AI_RATE_LIMIT_PER_MINUTE` jobs per minute.
- **Settings:** `GEMINI_SCORING_MODEL` is replaced by `GEMINI_MODEL`, which applies to all calls. Also new: `AI_TIMEOUT_MS`, `AI_MAX_RETRIES` and `AI_RATE_LIMIT_PER_MINUTE`.
- A source rule ensures `@google/genai` is used only in `src/ai/client.js`.

### P1.1 — Data model v2 (core tables)
- **Migration `0005-data-model-v2`** (documented in the new `docs/DATABASE.md`):
  - **RFPs** get `reference` (`RFP-2026-0012`, unique), `title`, `status` (`draft…awarded`), `created_by`/`approved_by`/`approved_at`, `open_questions`, `currency`, `budget_amount` and `submission_deadline`.
  - `ai_response` is renamed to `sections` (jsonb).
  - **New tables:** `rfp_requirements`, `evaluation_criteria` (weight 0–100 enforced by the database), `rfp_invitations` (one row per RFP and vendor), `ai_calls` and `audit_logs`.
  - `audit_logs` is append-only: a trigger rejects UPDATE and DELETE.
  - `email_replies.invitation_id` links a reply to its invitation.
- **Existing data is kept and filled in:**
  - each RFP gets a reference, a title from the first line of the request, and `sent` or `draft`;
  - one invitation per registered vendor in `sent_vendors` (matched ignoring case);
  - replies are linked, and those invitations become `responded`.

  Undo is refused while it would lose new information.
- **The new tables are kept up to date now:**
  - new RFPs record their creator and reference;
  - every send records a `sent` or `failed` invitation per vendor (with its Message-ID or an error code), and moves the RFP to `sent`;
  - stored replies are linked to their invitation.
- `request-proposal` also returns `reference`.
- Not yet: the proposal and document tables come with P1.5–P1.7, which write them. `sent_vendors` and `email_message_id` remain until P1.5 moves reply matching to invitations.

### P0.10 — Frontend correctness
- **No more stuck loaders:** every API call on Create Request, Analysis, Analysis detail and Vendors clears its loading state when it fails, and shows the server's message (or a plain fallback) instead of logging to the console.
- **No double submits:** buttons are disabled while their request runs. Generate is disabled for an empty request, and Send Email until a vendor is selected.
- **Create Request:**
  - an AI error keeps the request text so the buyer can try again;
  - nested AI values (lists, objects) are shown as lists and labelled items instead of crashing the page; values are always text, never HTML;
  - template load and save errors are shown, and the modal stays open on a failed save;
  - vendor list errors have a Retry button, and an empty list says how to add vendors.
- **Analysis:** the table has Date and Actions headers (7 headers for 7 cells), an error state with "Try again", and an empty state.
- **Vendors:**
  - removed the "Aerchain" greeting;
  - the chat closes only after the vendor is saved, then confirms it and refreshes the list; on failure it stays open with the error;
  - a duplicate email asks for the email again; an expired chat restarts with an explanation;
  - the list has loading, error and empty states.
- **API response shapes (breaking for any other client):**
  - success responses are always `{ success, message, data }`: `request-proposal` returns `data: { id, rfp }`, `send-email` returns `data: { sent_vendors, message_ids, failed }`, `enter-vendor` returns `success` and `message`, and `start-chat-session` moves its message to the top level;
  - a duplicate vendor email is `409 CONFLICT` (was `200 success:false` with the wrong step), an expired chat session `410 SESSION_EXPIRED` (was `200 success:false`);
  - when every email fails, `send-email` returns the standard 502 error with one `errors` entry per vendor.
- No pinned known bugs remain: the duplicate-email and Analysis-column tests now pass normally.

### P0.9 — Login and roles
- **No anonymous access.**
  - Every page and API route except `/health` and login needs a logged-in user.
  - Roles: `admin` (everything, user management), `buyer` (vendors, RFPs, sending, analysis), `evaluator` (analysis only).
  - Every route states its roles; a test checks every route for every role.
- **Sessions:**
  - An httpOnly, SameSite=Lax cookie; the session is stored in PostgreSQL (table `session`, migration `0004`).
  - Logout and deactivating a user end sessions on the server at once. A role change logs the user out.
  - 8-hour idle timeout, and a new session id at every login.
- **Passwords:** hashed with scrypt (built into Node; argon2 needs a C++ compiler on Windows). At least 12 characters.
- **Login security:**
  - wrong password, unknown email and deactivated account get the same answer after the same amount of work;
  - 10 failed attempts per email per 15 minutes, then 429.
- **CSRF protection:** every POST/PATCH must carry `X-Requested-With: XMLHttpRequest` (the frontend sends it).
- `npm run user:create` creates users; the password is typed at a hidden prompt, never passed as an argument or env variable.
- **Admin API:** `GET/POST /api/v1/users`, `PATCH /api/v1/users/:id`. An admin cannot deactivate themselves or drop their own admin role.
- Request logs include the user id.
- **Frontend:**
  - a login page and a route guard (back to the requested page after login);
  - the navbar shows only allowed pages, the user's name and a log-out button;
  - a 401 from any call (expired session) returns to the login page.
- **New setting:** `SESSION_SECRET` (required in production).
- **Fix:** the app now loads the model associations itself. Before, only the API process did, so the app on its own (as in tests) failed on `GET /get-procurements`.

### P0.8 — Reliable mail ingestion
- **No more lost replies.**
  - Before, an email was marked as read when downloaded, before it was saved: if saving failed, it was never looked at again.
  - Replies that arrived while the service was stopped were ignored, and so were replies someone had already opened.
  - Ingestion now keeps a UID cursor per mailbox (`mail_ingest_state`) that moves only after an email is handled. A database or Redis failure stops the sync, and the next sync continues from that email; the mailbox is also polled every minute.
- **No more duplicates.** `email_replies.message_id` is UNIQUE (a hash of the email when it has no Message-ID). Syncs never run in parallel, so two "new mail" events can no longer store the same reply twice.
- **The mailbox is opened read-only:** read/unread flags are never changed, including on unrelated mail.
- **Uninvited senders are not scored:** a reply from an address the RFP was not sent to is stored as `sender_mismatch` and shown as "Sender not invited".
- **Quoted text is removed without cutting real content:**
  - cuts at the earliest real quote header (`On … wrote:` on its own lines, `-----Original Message-----`, Outlook `From:/Sent:`) or a final block of `>` lines;
  - a sentence starting with "On" is kept;
  - inline answers are kept.
- Fixes:
  - non-ASCII characters split across network chunks were garbled;
  - subjects over 255 characters made the save fail;
  - a broken connection could open two new ones;
  - an IMAP error during a reconnect could crash the process.
- Replies saved but never queued (Redis down) are queued when mail ingestion starts.
- Detail Analysis: "Best Vendor" only for scored replies (before, with no scores yet, every reply got the badge).
- Migration `0003`: `email_replies.message_id` (existing rows: `legacy:<id>`), `subject` → TEXT, `mail_ingest_state`.

### P0.7 — Three separate backend processes
- **The backend now runs as three processes:** API (`src/api.js`), worker (`src/worker.js`) and mail ingestion (`src/mailIngest.js`). Before, the API process also ran a job worker and the mailbox listener, so the documented setup (`npm run dev` + `npm run worker`) ran two workers, and any second API copy would have read the mailbox twice.
- **You now start all three:** `npm run dev`, `npm run dev:worker`, `npm run dev:mail`. `src/server.js` remains as an alias for the API; `npm run worker` still works.
- **Graceful shutdown** on SIGTERM and Ctrl+C (`src/process/lifecycle.js`): stop taking work, finish what is running, close connections, exit 0; exit 1 after a 10 s timeout. nodemon restarts with SIGTERM (`nodemon.json`) so the same shutdown runs in development.
- All three processes check for pending migrations at startup.
- `stopImapListener()`: no reconnect after shutdown starts, and emails being saved are finished first.
- **Docker (optional):** `Brfp/Dockerfile` (one image, non-root) and `migrate`, `api`, `worker`, `mail-ingest` services in `docker-compose.yml` under the `app` profile. Plain `docker compose up -d` is unchanged.
- CI: Redis service for the process tests; the Docker image is built on every run.

### P0.6 — Database migrations
- **The schema is now managed by migrations** (`Brfp/migrations/`, run with Umzug) instead of `sequelize.sync({ alter: true })` at every server start, which could silently change or drop columns.
- `npm run db:migrate`, `db:migrate:undo` and `db:status`. The API refuses to start while migrations are pending, with a message saying which command to run.
- `0001-baseline`: exactly the schema the app created before. Existing databases built by the old startup sync are adopted unchanged; undoing the baseline is refused while any table holds data.
- `0002`: index on `email_replies.procurement_request_id` (replies are always looked up by RFP).
- Integration tests build their database with the migrations; a new test fails if the models and the migrated schema ever differ.
- Dependencies: `umzug` added; `semver` 7.x pinned to ≥7.8.6 via `overrides` (fixes a ReDoS advisory that came in through umzug's CLI dependencies).
- `email_replies.message_id` moved to P0.8, which is when replies start storing it.

### P0.5 — Central error handling, validation and structured logging
- **No internal errors reach clients.** One error handler builds every error response: `{ success: false, message, code, requestId }`, plus `errors: [{ field, message }]` for validation. The 10 `error: error.message` leaks are gone; details are logged with the request id.
- **Every route that takes input is validated with Zod** (`validators/`). Bad input now gets 400 with field errors instead of reaching the database (e.g. `GET /get-procurements/abc` was a 500 with a Postgres message).
- Correct statuses: unknown routes → JSON 404; malformed JSON → 400 `INVALID_JSON`; oversized body → 413; duplicate vendor email → 409 `CONFLICT` (was 500); Gemini failure or invalid AI output while drafting an RFP → 502 `AI_ERROR`.
- **Structured logging** with pino and pino-http: one JSON line per request with a request id (reused from a safe `X-Request-Id`, returned in the response header). Readable output in a development terminal. Configurable with `LOG_LEVEL`.
- All `console.*` calls replaced; debug leftovers removed. Logs contain ids, counts and lengths only: no request bodies, headers, email bodies or AI output text (tested).
- CORS now runs before the body parser, so 400/413 body errors are readable by the frontend.
- Controllers no longer repeat try/catch: Express 5 forwards async errors to the error handler.
- Success responses are unchanged; unifying them to `{ success, message, data }` is part of P0.10.

### Dependency security update
- Backend: `npm audit fix` (lockfile only, all within existing version ranges). Production issues 25 → 7; all 3 critical (including `cross-spawn`) and the `body-parser` denial-of-service fixed.
- Frontend: `pnpm update` within existing major versions (no major bumps; the Node 20 test pins are unchanged). `pnpm audit`: 118 → 0.
- Remaining backend issues need major-version changes and are not reachable from this app's code:
  - `nodemailer` 7 (high): the advisories need a custom `name`, `envelope.size` or the JSON transport; the app uses none. Upgrade to 10 planned with the invitation queue (P1.4), with a real SMTP check.
  - `imap` → `utf7` → `semver` 5 (high): `semver` only compares `process.version`. `imap` is unmaintained and is replaced by `imapflow` in P1.5.
  - `bullmq` → `semver` (moderate/high): only compares the version string of our own Redis server.
  - `sequelize` 6 → `uuid` 8 (moderate): the flaw is in `v3`/`v5`/`v6` with a buffer argument; Sequelize calls only `v1()`/`v4()`. npm's suggested fix is a downgrade to Sequelize 3, so it is not applied.

### P0.4 — Security quick wins
- **Open email relay closed:** `POST /api/v1/send-email` now takes `{ rfp_id, vendor_ids }` and loads recipients and content from the database. Client-supplied `rfp` and `vendors` are ignored. `vendor_ids` must be 1–50 positive integers; unknown ids return 400 and nothing is sent. **Breaking API change**; the frontend is updated in the same release.
- A failed send no longer loses the others: Message-IDs of the emails that went out are saved, and the response lists `failed` vendors (502 if none were sent). The UI shows the server's message and no longer claims success on error.
- **TLS checks restored:** removed `NODE_TLS_REJECT_UNAUTHORIZED='0'` (which disabled certificate checks for every HTTPS call in the process) and `rejectUnauthorized: false`.
- RFP emails HTML-escape the vendor name and every field; nested AI values render as text instead of `[object Object]`.
- `helmet` security headers; explicit 100 KB JSON body limit; CORS origins from `CORS_ORIGIN`.
- Settings from env with development defaults (`config/env.js`): `REDIS_URL`, `IMAP_HOST`/`IMAP_PORT` (previously documented but ignored), `SMTP_SECURE` (defaults to true only on port 465, so port 587 now works).
- Removed dead `config/mailer.js`, `config/geminiClient.js` and the backend `axios` dependency.
- Not yet closed: anyone who can reach the API can still register a vendor and trigger sends to registered vendors until authentication (P0.9). Internal error messages are still returned to clients until P0.5.

### P0.3 — AI scoring pipeline fixed (stopgap)
- Each reply is now scored on its own. Jobs carry `reply_id` (job id `reply-<id>`, so a reply is queued at most once); the worker loads that reply instead of the RFP's latest one; the result is written `WHERE id = reply_id` instead of to every reply of the RFP.
- Removed the `cosnsole.log` typo that made every job throw after saving.
- JSON mode and temperature are sent in the SDK's `config` field (they were ignored as `generationConfig`). The model's reply must be `{ score: 1–10, reason: text }`, otherwise nothing is stored and the job fails. The prompt no longer forces a minimum score of 3.
- `ai_status` moves `pending → processing → completed`, or to `failed` after the last of 3 attempts. Already scored replies are skipped (idempotent jobs). Failed jobs are kept in Redis for 7 days.
- `email_replies.ai_score` is `DECIMAL(4,2)` (was `3,2`, which rejected a score of 10). Applied by the existing `sync({ alter: true })` at server start; existing scores are kept. Migrations replace this in P0.6.
- Replies that reference no sent RFP are ignored instead of crashing the handler.
- New optional `GEMINI_SCORING_MODEL` (default `models/gemini-3-flash-preview`).
- The worker no longer prints vendor email bodies to the console.
- Still a stopgap: the score is produced by the LLM. Deterministic, explainable evaluation replaces it in P1.9.
- Manual check with a real key: start the stack and `npm run dev`, send an RFP to two vendor addresses you control, reply from both with different offers, and confirm on the Analysis page that each reply gets its own score and status.

### P0.2 — Test harness and CI
- Backend: Jest unit tests (email parsing, reply-to-RFP matching, `aiAnalyzer` with Gemini mocked, API smoke tests with supertest) and integration tests against a separate `rfp_test` database that the harness refuses to run anywhere else.
- Frontend: Vitest + Testing Library + jsdom; tests for `isValidEmail` and the Analysis page. New `typecheck` and `test` scripts; pnpm 9.15.9 pinned via `packageManager`.
- Known bugs are pinned as expected-failure tests labelled with the roadmap task that fixes them (P0.3, P0.8, P0.10, P1.11). See `docs/TESTING_STRATEGY.md`.
- CI: `.github/workflows/ci.yml` runs backend unit and integration tests (with a PostgreSQL service) and frontend lint, type-check, tests and build.
- Refactor (no behaviour change): email parsing helpers moved from `services/imapService.js` to `utils/emailParsing.js`.
- Frontend: removed unused imports and an unused state setter so `tsc -b` and `pnpm build` pass; `no-explicit-any` is a lint warning until P0.10.

### P0.1 — Version control and local development environment
- Added `docker-compose.yml` with PostgreSQL 16 + pgvector and Redis 7, health checks, named volumes, and ports bound to `127.0.0.1` only. Redis uses append-only persistence so queued jobs survive restarts.
- Added `frfp/.env.example` (`VITE_BASE_URL`). `Brfp/.env.example` database defaults now match the compose file.
- Added root `.gitignore` (dependencies, `.env` files) and `.gitattributes` (LF line endings).
- README setup now uses Docker Compose instead of a local Redis/PostgreSQL install.
- No application code changed.
