# Changelog

Changes to the RFP Management System, newest first. Roadmap task IDs refer to `ENHANCEMENT_PLAN.md`.

## Unreleased

### P0.1 — Version control and local development environment
- Added `docker-compose.yml` with PostgreSQL 16 + pgvector and Redis 7, health checks, named volumes, and ports bound to `127.0.0.1` only. Redis uses append-only persistence so queued jobs survive restarts.
- Added `frfp/.env.example` (`VITE_BASE_URL`). `Brfp/.env.example` database defaults now match the compose file.
- Added root `.gitignore` (dependencies, `.env` files) and `.gitattributes` (LF line endings).
- README setup now uses Docker Compose instead of a local Redis/PostgreSQL install.
- No application code changed.
