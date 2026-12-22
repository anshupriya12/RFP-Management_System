# Database

PostgreSQL 16 (with pgvector, not used yet). The schema is built only by the migrations in `Brfp/migrations/`, and every table has a Sequelize model in `Brfp/src/models/`. `tests/integration/migrations.test.js` fails if the migrated schema and the models differ.

## Tables (after migration 0014)

```mermaid
erDiagram
    USERS ||--o{ PROCUREMENT_REQUESTS : "created_by / approved_by"
    PROCUREMENT_REQUESTS ||--o{ RFP_REQUIREMENTS : defines
    PROCUREMENT_REQUESTS ||--o{ EVALUATION_CRITERIA : "weighted by"
    PROCUREMENT_REQUESTS ||--o{ RFP_INVITATIONS : "sent as"
    VENDORS ||--o{ RFP_INVITATIONS : receives
    PROCUREMENT_REQUESTS ||--o{ EMAIL_REPLIES : receives
    RFP_INVITATIONS ||--o{ EMAIL_REPLIES : "answered by"
    PROCUREMENT_REQUESTS ||--o{ PROPOSALS : receives
    VENDORS ||--o{ PROPOSALS : submits
    PROPOSALS ||--o{ DOCUMENTS : contains
    EMAIL_REPLIES ||--o{ DOCUMENTS : "body + attachments"
    DOCUMENTS ||--o{ DOCUMENT_PAGES : "text read as"
    PROPOSALS ||--o{ PROPOSAL_EXTRACTIONS : "extracted in runs"
    PROPOSAL_EXTRACTIONS ||--o{ EXTRACTED_FIELDS : finds
    DOCUMENTS ||--o{ EXTRACTED_FIELDS : "evidence in"
    RFP_REQUIREMENTS ||--o{ EXTRACTED_FIELDS : "vendor value for"
    PROCUREMENT_REQUESTS ||--o{ EVALUATIONS : "evaluated in runs"
    EVALUATIONS ||--o{ EVALUATION_RESULTS : "one per proposal"
    PROCUREMENT_REQUESTS ||--o| DECISIONS : "decided by"
    EVALUATIONS ||--o{ DECISIONS : "basis of"
    USERS ||--o{ DECISIONS : makes
    PROPOSALS ||--o{ EVALUATION_RESULTS : "scored in"
    EVALUATION_RESULTS ||--o{ EVALUATION_SCORES : "one per criterion"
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
| `vendors` | Registered vendors | `vendor_email` is unique, also ignoring capitals (index `vendors_vendor_email_lower` on `lower(vendor_email)`). `is_active` (P1.11): vendors are deactivated, never deleted. A vendor with invitations cannot be deleted. |
| `email_replies` | Emails kept from the mailbox | `message_id` unique; `invitation_id` links to the invitation (null for unexpected senders, unmatched emails and legacy addresses with no vendor record). `match_status` (0008): `matched`, `unmatched` or `sender_mismatch`. `raw_storage_key`: the original `.eml` in file storage (null before P1.5). |
| `proposals` | One vendor's proposal for one RFP (P1.5) | See below. |
| `documents` | The parts of a received email: its body and each attachment | See below. |
| `decisions` | What a person decided about an RFP and why; one per RFP (P1.10) | See below. |
| `evaluations` | One run of the evaluation engine for an RFP (P1.9) | See below. |
| `evaluation_results` | One proposal in one evaluation: ranked, disqualified or excluded | See below. |
| `evaluation_scores` | One criterion's score for one proposal in one evaluation | See below. |
| `proposal_extractions` | One extraction run of a proposal (P1.7) | See below. |
| `extracted_fields` | The values a run found, each with its evidence and verification status | See below. |
| `document_pages` | The text read from a document, one row per page, section or block of rows (P1.6) | See below. |
| `mail_ingest_state` | IMAP UID cursor per mailbox | |
| `ai_calls` | One row per LLM call: purpose, prompt id and version, model, tokens, latency, status, the record it was for | Written by the AI gateway (P1.2). Never holds prompt or output text. |
| `audit_logs` | Who did what to which record (`before`/`after` JSON, reason) | **Append-only**: trigger `audit_logs_append_only` rejects UPDATE and DELETE for every database user. TRUNCATE is allowed, for test resets. |
| `ProcurementTemplates` | Template checkboxes | No longer used (P1.3); its data is kept until you confirm dropping it. |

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
- `sent_vendors`, `email_message_id` (JSON lists): written by sends before P1.5 and no longer since; reply matching reads them only for RFPs sent before invitations had Message-IDs (`services/ingest/matchInvitation.js`). Dropping them needs your confirmation.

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
- `reply_token` (unique): 20 hex characters, set when the invitation is created and kept on retries. The email's Reply-To is `<local>+rfp-<token>@<domain>`; a reply sent to that address is matched to this invitation even without reply headers (P1.5), and also after a retried send replaced `outbound_message_id`.
- `sent_to_email` (P1.11): the address the email went to, saved when the worker claims the invitation. The vendor's address may change later; replies are accepted from either. Migration 0014 filled it with the vendor's address at that time for invitations already sent.
- **Migrated rows:** 0005 created one `sent` (or `responded`) invitation per address in `sent_vendors` that matches a vendor, ignoring case. These have no Message-ID, because the old list cannot be paired with vendors. Addresses that match no vendor stay only in `sent_vendors`; the migration logs how many.

### `proposals`
- One row per (RFP, vendor) (unique index `proposals_rfp_id_vendor_id`), created or reused by mail ingestion for every matched reply (`services/ingest/ingestEmail.js`, an `INSERT … ON CONFLICT`). A revised quote adds documents to the same proposal.
- `status`: `received | processing | needs_review | verified | failed`. Ingestion sets `received`, also again when a new email arrives (there is something new to review); extraction (P1.7) moves it to `processing`, then `needs_review` or `failed`; `verified` comes with review (P1.8).
- `invitation_id` (SET NULL), `reviewed_by` / `reviewed_at`: who marked the review complete, and when (P1.8); cleared when a later change reopens it.
- Replies from unexpected senders and unmatched emails get no proposal.

### `documents`
- One row per part of a kept email: `source = email_body` (its text is `email_replies.body`; no file) or `attachment` (`upload` is reserved for later). `email_reply_id` links to the email, `proposal_id` to the proposal (null for `sender_mismatch` and `unmatched` emails). Deleted with either.
- `status`: `stored` (the file is in storage under `storage_key`) or `rejected` with `reject_reason` (`type_not_allowed`, `type_mismatch`, `macros_not_allowed`, `too_large`, `empty`, `too_many_files`); a rejected file's bytes are not kept.
- `filename` and `declared_mime_type` are what the email said; `mime_type` is what the content was found to be (`services/ingest/fileType.js`). `size_bytes` and `sha256` describe the content (also for rejected files).
- `storage_key`: `files/<2 hex>/<sha256>` relative to `STORAGE_DIR` (`services/storage.js`); the same file sent twice is stored once. Raw emails are `raw/<2 hex>/<sha256>.eml`.
- Text extraction (0009, `workers/documentProcess.js`): `text_status` is `pending` when the document is stored, then `ok`, `low_text` (some page has fewer than 30 visible characters: probably scanned, for OCR in P2.4) or `failed` with `text_error` (`encrypted`, `unreadable`, `too_many_pages`, `too_large_unpacked`, `timeout`, `parser_crashed`, `checksum_mismatch`, `file_missing`, `unsupported`, `processing_failed`). Null for rejected files. `page_count` is the number of `document_pages` rows.

### `document_pages`
- One row per unit of text with a `locator` saying where it is, for citations: `page 4` (PDF), `section 2: Pricing` (DOCX, split at headings), `Prices!A1:C200` (XLSX, up to 200 rows per page; a sheet name that is not a plain word is quoted), `rows 1-200` (CSV), `email body`, `image` (an empty page: images have no text layer).
- `position` orders the pages (unique with `document_id`); `content` is the text as read, normalised (Unicode NFC, no NUL bytes, `\n` line endings); spreadsheet rows are cells joined by ` | `. `char_count`, and `low_text` for a page that looks scanned (never set for the email body).
- Replaced as a whole, in one transaction, when a document is read; deleted with its document.

### `proposal_extractions`
- One row per run of `workers/proposalExtract.js`: `status` `succeeded` or `failed` with `error_code` (`no_text`, `input_too_large`, `ai_invalid_output`, `ai_bad_request`, `ai_not_configured`). Runs are kept; the latest succeeded run is the proposal's current extraction.
- `prompt_id`, `prompt_version`, `model`; `input_hash` (SHA-256 of the prompt, model and input; indexed with `proposal_id`: a succeeded run with the same hash is never repeated); `page_count`, `input_chars`. Its `ai_calls` rows have `entity_type = 'proposal_extraction'`.

### `extracted_fields`
- One row per value of a run: `field_key` is a commercial or terms field (`currency`, `total_price`, `prices_include_tax`, `tax_rate_percent`, `delivery_days`, `warranty_months`, `support_terms`, `payment_net_days`, `advance_payment_percent`, `validity_days`), `line_item` (`item_index` = row, `value` = `{ description, quantity, unit_price, line_total }`) or `requirement` (`requirement_id`, SET NULL; `item_index` = its position). Unique (`extraction_id`, `field_key`, `item_index`).
- `value` (jsonb, null when not stated) and `unit` (`days`, `months`, `%`, the currency, or the vendor's unit for a requirement).
- Evidence: `evidence_document_id` (SET NULL), `evidence_locator` (as in `document_pages`), `evidence_quote` (the vendor's words, as the model gave them).
- `verification`: `verified`, `quote_not_found`, `inconsistent`, `missing` (set by code, `services/extraction/verify.js`), `conflicting` (reserved), `human_verified`, `human_edited` (review, P1.8); `verification_note` says why (the code's reason, kept after a review).
- Review (P1.8, `services/extraction/review.js`): after a person's change, `value` / `unit` / `verification` are the reviewed result (what evaluation reads) and `ai_value` / `ai_unit` / `ai_verification` keep what the AI and code produced (null until the first human change, never overwritten by a later one). `reviewed_by_user_id` (users, SET NULL), `reviewed_at`, `review_note` (≤ 500). Each change is also in `audit_logs` (`extracted_field.confirm` / `.edit`, with before and after). A new run copies a review onto a field only when the AI's value and quote are identical (`extraction.reviews_carried_over`, actor null).
- `proposal_id` is repeated for queries by proposal; deleted with the run or the proposal.

### `evaluations`, `evaluation_results`, `evaluation_scores` (P1.9, details in `docs/EVALUATION.md`)
- `evaluations`: `rfp_id` (CASCADE), `engine_version`, `config` (jsonb snapshot: criteria with weights and params, requirements, what the formulas compared against, the recommendation), `inputs_hash` (sha256 of everything used: differs from today's → `stale`), `recommended_proposal_id` (SET NULL), `created_by` (SET NULL). Runs are kept; the latest is current.
- `evaluation_results`: `evaluation_id` (CASCADE), `proposal_id` (CASCADE), unique together; `status` `ranked | disqualified | excluded`, `rank`, `total` (decimal 6,2), `reasons` (jsonb: text, and for requirements the quote, locator and field id), `requirements` (jsonb: the result per RFP requirement), `inputs` (jsonb: the values used, with extracted field ids).
- `evaluation_scores`: `result_id` (CASCADE), `criterion_key` (unique per result), `weight`, `score`, `weighted` (decimals), `explanation`, `flags` (jsonb).

### `decisions` (P1.10)
- `rfp_id` (unique: one decision per RFP), `outcome` `award | reject_all | rebid`, `selected_proposal_id` (awards only), `evaluation_id` and `recommended_proposal_id` (what it was based on; null when an RFP is closed without an up-to-date evaluation), `is_override`, `reason`, `decided_by`. No `updatedAt`: rows are never changed.
- All foreign keys are RESTRICT: what a decision refers to cannot be deleted.
- Check constraints (only in the migration): an award has a proposal and an evaluation, the other outcomes have no proposal; an override, `reject_all` and `rebid` have a reason of at least 20 characters. The tie and "check by hand" cases, which depend on the evaluation, are checked in `services/decisionService.js`.
- The RFP becomes `awarded`, or `cancelled` for the other two outcomes, in the same transaction.
- Lock order: the RFP first (a decision `FOR UPDATE`, a review `FOR SHARE`), then the proposal.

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
| `0008-proposals-documents.js` | `proposals`, `documents`, `email_replies.match_status` and `raw_storage_key`. Backfill: `sender_mismatch` from `ai_status`; one proposal per invitation with a matched reply; one `email_body` document per stored reply. Undo is refused while attachments, unmatched or raw emails, or reviewed proposals exist. |
| `0009-document-text.js` | `document_pages`; `documents.text_status`, `text_error`, `page_count`. Existing documents keep `text_status` null; the worker marks them `pending` and queues them when it starts. Undo is refused while any page exists. |
| `0010-proposal-extraction.js` | `proposal_extractions`, `extracted_fields`. Undo is refused while any extraction exists. |
| `0011-field-review.js` | `extracted_fields`: `ai_value`, `ai_unit`, `ai_verification`, `reviewed_by_user_id`, `reviewed_at`, `review_note`. Undo is refused once any field has been reviewed. |
| `0012-evaluations.js` | `evaluations`, `evaluation_results`, `evaluation_scores`. Undo is refused while any evaluation exists. |
| `0013-decisions.js` | `decisions`. Undo is refused while any decision exists. |
| `0014-vendor-management.js` | `vendors.is_active`, unique `lower(vendor_email)`, `rfp_invitations.sent_to_email` (+ backfill); drops `conversations` (the old vendor chat). Refused while two vendors' emails differ only in capitals, or a chat holds an email that is not a registered vendor. Undo is refused with an inactive vendor or an invitation sent to an earlier address. |

**Undo rules:** each `down` refuses when it would lose information that exists nowhere else. For 0005 that means:
- any row in requirements, criteria, `ai_calls` or `audit_logs`;
- any invitation with send details (a Message-ID, a token, an error, or `queued`/`failed`);
- any RFP with data the old columns cannot hold (creator, approval, budget, currency, deadline, open questions, or a status other than `draft`/`sent`).

**Objects only migrations can create:** Sequelize models cannot declare CHECK constraints or triggers. These are listed in `MIGRATION_ONLY_CONSTRAINTS` in `migrations.test.js`, which checks them separately.
