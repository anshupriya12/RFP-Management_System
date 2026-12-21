# Changelog

Changes to the RFP Management System, newest first. Roadmap task IDs refer to `ENHANCEMENT_PLAN.md`.

## Unreleased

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
