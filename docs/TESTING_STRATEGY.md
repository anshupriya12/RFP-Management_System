# Testing strategy

How the RFP Management System is tested today, what each kind of test is for, and how to run it.
Updated whenever the test setup changes.

## Test layers

| Layer | Tool | Where | Needs | Command |
|---|---|---|---|---|
| Backend unit | Jest 30 | `Brfp/tests/unit` | Nothing: no Docker, no network | `cd Brfp && npm test` |
| Backend integration | Jest + supertest | `Brfp/tests/integration` | PostgreSQL from `docker compose up -d` | `cd Brfp && npm run test:integration` |
| Frontend unit / component | Vitest 4 + Testing Library + jsdom | `frfp/src/**/*.test.ts(x)` | Nothing | `cd frfp && pnpm test` |
| Frontend static checks | ESLint, `tsc -b` | `frfp/src` | Nothing | `pnpm lint`, `pnpm typecheck` |

CI (`.github/workflows/ci.yml`) runs all of these, plus `pnpm build`, on every push to `main` and every pull request.

### Backend unit tests
- Pure logic, plus modules whose I/O is mocked with `jest.mock`.
- Gemini (`@google/genai`), the database models and `mailService` are always mocked. Nothing opens an SMTP connection when it is loaded (the transport is created on the first send, in the worker), so tests that only load `src/app.js` need no mail mock.
- API tests use supertest against the Express `app` without starting a server. `errorHandling.test.js` mocks the models and services and replaces `utils/logger.js` with a pino logger that writes to memory, so tests can assert what is (and is never) logged.
- The logger is silent under Jest (`NODE_ENV=test`). Tests that check logging mock `utils/logger.js` instead of spying on `console`, which `src/` no longer uses.
- `sourceRules.test.js` scans `src/` for rules that are easy to check mechanically: no `console.*`, no `error: err.message` in responses. `env.test.js` checks that TLS verification is never disabled.

### Backend integration tests
- `replyScoring.test.js` runs the scoring job (`src/workers/replyAnalysis.js`) against real tables with only Gemini mocked: independent scores per reply, a score of 10, idempotency, and the `failed` status after the last retry.
- They run against a **separate database, `rfp_test`**, in the same PostgreSQL container. `tests/support/integrationGlobalSetup.js` creates it if it is missing.
- The harness **refuses any database whose name does not end in `_test`**, because the tests drop and recreate every table. Your development database `rfp` is never touched.
- `tests/support/integrationEnv.js` sets `DB_*` before the app loads. dotenv never overrides variables that are already set, so a developer's `Brfp/.env` cannot point the tests at real data.
- The integration global setup resets the `rfp_test` schema and runs the real migrations, so every run also tests them. No test uses `sync()` to build the test database.
- `auth.test.js` (integration) logs in for real against the PostgreSQL session store. It checks:
  - **every API route for every role** (401 anonymous; 403 for roles not allowed; no 401/403/5xx for allowed roles);
  - the cookie flags, and identical answers for wrong password, unknown email and deactivated account;
  - a new session id per login, logout ending the session on the server, and the CSRF header;
  - the login rate limit, and user management (deactivation and role changes end sessions; no self-lockout);
  - that logs carry the user id and never passwords or hashes.

  **A new route must be added to its table.**
- API tests act as a logged-in user: unit tests mock `config/session` with `tests/support/fakeSession.js` (an in-memory store; the `X-Test-User-Id` header picks the user from `unitUsers.js`), and integration tests use `loginAs(app, role)` from `tests/support/integrationAuth.js`, which creates the user and logs in through `/auth/login`.
- Frontend: `src/auth/auth.test.tsx` renders the real routes, guards, navbar and login page with only the API mocked; `src/api/axiosInstance.test.ts` checks the CSRF header and the 401 handling.
- `migrations.test.js` also covers migration 0005:
  - the backfill from old-style rows (reference, title, status, invitations matched ignoring case, replies linked, no data lost);
  - the append-only `audit_logs` trigger and the weight CHECK;
  - the undo rules.

  A database CHECK or trigger cannot be declared on a model: add its name to `MIGRATION_ONLY_CONSTRAINTS` and test it directly.
- `rfps.test.js` creates RFPs through the API (reference, title, `created_by`).
- `invitations.test.js` (P1.4) covers sending with SMTP mocked: the API queues real BullMQ jobs, and the tests run the job function (`workers/sendInvitation.js`) directly. It covers the email itself (subject, text part, Reply-To token, Message-ID saved before sending, nothing from the request body), one vendor's failure not affecting another, permanent vs temporary SMTP errors, an interrupted send that must not be repeated (`SEND_UNCERTAIN`), duplicate jobs, an RFP that is no longer approved, retries of failed vendors only, the edit lock while sending, Redis being down, and eight jobs finishing at once (all eight recorded as sent, the old lists no longer written). `invitationEmail.test.js` (unit) covers the subject, token, Reply-To, Message-ID and SMTP error classification.
- **AI:** tests never call Gemini.
  - `aiClient.test.js` mocks the SDK and covers the request shape, the `ai_calls` rows, retries with jittered backoff, no retry on 4xx, timeouts, the single repair attempt, settings, and that no text reaches logs or rows.
  - `aiPrompts.test.js` covers each prompt's schema and the delimiters.
  - Integration tests (`rfps.test.js`, `replyScoring.test.js`) run the real gateway with a mocked SDK and check the linked `ai_calls` rows and how the worker handles permanent and temporary failures.
  - Set `timing.sleep` from `ai/client.js` to a no-op to run retries without waiting.
- **RFP drafting and approval (P1.3):** `rfpContent.test.js` covers the rules applied to AI drafts (questions added by code, merging without overwriting the buyer). `rfps.test.js` runs the whole workflow against PostgreSQL and Redis, calling the drafting job function directly with a mocked Gemini SDK: drafting, failures, answers and a second draft, approval rules, audit rows, the send gate and locking. Frontend: `RfpEditor.test.tsx` and `CreateRequest.test.tsx`.
- `mailSync.test.js` runs mail ingestion against the real test database with a fake mailbox (`FakeMailbox` behaves like an IMAP folder, including the "UID n:*" quirk) and the queue mocked. Sample emails from real clients are in `tests/fixtures/emails/` (Gmail, Outlook, HTML-only, 8-bit UTF-8, forwarded, unrelated, no Message-ID). It covers duplicates, a database or Redis failure part-way through, unparseable mail, downtime, a UIDVALIDITY change and uninvited senders. `imapLifecycle.test.js` (unit) covers the imapflow adapter with a fake client: read-only mailbox, UID search and fetch, one reconnect per broken connection, no reconnect from a stale connection, a failed login or mailbox, and that certificates are verified and imapflow's protocol log is off.
- `vendors.test.js` (P1.11): adding, editing, deactivating; emails that differ only in capitals; two people adding or editing at once; the audit trail, and no change without it.
- `inbound.test.js` (P1.5) runs the inbound pipeline against the real test database and file storage, with emails built by nodemailer's MIME composer: matching by reply headers, by the `+rfp-` token (To, Cc, Delivered-To), after a re-send, and through the legacy lists; one proposal for two emails from a vendor; allowed attachments stored byte for byte under their sha256; rejected ones (a program named `.pdf`, macros, too large, empty, old `.doc`, past the file limit) recorded without their bytes; inline signature images skipped; the sender check (company domain yes, public domain or stranger no); unmatched and unrelated mail; a database or storage failure part-way through; and no file names or email text in the logs. `proposals.test.js` covers `GET /rfps/:id/proposals` and the download route (exact bytes, `attachment` with the encoded name, `nosniff`, `no-store`, 404 for rejected files and email text, a generic 500 when the file is missing). `documentExtraction.test.js` (unit, P1.6) runs every extractor the way production does, in its own process, on PDF, DOCX and XLSX files built in memory (`tests/support/pdfFile.js`, `officeFiles.js`): page locators, blank (scanned) pages, an encrypted and a damaged PDF, sections and tables, 450 rows split into exact ranges, CSV separators; and the limits: a parser that hangs, crashes, exits or runs out of memory (`tests/support/extractionProcesses/`), and an archive that claims to unpack to more than 200 MB. `documentProcess.test.js` (integration) runs the job against the real database, storage and Redis queue: what is stored for each type, failures (encrypted, changed or missing file, a temporary database error, retries used up), idempotence (a second or concurrent run), the start-up requeue, and no document text in the logs. `extractionVerify.test.js` (unit, P1.7) covers every verification status with a hand-written model answer: quotes on the wrong page, invented quotes and unknown page labels, numbers written as vendors write them, line and total arithmetic before and after tax, requirements the model left out. `proposalExtract.test.js` (integration) runs the extraction job with Gemini mocked: what the model is sent (labelled pages and requirements between delimiters, no ids, a vendor's closing tag removed), what is stored, no second call for unchanged input, new runs for a new document or requirement, failures (invalid output after its repair, a temporary error then retries used up, too large, no text), when extraction starts (not while a document is pending, once when two documents finish together, from the document job, at start-up), the two API routes and no text in the logs. `decisions.test.js` (integration, P1.10) covers each outcome, when a reason is needed, what cannot be awarded, two people deciding at once, a review and a decision waiting for each other (with real row locks), the lock after a decision, and a history that never shows another RFP's entries; `DecisionPanel.test.tsx` and `AuditTimeline.test.tsx` cover the UI. `evaluationEngine.test.js` (unit, P1.9) is the roadmap's worked example (Alpha 93.8, Bravo disqualified for "16GB DDR5", Charlie 92.5) plus table-driven cases for every unit conversion, comparator, formula (limits, floors, caps, missing values, tax, currency) and engine rule (gate, relative scoring, params, ties, close results). `evaluations.test.js` (integration) runs the same example through the API against the database: what is stored, excluded proposals, staleness after each kind of change, earlier runs unchanged, the 409 cases and the audit row. `Evaluation.test.tsx` covers the page. P2.6: `evaluations.test.js` also covers the what-if route (the price-heavy example where Charlie overtakes Alpha, the RFP's own weights giving the stored ranking, wrong weights with their fields, after a decision, and that no row is written); `WhatIfPanel.test.tsx` and `EvaluationReport.test.tsx` cover the panel and the printable report. `reviewRules.test.js` (unit, P1.8) covers what may be entered for each field (types, units, limits) and when a new run keeps a review (same value whatever the jsonb key order, same quote, same row). `proposalReview.test.js` (integration) runs extraction with Gemini mocked, then reviews through the API: confirm and correct with the AI original kept, typed corrections refused with 400, a currency correction, 409 for a concurrent change, an older run, a proposal being extracted and a corrected value confirmed, the audit rows (and the change undone when the audit row fails), review complete and reopening, and reviews carried to a new run. `ProposalReview.test.tsx` (Vitest) covers the page: grouping, the filter, the highlighted quote, what each action sends, a 409 message, and the complete button. `fileType.test.js` and `storage.test.js` (unit) cover content sniffing (ZIP index reading for DOCX/XLSX and macros) with files built in memory (`tests/support/zip.js`, `sampleFiles.js`), the attachment rules, and the storage keys (atomic writes, refused keys that it did not make).
- `processes.test.js` starts the real API, worker and mail-ingestion processes (child processes, against `rfp_test` and Redis database 15) and checks that each does only its own job, refuses to start with pending migrations, and exits 0 on SIGTERM. Windows has no real SIGTERM (`child.kill('SIGTERM')` ends the process without running its handlers), so the signal is delivered over IPC by `tests/support/signalBridge.js`, which runs exactly the same handlers; a separate test sends the real OS signal and runs on Linux only (CI), and is skipped on Windows.
- `workerShutdown.test.js` proves the worker finishes a running job before it closes. `lifecycle.test.js` and `imapLifecycle.test.js` (unit) cover the shutdown order, timeouts and the IMAP reconnect guard. The guard can't be seen from outside the process, because `process.exit` also cancels timers, so it is tested directly.
- Tests that run a worker use Redis database 15 (`TEST_REDIS_URL` to override), so they never take jobs from the development queue.
- `migrations.test.js` uses throwaway databases (`rfp_mig_*_test`) and checks that:
  - the migrated schema (columns, types, defaults, constraints, indexes) is identical to what the models describe, so a model change without a migration fails;
  - up → down → up on an empty database returns to the same schema;
  - a database created by `sync()` before P0.6 is adopted with its data;
  - undoing the baseline is refused while tables hold data, and a partial schema is not touched.
- Overrides: `TEST_DB_NAME`, `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_ADMIN_DATABASE`. The defaults match `docker-compose.yml`.

### Frontend tests
- Components render in jsdom. The API is mocked at the `axiosInstance` module, so tests never make HTTP requests.
- Pages that use routing are wrapped in `MemoryRouter`.
- Prefer queries by role and visible text (`getByRole`, `findByText`) over CSS selectors, so the tests describe what a user sees.

## Known bugs are pinned, not skipped
A known bug gets a test that describes the **correct** behaviour, marked as expected to fail:

- Jest: `test.failing(...)`. Vitest: `test.fails(...)`.
- Each one has a comment naming the roadmap task that fixes it.
- If someone fixes the bug, the test starts passing and is **reported as a failure**. The fix then has to remove the marker, so a fix can never land silently and a "fixed" bug cannot quietly come back.

Currently pinned: none. (P0.8 fixed the two quote-parsing bugs; P0.10 fixed the duplicate-email chat step and the Analysis table columns.)

Frontend page tests (`frfp/src/pages/*.test.tsx`) mock only `axiosInstance` and cover, for every API call on the page: the loading state, the server's error message, the loader being cleared, and the button being re-enabled. Requests that must stay pending during a check use a promise the test settles itself. Use `mockRejectedValueOnce`, not `mockRejectedValue`: Vitest reports the persistent form as an unhandled rejection.

## Rules
- Never claim a test passed unless it ran. Never weaken, skip or delete a test to get a green result.
- Every bug fix starts by turning its pinned test (or a new failing test) green.
- Tests must not need real Gemini, SMTP or IMAP credentials, and must not send email.
- AI quality is measured with evaluation datasets (extraction: P1.12, `npm run eval:extraction`, see `docs/AI_PIPELINE.md`; RAG: P2.3), not with unit tests. `extractionEval.test.js` tests the evaluation itself without the AI: every answer's quote is in its document, a perfect extraction scores 100%, each kind of mistake is counted, and the files match their sources. Unit tests check the code around the model: prompts, schema validation, retries and storage.

## Not covered yet
- The IMAP connection and BullMQ itself (Redis) are not exercised. The job handlers and `processEmail` are tested with the queue mocked; the I/O is reworked in P0.7 and P0.8 and tested there.
- A live Gemini call. Scoring is checked manually with a real API key (see `CHANGELOG.md`, P0.3).
- Procurement and analysis API round-trips with real data (added as those endpoints are reworked).
- Coverage thresholds. They will be added once the P0 fixes are in, so the numbers reflect code we intend to keep.

## Environment notes
- Document parsers run in a child process (`runExtraction`), not a worker thread: with threads, `documentProcess.test.js` crashed the whole Jest process with a segmentation fault in about one run in four (Node 20), never in plain Node. After the switch: 12 of 12 runs of that suite and two full runs passed. If such a crash ever comes back, run the suite on its own in a loop to measure it before and after a change.
- Node 20 reached end of life in April 2026. The frontend test dependencies are pinned to the newest versions that still support Node 20 (Vitest 4, jsdom 27, jest-dom 6.9). Moving to Node 22 or 24 LTS unlocks Vitest 5, jsdom 31 and jest-dom 8.
- On this Windows machine Node is only on the Git Bash path, and pnpm runs through corepack. `frfp/package.json` pins `"packageManager": "pnpm@9.15.9"`.
