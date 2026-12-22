// The AI gateway (src/ai/client.js) with the Gemini SDK and the ai_calls table mocked.
const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({ models: { generateContent: mockGenerateContent } })),
}));
jest.mock('../../src/models/AiCall', () => {
  let nextId = 1;
  return { create: jest.fn(async () => ({ id: nextId++ })), update: jest.fn() };
});
jest.mock('../../src/utils/logger', () => {
  const pino = require('pino');
  const lines = [];
  const logger = pino({ level: 'debug' }, { write: (line) => lines.push(line) });
  logger.lines = lines;
  return logger;
});

const { z } = require('zod');
const AiCall = require('../../src/models/AiCall');
const logger = require('../../src/utils/logger');
const { generate, linkCalls, backoffMs, jsonSchemaFor, timing } = require('../../src/ai/client');
const { AiError } = require('../../src/ai/errors');

const SECRET = 'SECRET-TEXT-4b1d';
const prompt = {
  id: 'test_prompt',
  version: 'v3',
  purpose: 'test',
  temperature: 0.2,
  build: ({ text }) => ({
    system: 'Answer with a number.',
    user: `Input: ${text}`,
    schema: z.object({ answer: z.number().int() }).strict(),
  }),
};
const run = (extra = {}) => generate({ prompt, input: { text: SECRET }, entity: { type: 'thing', id: 7 }, ...extra });

const answer = (text, usage = { promptTokenCount: 11, candidatesTokenCount: 3 }) => ({ text, usageMetadata: usage });
const httpError = (status) => Object.assign(new Error(`HTTP ${status} ${SECRET}`), { status });
const rows = () => AiCall.create.mock.calls.map(([row]) => row);

let sleeps;
beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.GEMINI_MODEL;
  delete process.env.AI_MAX_RETRIES;
  delete process.env.AI_TIMEOUT_MS;
  mockGenerateContent.mockReset();
  AiCall.create.mockClear();
  logger.lines.length = 0;
  sleeps = [];
  timing.sleep = async (ms) => sleeps.push(ms);
  timing.random = () => 0.5;
});

test('sends the system instruction, the input and a JSON schema made from the Zod schema', async () => {
  mockGenerateContent.mockResolvedValue(answer('{"answer": 42}'));
  process.env.GEMINI_MODEL = 'gemini-test-model';

  await expect(run()).resolves.toEqual({
    data: { answer: 42 },
    callIds: [expect.any(Number)],
    usage: { input_tokens: 11, output_tokens: 3 },
  });

  const [request] = mockGenerateContent.mock.calls[0];
  expect(request.model).toBe('gemini-test-model');
  expect(request.contents).toEqual([{ role: 'user', parts: [{ text: `Input: ${SECRET}` }] }]);
  expect(request.config).toMatchObject({
    systemInstruction: 'Answer with a number.',
    responseMimeType: 'application/json',
    temperature: 0.2,
    responseJsonSchema: {
      type: 'object',
      properties: { answer: { type: 'integer' } },
      required: ['answer'],
      additionalProperties: false,
    },
  });
  expect(request.config.abortSignal).toBeInstanceOf(AbortSignal);
});

test('records one ai_calls row with prompt version, model, tokens and latency', async () => {
  mockGenerateContent.mockResolvedValue(answer('{"answer": 42}'));
  await run();

  expect(rows()).toEqual([
    {
      purpose: 'test',
      prompt_id: 'test_prompt',
      prompt_version: 'v3',
      model: 'gemini-3-flash-preview',
      entity_type: 'thing',
      entity_id: 7,
      status: 'ok',
      input_tokens: 11,
      output_tokens: 3,
      latency_ms: expect.any(Number),
    },
  ]);
});

test('retries 429 and 5xx with growing, jittered waits, one row per attempt', async () => {
  mockGenerateContent
    .mockRejectedValueOnce(httpError(429))
    .mockRejectedValueOnce(httpError(503))
    .mockResolvedValueOnce(answer('{"answer": 1}'));

  await expect(run()).resolves.toMatchObject({ data: { answer: 1 }, callIds: [1, 2, 3].map(() => expect.any(Number)) });
  expect(rows().map((r) => [r.status, r.error_code ?? null])).toEqual([
    ['error', 'rate_limited'],
    ['error', 'provider_error'],
    ['ok', null],
  ]);
  expect(sleeps).toEqual([500, 1000]); // random 0.5 × 1 s, then × 2 s
});

test('gives up after AI_MAX_RETRIES and reports a retryable error', async () => {
  process.env.AI_MAX_RETRIES = '1';
  mockGenerateContent.mockRejectedValue(httpError(500));

  const err = await run().catch((e) => e);
  expect(err).toBeInstanceOf(AiError);
  expect(err).toMatchObject({ code: 'provider_error', retryable: true });
  expect(mockGenerateContent).toHaveBeenCalledTimes(2);
});

test('does not retry a 400 (the same request would fail again)', async () => {
  mockGenerateContent.mockRejectedValue(httpError(400));

  const err = await run().catch((e) => e);
  expect(err).toMatchObject({ code: 'bad_request', retryable: false });
  expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

test('a call that takes too long is aborted, recorded as timeout, and retried', async () => {
  process.env.AI_TIMEOUT_MS = '20';
  let signal;
  mockGenerateContent
    .mockImplementationOnce((req) => {
      signal = req.config.abortSignal;
      return new Promise(() => {}); // never answers
    })
    .mockResolvedValueOnce(answer('{"answer": 5}'));

  await expect(run()).resolves.toMatchObject({ data: { answer: 5 } });
  expect(signal.aborted).toBe(true);
  expect(rows().map((r) => r.status)).toEqual(['timeout', 'ok']);
});

test('invalid output gets one repair attempt that includes what was wrong', async () => {
  mockGenerateContent
    .mockResolvedValueOnce(answer('{"answer": "forty-two"}'))
    .mockResolvedValueOnce(answer('{"answer": 42}'));

  await expect(run()).resolves.toMatchObject({ data: { answer: 42 } });

  const repair = mockGenerateContent.mock.calls[1][0].contents;
  expect(repair).toHaveLength(3);
  expect(repair[1]).toEqual({ role: 'model', parts: [{ text: '{"answer": "forty-two"}' }] });
  expect(repair[2].parts[0].text).toMatch(/did not match the required JSON schema \(answer: /);
  expect(rows().map((r) => r.status)).toEqual(['invalid_output', 'ok']);
});

test('invalid output twice is a permanent invalid_output error', async () => {
  mockGenerateContent.mockResolvedValue(answer(`not json ${SECRET}`));

  const err = await run().catch((e) => e);
  expect(err).toMatchObject({ code: 'invalid_output', retryable: false });
  expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  expect(rows().map((r) => r.status)).toEqual(['invalid_output', 'invalid_output']);
});

test('without GEMINI_API_KEY it fails clearly and permanently', async () => {
  delete process.env.GEMINI_API_KEY;
  const err = await run().catch((e) => e);
  expect(err).toMatchObject({ code: 'not_configured', retryable: false });
});

test('invalid settings fail loudly instead of becoming NaN', async () => {
  process.env.AI_TIMEOUT_MS = 'soon';
  await expect(run()).rejects.toThrow('AI_TIMEOUT_MS must be a whole number of at least 1 (got "soon")');
});

test('a failure to record usage does not lose the result', async () => {
  AiCall.create.mockRejectedValueOnce(new Error('db down'));
  mockGenerateContent.mockResolvedValue(answer('{"answer": 42}'));

  await expect(run()).resolves.toMatchObject({ data: { answer: 42 }, callIds: [] });
});

test('never logs or stores the prompt, the input, the output or provider error text', async () => {
  mockGenerateContent
    .mockRejectedValueOnce(httpError(503))
    .mockResolvedValueOnce(answer(`{"answer": "${SECRET}"}`))
    .mockResolvedValueOnce(answer('{"answer": 3}'));
  await run();

  expect(logger.lines.join('')).not.toContain(SECRET);
  expect(JSON.stringify(rows())).not.toContain(SECRET);
  expect(logger.lines.length).toBe(3); // one line per attempt
});

test('linkCalls attaches rows to a record created after the call', async () => {
  await linkCalls([4, 5], { type: 'procurement_request', id: 9 });
  expect(AiCall.update).toHaveBeenCalledWith(
    { entity_type: 'procurement_request', entity_id: 9 },
    { where: { id: [4, 5] } }
  );
});

test('backoff: full jitter under an exponential cap of 8 s', () => {
  timing.random = () => 0.999;
  expect([0, 1, 2, 3, 4, 10].map(backoffMs)).toEqual([999, 1998, 3996, 7992, 7992, 7992]);
  timing.random = () => 0;
  expect(backoffMs(3)).toBe(0);
});

test('jsonSchemaFor drops the $schema key Gemini does not expect', () => {
  expect(jsonSchemaFor(z.object({ a: z.string() }))).not.toHaveProperty('$schema');
});

describe('schema sent to Gemini has no size or range limits', () => {
  // Gemini refuses schemas with many limits ("too many states for serving", 400): they are left
  // out of the request and checked by the Zod schema instead.
  const LIMITS =
    /"(minLength|maxLength|minItems|maxItems|minimum|maximum|exclusiveMinimum|exclusiveMaximum)"\s*:/;

  test('limits are removed at every depth; types, enums and required fields stay', () => {
    const schema = z
      .object({
        code: z.string().length(3).nullable(),
        score: z.number().min(0).max(100),
        rows: z
          .array(z.object({ name: z.string().min(1).max(50), kind: z.enum(['a', 'b']) }).strict())
          .min(1)
          .max(20),
        maxLength: z.number().gt(0), // a property with a keyword's name is kept
      })
      .strict();

    const sent = jsonSchemaFor(schema);

    expect(sent.properties).toHaveProperty('maxLength', { type: 'number' });
    expect(sent.properties.code).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
    expect(sent.properties.score).toEqual({ type: 'number' });
    expect(sent.properties.rows).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['a', 'b'] } },
        required: ['name', 'kind'],
        additionalProperties: false,
      },
    });
    expect(sent.required).toEqual(['code', 'score', 'rows', 'maxLength']);
    expect(sent.additionalProperties).toBe(false);
  });

  test('every prompt the app uses sends a schema without limits', () => {
    const { draftRfp, scoreReply, extractProposal } = require('../../src/ai/prompts');
    const schemas = [
      draftRfp.build({ request: 'x' }).schema,
      scoreReply.build({ rfp: {}, reply: 'x' }).schema,
      extractProposal.build({
        rfp: {
          title: 't',
          requirements: [
            {
              label: 'R1',
              description: 'd',
              metric_key: null,
              comparator: null,
              target_value: null,
              unit: null,
            },
          ],
        },
        pages: [{ label: 'P1', source: 's', low_text: false, content: 'x' }],
      }).schema,
    ];
    for (const schema of schemas) {
      expect(JSON.stringify(z.toJSONSchema(schema))).toMatch(LIMITS); // the Zod schemas do have limits
      expect(JSON.stringify(jsonSchemaFor(schema))).not.toMatch(LIMITS);
    }
  });

  test('the limits are still enforced on the answer: a too-long value gets the repair attempt', async () => {
    const limited = {
      ...prompt,
      build: () => ({
        system: 's',
        user: 'u',
        schema: z.object({ code: z.string().max(3) }).strict(),
      }),
    };
    mockGenerateContent
      .mockResolvedValueOnce(answer('{"code": "TOO-LONG"}'))
      .mockResolvedValueOnce(answer('{"code": "EUR"}'));

    await expect(generate({ prompt: limited, input: {} })).resolves.toMatchObject({
      data: { code: 'EUR' },
    });

    expect(mockGenerateContent.mock.calls[0][0].config.responseJsonSchema.properties.code).toEqual({
      type: 'string',
    });
    expect(rows().map((r) => r.status)).toEqual(['invalid_output', 'ok']);
    expect(mockGenerateContent.mock.calls[1][0].contents.at(-1).parts[0].text).toMatch(/code: /);
  });
});
