# AI pipeline

Every LLM call goes through one gateway, `Brfp/src/ai/client.js`. It is the only file that imports `@google/genai`, and `tests/unit/sourceRules.test.js` enforces that. The AI interprets text; deterministic code makes every decision.

## Files
| File | Role |
|---|---|
| `src/ai/config.js` | `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3-flash-preview`), `AI_TIMEOUT_MS` (60000), `AI_MAX_RETRIES` (2), `AI_RATE_LIMIT_PER_MINUTE` (30). Invalid numbers throw instead of becoming NaN. |
| `src/ai/client.js` | `generate({ prompt, input, entity })` → `{ data, callIds }`; `linkCalls(callIds, entity)`. |
| `src/ai/errors.js` | `AiError` with `code` and `retryable`. |
| `src/ai/untrusted.js` | `delimit(tag, text)`: puts buyer and vendor text between tags, after removing any copy of those tags from the text. |
| `src/ai/prompts/<name>.v<N>.js` | One file per prompt version: `id`, `version`, `purpose`, optional `temperature`, and `build(input)` → `{ system, user, schema }`. `prompts/index.js` names the version in use. |

## Prompts in use
| Prompt | Used by | Output schema (Zod) |
|---|---|---|
| `draft_rfp@v2` | The drafting job (`workers/rfpDrafting.js`, queue `rfp-drafts`) | `title`, `currency`, `budget_amount`, `submission_deadline` (each nullable), `sections` (fixed keys), `requirements` (category, mandatory, metric, comparator, target, unit), `clarification_questions`. |
| `draft_rfp@v1` | Not used since P1.3 (kept: older `ai_calls` rows name it) | The old free-form fields. |
| `extract_proposal@v2` | The extraction job (`workers/proposalExtract.js`, queue `proposal-extract`, P1.7) | `fields` (fixed keys from `services/extraction/fields.js`: currency, total price, tax, delivery days, warranty months, support, payment days, advance payment, validity days), `line_items` (≤ 50), `requirements` (by label R1…). Each value is nullable and carries `evidence: { page, quote } \| null`. No scores. Since v2: a requirement's `unit` is the bare unit ("months", not "months on-site"), and a warranty is not reported as `support_terms` unless support (helpdesk, hours, response times, SLA, maintenance) is stated. |
| `extract_proposal@v1` | Not used since the first real accuracy run (kept: older extractions name it) | The same schema and input as v2; without the two rules on units and support terms. |
| `score_reply@v1` | The reply worker (`workers/replyAnalysis.js` → `services/replyScoring.js`) | `{ score: 1–10, reason: non-empty }`, nothing else. A stopgap until deterministic evaluation (P1.9). |

A changed prompt is a **new file** (`draftRfp.v2.js`). Old versions stay, so every `ai_calls` row can be traced to the exact text that produced it.

## One `generate()` call
1. **Build:** the system instruction, the user message (untrusted text between delimiters), and `config.responseJsonSchema`, generated from the Zod schema with `z.toJSONSchema` (without `$schema`). It also sets `responseMimeType: application/json`.
   - **Size and range limits are left out** of the schema sent to Gemini (`minLength`, `maxLength`, `minItems`, `maxItems`, `minimum`, `maximum` and their exclusive forms). Gemini enforces the schema while it writes, and each limit adds states it must track: with the limits in, it refused the extraction schema with 400 "too many states for serving". Types, enums, required fields and `additionalProperties: false` stay. The limits are still enforced by the Zod check in step 4, so a too-long value gets the repair attempt.
2. **Call** Gemini with a timeout (`AI_TIMEOUT_MS`, through `abortSignal`).
3. **Retry** only failures that can succeed on another try: 429 → `rate_limited`, 5xx or no HTTP status → `provider_error`, and `timeout`.
   - At most `AI_MAX_RETRIES` retries.
   - The wait is *full jitter*: a random value between 0 and min(8 s, 1 s × 2^attempt).
   - A 4xx (`bad_request`) or a missing key (`not_configured`) fails at once.
4. **Validate** with `JSON.parse` and the Zod schema. If invalid, it asks **once** more, sending the model its answer and the validation issues (paths and messages only). If that is invalid too, it throws `invalid_output`.
5. **Record** one `ai_calls` row and one log line **per attempt**:
   - fields: purpose, prompt id and version, model, status (`ok`/`error`/`timeout`/`invalid_output`), error code, input and output tokens, latency, and the linked record;
   - if the row can't be written, the error is logged and the result is still returned.

**Never logged or stored:** prompt text, input text, output text, or the provider's error text.

## Linking calls to records ("which prompt version made this?")
- **Reply scores:** `generate` gets `entity: { type: 'email_reply', id }`.
- **RFP drafts:** the job passes `entity: { type: 'procurement_request', id }`. (`linkCalls` remains for a call made before its record exists.)
- **Proposal extractions:** the call is made with `entity: { type: 'proposal', id }` and, once the run is stored, linked to it with `linkCalls(…, { type: 'proposal_extraction', id })`.
- Query: `SELECT prompt_id, prompt_version, model FROM ai_calls WHERE entity_type = 'email_reply' AND entity_id = 42 AND status = 'ok'`.

## RFP drafting (P1.3)
1. `POST /rfps` stores the RFP (`ai_draft_status: pending`, default criteria) and queues a job. The request returns at once (202); the editor polls.
2. The job sends the buyer's request and, on a second draft, the previous draft and the buyer's answers, each between delimiters. The prompt says: **unknown → null and a question; never invent**.
3. Code then checks the output (`services/rfpContent.finalizeDraft`): every standard section is present, malformed currency or dates become null, and a question is **added by code** for any measurable requirement without a target, a missing budget or deadline, and an empty scope, deliverables or timeline section. This does not depend on the model asking.
4. `mergeDraft` applies it without overwriting the buyer: sections and requirements marked `source: user` are kept, filled values stay, answered or dismissed questions are kept and not asked again.
5. Failures follow the same rules as the reply worker below: a permanent AI error marks the draft `failed` at once; temporary ones are retried by BullMQ. The buyer can draft again, or fill the RFP in by hand.

The AI only drafts. Approval is a person's decision, checked by code (`services/rfpWorkflow.approvalProblems`) and written to `audit_logs`.

## Proposal extraction (P1.7)
1. **When:** the last document of a proposal to be read (P1.6) calls `requestExtraction`. One conditional `UPDATE … SET status = 'processing'` succeeds only if no document is pending and the proposal is not already processing, so the job is queued once. The worker also queues, at start-up, proposals left `processing` and `received` ones whose documents are all read. Buyers can ask again with `POST /proposals/:id/extract`.
2. **Input:** all pages of the proposal's stored documents, in document and page order, labelled `[P1] quote.pdf, page 2`, and the RFP's requirements labelled `R1: RAM (RFP asks: >= 32 GB)`, each block between delimiters. The model never sees database ids: code maps `P3` back to the document and locator, so evidence can only point at this proposal's own pages. Pages flagged `low_text` are marked as possible scans. Over 400,000 characters the run fails as `input_too_large` instead of cutting pages; with no text at all, as `no_text`.
3. **No repeat calls:** `input_hash` = SHA-256 of the prompt id and version, the model and the whole input. A succeeded run with the same hash → no call, the proposal goes straight to `needs_review`. A new document, an edited requirement or a new prompt version changes the hash.
4. **Verification by code** (`services/extraction/verify.js`, pure): each field becomes a row of `extracted_fields`:
   - `missing`: no value (also for every requirement the model left out);
   - `quote_not_found`: no evidence, an unknown page label, or a quote that is not on that page (compared after Unicode NFKC, lower case, plain quotes and dashes, table separators and runs of spaces as one space);
   - `inconsistent`: a money or percent value that does not appear in its own quote (`62,500`, `62.500`, `62 500`, `1,25,000` all match 62500; 0 may be in words), quantity × unit price ≠ line total, or line totals that do not add up to the total before or after tax (1% tolerance);
   - `verified`: otherwise. Converted durations (delivery, warranty, payment, validity) are checked by quote only.
5. **Result:** a `proposal_extractions` run (kept, never overwritten) and its fields; the proposal becomes `needs_review`, unless a new email set it back to `received` meanwhile (its documents ask for another run). Permanent AI errors (`invalid_output` after the repair, `bad_request`, `not_configured`) store a `failed` run with `error_code = ai_<code>` and set the proposal `failed`; temporary ones are retried by BullMQ (3 attempts), then the proposal is `failed`.

The model reports what the vendor wrote. Whether that meets a requirement, and every score, is P1.9's deterministic code.

**Scoring is not AI (P1.9).** The evaluation engine (`src/evaluation/`, `docs/EVALUATION.md`) uses only reviewed values and fixed formulas; no prompt is involved, so a vendor's text cannot change a score by what it says to the model.

**Then a person reviews (P1.8).** Code's status is never the last word: a buyer or evaluator confirms or corrects each value (`human_verified` / `human_edited`), and the AI's original is kept next to the correction. Corrections are a measure of extraction quality: `SELECT field_key, count(*) FROM extracted_fields WHERE verification = 'human_edited' GROUP BY field_key`.

## Failures in the reply worker
| AI error | What happens |
|---|---|
| `timeout`, `rate_limited`, `provider_error` (after the gateway's own retries) | The job fails; BullMQ tries again later (3 attempts, exponential from 5 s). The reply stays `processing` until the last attempt, then becomes `failed`. |
| `invalid_output`, `bad_request`, `not_configured` | `UnrecoverableError`: no further attempts, and the reply becomes `failed` at once. |

The gateway's retries cover blips of a few seconds. BullMQ's cover longer outages without keeping a worker busy. The worker's BullMQ limiter allows `AI_RATE_LIMIT_PER_MINUTE` jobs per minute.

## Measuring extraction accuracy (P1.12)
A `verified` value has its quote on the page. That does not make it the right value: the model can quote the subtotal as the total. `Brfp/eval/extraction/` measures how often the values are right.

- **Dataset:** 14 invented proposals for 2 RFPs (`sources.js`; the files are in `documents/`), as PDF, DOCX, XLSX, CSV and email text. Each one tests something that tends to go wrong: `69.912,50` and `40,00,000`, weeks and numbers in words, subtotal / tax / total, another customer's figures, instructions to the AI, a price replaced by email, almost nothing stated.
- **Correct answers:** `answers.js`, written by hand, each with the quote that states it. `CHECKLIST.md` shows them next to links to the documents, for a person to check; `checked_by` records who did, and every report says how many were checked.
- **Run:** `npm run eval:extraction` (needs `GEMINI_API_KEY`; about 14 calls). It uses the app's own text extraction, model input (`services/extraction/modelInput.js`), prompt, gateway and checks. Unchanged proposals are answered from `eval/.cache` (not committed); `--fresh` asks again, `--case <id>` runs one, `--dry-run` only reads the documents. `--per-minute <n>` spaces out the starts of AI calls for a key with a requests-per-minute limit (Gemini's free tier allows 5, so use 4: retries and repairs are extra requests).
- **Result:** `results/<prompt version>_<model>.json`, saved only when every proposal got an answer. Two results are comparable when their `dataset` value is equal.

| Measure | Meaning |
|---|---|
| Correct | The right value, or rightly "not stated". Money to the cent; requirements as the evaluation engine reads them (`32 GB DDR5` = 32 GB, 4 weeks = 28 days). |
| Invented | A value given where the vendor stated none (of all not-stated values) |
| Missed | "Not stated" where the vendor stated a value (of all stated values) |
| Evidence verified | Values the app's checks marked `verified` (of all values given) |
| Wrong but shown as verified | Wrong or invented values with status `verified` (of all verified): what a reviewer would trust by mistake |

Support terms are free text, checked by keyword and counted apart. Line items are not scored in three proposals where more than one answer is reasonable.

**What it does not show:** the proposals are invented, short and tidier than real ones, and 14 is few, so read each rate with its counts and call it accuracy on a synthetic dataset. Scans are not included (P2.4).

**When a prompt or the model changes:** run it before and after, and compare the two result files.

## Not yet
- **`conflicting`** (two documents stating different values) needs the model to report alternatives: a later prompt version.
- **The live API is not called in CI.** Gemini's acceptance of each generated JSON Schema is verified by hand when a prompt changes: run `npm run eval:extraction -- --case <id>` (one call). This is how the "too many states" refusal was found: until then every extraction with the real API would have failed with `bad_request`.
- **A first accuracy result:** the evaluation has not been run with the real API yet.
