// The AI gateway: the only place that talks to Gemini (docs/AI_PIPELINE.md).
//
// generate({ prompt, input, entity }) builds the request from a versioned prompt file, calls the
// model with a timeout, retries only what can succeed on a second try (429, 5xx, timeouts) with
// exponential backoff and full jitter, validates the JSON output with the prompt's Zod schema
// (one repair attempt), and records every attempt in ai_calls. Prompt, input and output text are
// never logged or stored: only ids, counts, tokens and timings.
const { GoogleGenAI } = require('@google/genai');
const { z } = require('zod');
const AiCall = require('../models/AiCall');
const { aiConfig } = require('./config');
const { AiError } = require('./errors');
const logger = require('../utils/logger').child({ module: 'ai' });

const BACKOFF_BASE_MS = 1000;
const BACKOFF_CAP_MS = 8000;

// Replaceable in tests, so retries run without real waiting.
const timing = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
};

// "Full jitter": a random wait between 0 and the exponential limit, so many callers that failed
// together (e.g. after an outage) do not all retry at the same moment.
function backoffMs(attempt) {
  return Math.floor(timing.random() * Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt));
}

let client = null;
function gemini(apiKey) {
  if (!apiKey) throw new AiError('not_configured', 'GEMINI_API_KEY is not set');
  if (!client) client = new GoogleGenAI({ apiKey });
  return client;
}

// Size and range limits are left out of the schema sent to Gemini: it enforces the schema while
// it writes, and every limit (e.g. "at most 500 characters" on each text) multiplies the states it
// must track, until it refuses the request with 400 "too many states for serving". The limits
// still apply: the answer is checked against the full Zod schema (and repaired once) below.
const LIMIT_KEYWORDS = new Set([
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);
// Maps whose keys are names (of properties or definitions), not keywords.
const NAME_MAPS = new Set(['properties', '$defs', 'definitions']);

function withoutLimits(node) {
  if (Array.isArray(node)) return node.map(withoutLimits);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (LIMIT_KEYWORDS.has(key)) continue;
    out[key] =
      NAME_MAPS.has(key) && value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, withoutLimits(sub)]))
        : withoutLimits(value);
  }
  return out;
}

// JSON Schema for Gemini's responseJsonSchema, generated from the prompt's Zod schema.
function jsonSchemaFor(schema) {
  const { $schema, ...jsonSchema } = z.toJSONSchema(schema); // eslint-disable-line no-unused-vars
  return withoutLimits(jsonSchema);
}

function classify(err, timedOut) {
  if (err instanceof AiError) return err;
  if (timedOut) return new AiError('timeout', 'The AI call timed out', { cause: err });
  const status = err?.status ?? err?.code;
  if (status === 429) return new AiError('rate_limited', 'The AI service is rate limiting', { cause: err });
  if (typeof status === 'number' && status >= 500) {
    return new AiError('provider_error', `The AI service failed (${status})`, { cause: err });
  }
  if (typeof status === 'number' && status >= 400) {
    return new AiError('bad_request', `The AI service rejected the request (${status})`, { cause: err });
  }
  // No HTTP status: network problems (DNS, connection reset) are worth another try.
  return new AiError('provider_error', 'The AI service could not be reached', { cause: err });
}

const textOf = (response) =>
  response?.text ?? response?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';

// Short, text-free description of why output did not match the schema (paths and messages only).
function describeIssues(error) {
  return error.issues
    .slice(0, 10)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

async function record(meta, fields) {
  const row = {
    purpose: meta.prompt.purpose,
    prompt_id: meta.prompt.id,
    prompt_version: meta.prompt.version,
    model: meta.model,
    entity_type: meta.entity?.type ?? null,
    entity_id: meta.entity?.id ?? null,
    ...fields,
  };
  logger.info(
    {
      promptId: row.prompt_id,
      promptVersion: row.prompt_version,
      model: row.model,
      status: row.status,
      errorCode: row.error_code,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      latencyMs: row.latency_ms,
      entityType: row.entity_type,
      entityId: row.entity_id,
    },
    'AI call'
  );
  try {
    return (await AiCall.create(row)).id;
  } catch (err) {
    // Losing a usage row must not lose the result the caller paid for.
    logger.error({ err }, 'Could not record AI call');
    return null;
  }
}

// One request to Gemini, with a timeout. Resolves with the text and usage, or throws an AiError
// (after recording the failed attempt).
async function callOnce(meta, request, cfg) {
  const controller = new AbortController();
  let timedOut = false;
  let timer;
  const started = Date.now();
  try {
    const response = await Promise.race([
      gemini(cfg.apiKey).models.generateContent({
        ...request,
        config: { ...request.config, abortSignal: controller.signal },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error('timeout'));
        }, cfg.timeoutMs);
      }),
    ]);
    return {
      text: textOf(response),
      latencyMs: Date.now() - started,
      inputTokens: response?.usageMetadata?.promptTokenCount ?? null,
      outputTokens: response?.usageMetadata?.candidatesTokenCount ?? null,
    };
  } catch (err) {
    const error = classify(err, timedOut);
    meta.callIds.push(
      await record(meta, {
        status: error.code === 'timeout' ? 'timeout' : 'error',
        error_code: error.code,
        latency_ms: Date.now() - started,
      })
    );
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// callOnce, retried on temporary failures.
async function callWithRetries(meta, request, cfg) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await callOnce(meta, request, cfg);
    } catch (err) {
      if (!err.retryable || attempt >= cfg.maxRetries) throw err;
      await timing.sleep(backoffMs(attempt));
    }
  }
}

// Returns { data, callIds, usage }: usage is the tokens of every answer, the rejected one before a
// repair included. `entity` ({ type, id }) links the ai_calls rows to a record; when
// the record does not exist yet, link them afterwards with linkCalls().
async function generate({ prompt, input, entity }) {
  const cfg = aiConfig();
  const built = prompt.build(input);
  const meta = { prompt, entity, model: cfg.model, callIds: [] };
  const tokens = { input_tokens: 0, output_tokens: 0 };

  const contents = [{ role: 'user', parts: [{ text: built.user }] }];
  const config = {
    systemInstruction: built.system,
    responseMimeType: 'application/json',
    responseJsonSchema: jsonSchemaFor(built.schema),
    ...(prompt.temperature !== undefined ? { temperature: prompt.temperature } : {}),
  };

  for (let repair = 0; repair <= 1; repair += 1) {
    const result = await callWithRetries(meta, { model: cfg.model, contents, config }, cfg);

    tokens.input_tokens += result.inputTokens ?? 0;
    tokens.output_tokens += result.outputTokens ?? 0;

    let issues;
    try {
      const parsed = built.schema.safeParse(JSON.parse(result.text));
      if (parsed.success) {
        meta.callIds.push(await record(meta, { status: 'ok', ...usage(result) }));
        return { data: parsed.data, callIds: meta.callIds.filter(Boolean), usage: tokens };
      }
      issues = describeIssues(parsed.error);
    } catch {
      issues = 'the answer was not valid JSON';
    }

    meta.callIds.push(await record(meta, { status: 'invalid_output', error_code: 'invalid_output', ...usage(result) }));
    // One repair: show the model its answer and what was wrong with it.
    contents.push(
      { role: 'model', parts: [{ text: result.text }] },
      {
        role: 'user',
        parts: [{ text: `Your answer did not match the required JSON schema (${issues}). Reply again with only JSON that matches it.` }],
      }
    );
  }

  throw new AiError('invalid_output', 'The AI returned output that does not match the schema');
}

function usage(result) {
  return {
    latency_ms: result.latencyMs,
    input_tokens: result.inputTokens,
    output_tokens: result.outputTokens,
  };
}

// Links ai_calls rows to the record they produced (e.g. an RFP created after the call).
async function linkCalls(callIds, entity) {
  if (!callIds?.length) return;
  await AiCall.update({ entity_type: entity.type, entity_id: entity.id }, { where: { id: callIds } });
}

module.exports = { generate, linkCalls, backoffMs, jsonSchemaFor, timing, AiError };
