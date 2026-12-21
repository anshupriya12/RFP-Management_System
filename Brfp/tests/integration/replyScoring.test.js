// The scoring job end to end against a real PostgreSQL database. Only Gemini is mocked.

const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

const { sequelize } = require('../../src/config/db');
const ProcurementRequest = require('../../src/models/procurementRequest');
const EmailReply = require('../../src/models/EmailReply');
const { processReplyJob, handleFailedJob } = require('../../src/workers/replyAnalysis');

const aiAnswer = (score, reason) => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify({ score, reason }) }] } }],
});

let rfp;

// The schema is built by the migrations in tests/support/integrationGlobalSetup.js.

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  rfp = await ProcurementRequest.create({
    user_prompt: '50 laptops, 16 GB RAM',
    template_fields: [],
    ai_response: { title: '50 laptops' },
  });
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

test('invalid AI output ends as failed after the last attempt, never as a score', async () => {
  const reply = await createReply('a@vendor.example', 'Offer');
  mockGenerateContent.mockResolvedValue(aiAnswer(42, 'Out of range'));

  const job = { id: 'a', data: { reply_id: reply.id }, opts: { attempts: 3 } };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const err = await processReplyJob(job).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    await handleFailedJob({ ...job, attemptsMade: attempt }, err);
    await reply.reload();
    expect(reply.ai_status).toBe(attempt < 3 ? 'processing' : 'failed');
  }
  expect(reply.ai_score).toBeNull();
});
