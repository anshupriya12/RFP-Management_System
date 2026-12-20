# Changelog

Changes to the RFP Management System, newest first. Roadmap task IDs refer to `ENHANCEMENT_PLAN.md`.

## Unreleased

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
