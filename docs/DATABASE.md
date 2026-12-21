# Database

PostgreSQL 16 (with pgvector, not used yet). The schema is built only by the migrations in `Brfp/migrations/`, and every table has a Sequelize model in `Brfp/src/models/`. `tests/integration/migrations.test.js` fails if the migrated schema and the models differ.

## Tables (after migration 0007)

```mermaid
erDiagram
    USERS ||--o{ PROCUREMENT_REQUESTS : "created_by / approved_by"
    PROCUREMENT_REQUESTS ||--o{ RFP_REQUIREMENTS : defines
    PROCUREMENT_REQUESTS ||--o{ EVALUATION_CRITERIA : "weighted by"
    PROCUREMENT_REQUESTS ||--o{ RFP_INVITATIONS : "sent as"
    VENDORS ||--o{ RFP_INVITATIONS : receives
    PROCUREMENT_REQUESTS ||--o{ EMAIL_REPLIES : receives
    RFP_INVITATIONS ||--o{ EMAIL_REPLIES : "answered by"
    USERS ||--o{ AUDIT_LOGS : performs
```

| Table | Purpose | Notes |
|---|---|---|
| `users` | Logins and roles (`admin`, `buyer`, `evaluator`) | Never deleted: deactivated (`active = false`). |
| `session` | Login sessions (connect-pg-simple) | Disposable. |
| `procurement_requests` | One RFP | See below. |
| `rfp_requirements` | Requirements of an RFP: category, mandatory, `metric_key`, comparator (`>= <= = includes`), target value, unit, source (`ai`/`user`) | Written by the drafting job and the editor (P1.3); `user` rows survive a new AI draft. Deleted with their RFP. |
| `evaluation_criteria` | Weighted criteria per RFP (`key`, `weight`, `method`, `params`) | One row per RFP and key. `weight` is 0–100 (CHECK `evaluation_criteria_weight_range`); the sum of 100 is checked before approval (P1.3). New RFPs get the five defaults: technical 35, price 30, delivery 15, warranty 10, payment_terms 10. |
| `rfp_invitations` | One RFP sent to one vendor | See below. |
| `vendors` | Registered vendors | `vendor_email` is unique. A vendor with invitations cannot be deleted. |
| `email_replies` | Vendor replies from the mailbox | `message_id` unique; `invitation_id` links to the invitation (null for uninvited senders and for addresses with no vendor record). |
| `mail_ingest_state` | IMAP UID cursor per mailbox | |
| `ai_calls` | One row per LLM call: purpose, prompt id and version, model, tokens, latency, status, the record it was for | Written by the AI gateway (P1.2). Never holds prompt or output text. |
| `audit_logs` | Who did what to which record (`before`/`after` JSON, reason) | **Append-only**: trigger `audit_logs_append_only` rejects UPDATE and DELETE for every database user. TRUNCATE is allowed, for test resets. |
| `conversations`, `ProcurementTemplates` | Vendor chat and template checkboxes | `ProcurementTemplates` is no longer used (P1.3); its data is kept until you confirm dropping it. `conversations` goes with P1.11. |

### `procurement_requests`
- `reference`: `RFP-<year>-<id, at least 4 digits>`, unique. Made from the id, so numbers within a year can have gaps (`services/rfpService.js`).
- `title`: up to 200 characters; first the first line of the request, then the AI's title, then whatever the buyer sets.
- `status`: `draft → approved → sent → closed | awarded | cancelled`. Only `approved` (or already `sent`) RFPs are sent; sending sets `sent`. Editing an approved RFP returns it to `draft`; a sent RFP cannot be edited (`services/rfpWorkflow.js`).
- `ai_draft_status` (0006): `pending → processing → ready | failed`, the background drafting job. RFPs from before 0006 are `ready`.
- `sections` (jsonb): the RFP content. Called `ai_response` before 0005. Since P1.3 a list of `{ key, title, content, source }`; older RFPs hold an object of fields, shown as text sections (`services/rfpContent.normalizeSections`).
- `open_questions` (jsonb): `[{ id, field, question, source: ai|system, answer, dismissed }]`. Questions with `source: system` were added by code for a value the RFP needs but lacks. All must be answered or dismissed before approval.
- `currency`, `budget_amount` (internal, never emailed), `submission_deadline`: from the AI only when the request states them; otherwise null with a question.
- `approved_by`, `approved_at`: set by approval, cleared when an edit withdraws it.
- `created_by`: the logged-in user; null for RFPs created before 0005.
- `sent_vendors`, `email_message_id` (JSON lists): still written for every email sent (and for one that may have been sent, `SEND_UNCERTAIN`), because reply matching reads them. The worker appends with one atomic `UPDATE` (`rfpService.recordLegacyRecipient`), so concurrent sends cannot overwrite each other. Removed after P1.5 moves matching to `rfp_invitations`.

### `rfp_invitations`
- One row per (RFP, vendor) (unique index `rfp_invitations_rfp_id_vendor_id`), created when the buyer sends (P1.4, `services/invitationService.js`) and updated by the worker (`workers/sendInvitation.js`).
- `status`:
  - `queued → sending → sent → responded` (`responded` is set when a reply is stored);
  - `queued` again after a temporary SMTP error (with `error_code`), until the last attempt;
  - `failed` after a permanent error, the last attempt, or an interrupted send;
  - `failed → queued` when the buyer retries. Nothing else is re-queued.
- `sending` (migration 0007) is written *before* the email goes to the SMTP server. A job that finds it still `sending` does not send again: the invitation becomes `failed` / `SEND_UNCERTAIN`.
- While any invitation of an RFP is `queued` or `sending`, the RFP cannot be edited (409 `SENDING_IN_PROGRESS`).
- `outbound_message_id` (unique): the Message-ID of the latest email, chosen by the worker before sending (`<rfp-2026-0012.<invitation id>.<random>@<sender domain>>`, stored without brackets, lowercase). Cleared when the server refuses the email. `error_code` is a short code (`SMTP_REJECTED`, `SMTP_ERROR`…), never the server's text.
- `reply_token` (unique): 20 hex characters, set when the invitation is created and kept on retries. The email's Reply-To is `<local>+rfp-<token>@<domain>`; matching replies on it is P1.5.
- **Migrated rows:** 0005 created one `sent` (or `responded`) invitation per address in `sent_vendors` that matches a vendor, ignoring case. These have no Message-ID, because the old list cannot be paired with vendors. Addresses that match no vendor stay only in `sent_vendors`; the migration logs how many.

## Migrations
| File | What it does |
|---|---|
| `0001-baseline.js` | The tables the app created before P0.6; adopts an existing database unchanged. |
| `0002` | Index on `email_replies.procurement_request_id`. |
| `0003-reliable-mail-ingestion.js` | `email_replies.message_id` (unique), `mail_ingest_state`. |
| `0004-users-and-sessions.js` | `users`, `session`. |
| `0005-data-model-v2.js` | RFP columns, `rfp_requirements`, `evaluation_criteria`, `rfp_invitations` (+ backfill), `email_replies.invitation_id`, `ai_calls`, `audit_logs` (+ trigger). |
| `0006-rfp-drafting.js` | `procurement_requests.ai_draft_status`. |
| `0007-invitation-sending.js` | Adds `sending` to the invitation status. Undo rebuilds the enum type; refused while an invitation is `sending`. |

**Undo rules:** each `down` refuses when it would lose information that exists nowhere else. For 0005 that means:
- any row in requirements, criteria, `ai_calls` or `audit_logs`;
- any invitation with send details (a Message-ID, a token, an error, or `queued`/`failed`);
- any RFP with data the old columns cannot hold (creator, approval, budget, currency, deadline, open questions, or a status other than `draft`/`sent`).

**Objects only migrations can create:** Sequelize models cannot declare CHECK constraints or triggers. These are listed in `MIGRATION_ONLY_CONSTRAINTS` in `migrations.test.js`, which checks them separately.
