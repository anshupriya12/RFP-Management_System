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
| `score_reply@v1` | The reply worker (`workers/replyAnalysis.js` → `services/replyScoring.js`) | `{ score: 1–10, reason: non-empty }`, nothing else. A stopgap until deterministic evaluation (P1.9). |

A changed prompt is a **new file** (`draftRfp.v2.js`). Old versions stay, so every `ai_calls` row can be traced to the exact text that produced it.

## One `generate()` call
1. **Build:** the system instruction, the user message (untrusted text between delimiters), and `config.responseJsonSchema`, generated from the Zod schema with `z.toJSONSchema` (without `$schema`). It also sets `responseMimeType: application/json`.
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
- Query: `SELECT prompt_id, prompt_version, model FROM ai_calls WHERE entity_type = 'email_reply' AND entity_id = 42 AND status = 'ok'`.

## RFP drafting (P1.3)
1. `POST /rfps` stores the RFP (`ai_draft_status: pending`, default criteria) and queues a job. The request returns at once (202); the editor polls.
2. The job sends the buyer's request and, on a second draft, the previous draft and the buyer's answers, each between delimiters. The prompt says: **unknown → null and a question; never invent**.
3. Code then checks the output (`services/rfpContent.finalizeDraft`): every standard section is present, malformed currency or dates become null, and a question is **added by code** for any measurable requirement without a target, a missing budget or deadline, and an empty scope, deliverables or timeline section. This does not depend on the model asking.
4. `mergeDraft` applies it without overwriting the buyer: sections and requirements marked `source: user` are kept, filled values stay, answered or dismissed questions are kept and not asked again.
5. Failures follow the same rules as the reply worker below: a permanent AI error marks the draft `failed` at once; temporary ones are retried by BullMQ. The buyer can draft again, or fill the RFP in by hand.

The AI only drafts. Approval is a person's decision, checked by code (`services/rfpWorkflow.approvalProblems`) and written to `audit_logs`.

## Failures in the reply worker
| AI error | What happens |
|---|---|
| `timeout`, `rate_limited`, `provider_error` (after the gateway's own retries) | The job fails; BullMQ tries again later (3 attempts, exponential from 5 s). The reply stays `processing` until the last attempt, then becomes `failed`. |
| `invalid_output`, `bad_request`, `not_configured` | `UnrecoverableError`: no further attempts, and the reply becomes `failed` at once. |

The gateway's retries cover blips of a few seconds. BullMQ's cover longer outages without keeping a worker busy. The worker's BullMQ limiter allows `AI_RATE_LIMIT_PER_MINUTE` jobs per minute.

## Not yet
- **Skipping calls for unchanged input** (by content hash) arrives with documents (P1.6–P1.7).
- **The live API is not called in CI.** Gemini's acceptance of each generated JSON Schema is verified by hand when a prompt changes.
- **Evaluation datasets** (P1.12) measure accuracy.
