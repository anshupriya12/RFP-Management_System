// The scoring job end to end against a real PostgreSQL database. Only Gemini is mocked.

const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

process.env.GEMINI_API_KEY = 'test-key';

const { sequelize } = require('../../src/config/db');
const AiCall = require('../../src/models/AiCall');
const { timing } = require('../../src/ai/client');

timing.sleep = async () => {}; // gateway retries without waiting
const { createRfp } = require('../../src/services/rfpService');
const EmailReply = require('../../src/models/EmailReply');
const { processReplyJob, handleFailedJob } = require('../../src/workers/replyAnalysis');

const aiAnswer = (score, reason) => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify({ score, reason }) }] } }],
});

let rfp;

// The schema is built by the migrations in tests/support/integrationGlobalSetup.js.

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  rfp = await createRfp({ userPrompt: '50 laptops, 16 GB RAM', templateFields: [], sections: { title: '50 laptops' } });
});

afterAll(async () => {
  await sequelize.close();
});

let replyCount = 0;
const createReply = (vendor_email, body) =>
  EmailReply.create({
    message_id: `${vendor_email}-${++replyCount}@test.example`,
    vendor_email,
    body,
    procurement_request_id: rfp.id,
  });

test('two replies to one RFP get two independent scores, including a 10', async () => {
  const first = await createReply('a@vendor.example', 'Full offer, all requirements met.');
  const second = await createReply('b@vendor.example', 'Only 8 GB RAM available.');

  mockGenerateContent
    .mockResolvedValueOnce(aiAnswer(10, 'Meets every requirement'))
    .mockResolvedValueOnce(aiAnswer(3, 'RAM requirement not met'));

  await processReplyJob({ id: 'a', data: { reply_id: first.id } });
  await processReplyJob({ id: 'b', data: { reply_id: second.id } });

  await first.reload();
  await second.reload();
  expect([first.ai_status, Number(first.ai_score), first.ai_reason]).toEqual([
    'completed', 10, 'Meets every requirement',
  ]);
  expect([second.ai_status, Number(second.ai_score), second.ai_reason]).toEqual([
    'completed', 3, 'RAM requirement not met',
  ]);
});

test('a job for an already scored reply does not call the AI again', async () => {
  const reply = await createReply('a@vendor.example', 'Offer');
  mockGenerateContent.mockResolvedValue(aiAnswer(7, 'Good'));

  await processReplyJob({ id: 'a', data: { reply_id: reply.id } });
  await processReplyJob({ id: 'a', data: { reply_id: reply.id } });

  expect(mockGenerateContent).toHaveBeenCalledTimes(1);
});

test('invalid AI output (also after the repair) fails the reply at once, never as a score', async () => {
  const reply = await createReply('a@vendor.example', 'Offer');
  mockGenerateContent.mockResolvedValue(aiAnswer(42, 'Out of range'));

  const job = { id: 'a', data: { reply_id: reply.id }, opts: { attempts: 3 } };
  const err = await processReplyJob(job).catch((e) => e);
  expect(err.name).toBe('UnrecoverableError'); // BullMQ makes no further attempts
  await handleFailedJob({ ...job, attemptsMade: 1 }, err);

  await reply.reload();
  expect(reply.ai_status).toBe('failed');
  expect(reply.ai_score).toBeNull();
  expect(mockGenerateContent).toHaveBeenCalledTimes(2); // the answer and one repair
});

test('a temporary outage is left to BullMQ, which tries the job again later', async () => {
  const reply = await createReply('a@vendor.example', 'Offer');
  mockGenerateContent
    .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }))
    .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }))
    .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }));

  const job = { id: 'a', data: { reply_id: reply.id }, opts: { attempts: 3 } };
  const err = await processReplyJob(job).catch((e) => e);
  expect(err).toMatchObject({ name: 'AiError', code: 'provider_error' });
  await handleFailedJob({ ...job, attemptsMade: 1 }, err);
  expect((await reply.reload()).ai_status).toBe('processing'); // not failed: attempts remain

  mockGenerateContent.mockResolvedValueOnce(aiAnswer(6, 'Fine'));
  await processReplyJob(job);
  expect((await reply.reload()).ai_status).toBe('completed');
});

test('every AI call is recorded and linked to the reply, with the prompt version', async () => {
  const reply = await createReply('a@vendor.example', 'Offer');
  mockGenerateContent.mockResolvedValueOnce({ ...aiAnswer(8, 'Good'), usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 40 } });

  await processReplyJob({ id: 'a', data: { reply_id: reply.id } });

  const calls = await AiCall.findAll({ raw: true });
  expect(calls).toEqual([
    expect.objectContaining({
      purpose: 'reply_score',
      prompt_id: 'score_reply',
      prompt_version: 'v1',
      model: 'gemini-3-flash-preview',
      status: 'ok',
      input_tokens: 900,
      output_tokens: 40,
      entity_type: 'email_reply',
      entity_id: reply.id,
    }),
  ]);
});
