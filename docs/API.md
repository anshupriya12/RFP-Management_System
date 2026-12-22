# API reference

All routes are under `/api/v1`. Every response carries an `X-Request-Id` header.

## Authentication

`POST /auth/login` with `{ email, password }` sets an httpOnly session cookie (`rfp.sid`); `POST /auth/logout` ends the session; `GET /auth/me` returns the current user. Every other route except `/health` needs that cookie (401 `UNAUTHENTICATED` without it, 403 `FORBIDDEN` for the wrong role). Every POST/PUT/PATCH must also send `X-Requested-With: XMLHttpRequest` (403 `CSRF_CHECK_FAILED` otherwise). Login answers 401 `INVALID_CREDENTIALS` for any wrong email/password, and 429 `TOO_MANY_ATTEMPTS` after 10 failures for one email in 15 minutes.

## Responses and errors

Successful responses look like `{ "success": true, "message": "...", "data": ... }`.

Errors always look like this (internal details are only in the server log, findable by `requestId`):

`{ "success": false, "message": "vendor_ids must be positive integers", "code": "VALIDATION_ERROR", "requestId": "...", "errors": [{ "field": "vendor_ids.0", "message": "..." }] }`

Codes: `VALIDATION_ERROR` (400), `INVALID_JSON` (400), `UNKNOWN_VENDORS` (400), `CANNOT_CHANGE_SELF` (400), `UNAUTHENTICATED` / `INVALID_CREDENTIALS` (401), `FORBIDDEN` / `CSRF_CHECK_FAILED` (403), `NOT_FOUND` (404), `CONFLICT` / `NOT_READY` / `INVALID_STATUS` / `DRAFT_IN_PROGRESS` / `RFP_LOCKED` / `RFP_NOT_APPROVED` / `SENDING_IN_PROGRESS` (409), `SESSION_EXPIRED` (410), `PAYLOAD_TOO_LARGE` (413), `TOO_MANY_ATTEMPTS` (429), `INTERNAL_ERROR` (500), `QUEUE_UNAVAILABLE` (503).

## RFPs, proposals and evaluation

Buyers write; evaluators may read (admins always may).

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
| POST `/rfps/:id/invitations` `{ vendor_ids }` | Sends the **approved** RFP to registered vendors (409 `RFP_NOT_APPROVED` otherwise). Queues one email per vendor and answers **202** `data: { queued, skipped }` at once; the worker sends them. Vendors whose earlier email failed are tried again; vendors who already have it (queued, sending, sent, replied) are `skipped` (200 if nothing was queued). `vendor_ids`: 1–50 positive integers; unknown ids → 400 `UNKNOWN_VENDORS`, nothing queued. 503 `QUEUE_UNAVAILABLE` if Redis is down. Recorded in `audit_logs`. |
| GET `/rfps/:id/invitations` | Each vendor's status: `[{ id, vendor: { id, name, email }, status, error_code, sent_at }]`. Poll it while any is `queued` or `sending`. Buyers and evaluators. |
| GET `/rfps/:id/proposals` | Proposals received by email: `[{ id, status, vendor: { id, name, email }, last_received_at, documents: [{ id, source, filename, mime_type, size_bytes, status, reject_reason, received_at, downloadable, text_status, text_error, page_count }], extraction: { total, verified, quote_not_found, inconsistent, missing, … } | null }]`. `source` is `email_body` or `attachment`; rejected attachments carry `reject_reason` (`type_not_allowed`, `type_mismatch`, `macros_not_allowed`, `too_large`, `empty`, `too_many_files`). Never includes email text or storage details. Buyers and evaluators. |
| GET `/proposals/:id/extraction` | The current extraction of a proposal: `{ proposal: { id, rfp_id, status }, current: { id, status, prompt_version, model, page_count, created_at, summary, fields: [{ id, field_key, item_index, requirement, value, unit, verification, verification_note, ai: { value, unit, verification } \| null, review: { by, at, note } \| null, updated_at, evidence: { document_id, filename, source, locator, quote } \| null }] } \| null, runs: [...] }`. Buyers and evaluators. |
| GET `/rfps/:id/evaluations` | The latest evaluation: `{ rfp, reviewed_proposals, stale, current: { id, created_at, created_by, engine_version, context, criteria, recommendation: { proposal_id, total, gap, close, tie } \| null, results: [{ proposal_id, vendor, status: ranked \| disqualified \| excluded, rank, total, reasons, requirements, inputs, scores: [{ criterion_key, weight, score, weighted, explanation, flags }] }] } \| null, runs: [...] }`. Buyers and evaluators. |
| POST `/rfps/:id/evaluations` | Runs the evaluation now and stores it (201, same shape). 409 `RFP_NOT_SENT`, `NOTHING_TO_EVALUATE` (no reviewed proposal) or `CRITERIA_INVALID` (weights ≠ 100). Buyers and evaluators. |
| POST `/rfps/:id/evaluations/what-if` | `{ weights: { technical, price, delivery, warranty, payment_terms } }` (each 0–100, adding up to 100, exactly the RFP's criteria): the ranking with these weights next to the ranking with the RFP's own, both calculated now from the same reviewed values: `{ criteria: [{ key, weight, what_if_weight }], recommendation, what_if_recommendation, results: [{ proposal_id, vendor, now: { status, rank, total }, what_if: { status, rank, total }, scores }], excluded }`. Stores nothing. 400 `VALIDATION_ERROR` for wrong weights; 409 `RFP_NOT_SENT` or `NOTHING_TO_EVALUATE`. Buyers and evaluators. |
| GET `/rfps/:id/decision` | The decision, or what can be decided now: `{ rfp, decision: { outcome, evaluation_id, selected, recommended, is_override, reason, decided_by, decided_at } \| null, can_decide, evaluation_id, options: [{ proposal_id, vendor, rank, total, is_override, reason_required, reason_required_because }] }`. `evaluation_id` is null when there is no up-to-date evaluation. Buyers and evaluators. |
| POST `/rfps/:id/decision` | `{ outcome: 'award', evaluation_id, proposal_id, reason? }` or `{ outcome: 'reject_all' \| 'rebid', reason }` (201, same shape as GET). Final. 400 `REASON_REQUIRED`; 409 `ALREADY_DECIDED`, `RFP_NOT_SENT`, `SENDING_IN_PROGRESS`, `EVALUATION_CHANGED`, `EVALUATION_STALE` or `NOT_AWARDABLE`. **Buyers only.** |
| GET `/rfps/:id/audit` | The RFP's history, oldest first: `[{ id, at, actor, action, entity, proposal_id, vendor, field_key, before, after, reason }]`. Buyers and evaluators. |
| PATCH `/extracted-fields/:id` | Review one value: `{ action: 'confirm', updated_at, note? }` → `human_verified`, or `{ action: 'edit', value, unit?, updated_at, note? }` → `human_edited` (`value: null` = not stated; checked against the field's type, 400 otherwise). 409 `FIELD_CHANGED` if someone changed it since `updated_at`, `OLD_EXTRACTION` for a field of an older run, `REVIEW_NOT_OPEN` while the proposal is being extracted, `ALREADY_EDITED` to confirm a corrected value. Returns `{ field_id, proposal_status }`. Buyers and evaluators. |
| POST `/proposals/:id/review-complete` | Proposal `needs_review → verified`. 409 `REVIEW_INCOMPLETE` while a value is `quote_not_found`, `inconsistent` or `conflicting`. Buyers and evaluators. |
| POST `/proposals/:id/extract` | Extracts the proposal again (202, status `processing`). No AI call if nothing changed. 409 `DOCUMENTS_PENDING` while its documents are being read. Buyers. |
| GET `/documents/:id/pages` | The text read from a document: `{ document: { id, filename, source, text_status, text_error, page_count }, pages: [{ position, locator, content, char_count, low_text }] }`. `pages` is empty until the text is read. 404 for rejected attachments. Buyers and evaluators. |
| GET `/documents/:id/download` | The stored file, always as a download (`Content-Disposition: attachment`, `nosniff`, not cached). 404 for rejected attachments and email text, which have no file. Buyers and evaluators. |

Edits: 409 `DRAFT_IN_PROGRESS` while the AI drafts, 409 `SENDING_IN_PROGRESS` while emails are queued or being sent, 409 `RFP_LOCKED` once sent. Editing an approved RFP returns it to `draft` (audited).

**The invitation email** is built from the database: subject `RFP-2026-0012: <title>`; HTML and plain-text versions with the reference, title, deadline, sections and requirements (never the budget); its own Message-ID; and, unless `MAIL_REPLY_PLUS_ADDRESSING=false`, a `Reply-To` of `<SMTP_USER local part>+rfp-<token>@<domain>`, which identifies the invitation if a mail client drops the reply headers. `error_code` on a failed invitation: `SMTP_REJECTED` (the server refused it: check the address), `SMTP_AUTH_FAILED`, `SMTP_ERROR` (unreachable after 3 attempts), `SEND_UNCERTAIN` (interrupted after handing it to the server: it may have arrived), `RFP_NOT_APPROVED`, `VENDOR_INACTIVE` (deactivated before it was sent), `QUEUE_UNAVAILABLE`, `SEND_FAILED`.

## Users

Admins only. `GET /users` lists them; `POST /users` with `{ email, name, role, password }` creates one (roles `admin`, `buyer`, `evaluator`; the password at least 12 characters); `PATCH /users/:id` changes the name, role or password, or deactivates a user with `{ "active": false }`; a change of role or password and a deactivation log the user out everywhere at once. An admin cannot deactivate or demote themselves (400 `CANNOT_CHANGE_SELF`). The first admin is created with `npm run user:create` (see the README).

## Vendors

Buyers only. A vendor is `{ id, vendor_name, vendor_email, description, is_active, createdAt, updatedAt }`.
1. GET `/vendors` → all vendors by name, inactive ones included.
2. POST `/vendors` with `{ vendor_name, vendor_email, description }` → 201. An email already in use, also with other capitals: 409 `EMAIL_TAKEN` (with `errors[]` for `vendor_email`).
3. PATCH `/vendors/:id` with `{ updated_at, ... }` and any of the three fields or `is_active`. `updated_at` is the `updatedAt` you loaded: 409 `VENDOR_CHANGED` if someone changed the vendor since.

Vendors are deactivated, never deleted: an inactive vendor cannot be sent RFPs (409 `VENDOR_INACTIVE`), but its replies to RFPs it already has are still accepted. After an email address changes, replies from the address an RFP was sent to are accepted too.

## Analysis (older pages)

- GET `/get-procurements`: all procurements.
- GET `/get-procurements/:id`: the vendor replies to one procurement.

Buyers and evaluators.
