// Worker job handlers with the database and the analyzer mocked.

jest.mock('../../src/models/EmailReply', () => ({ findByPk: jest.fn(), update: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findByPk: jest.fn() }));
jest.mock('../../src/services/replyScoring', () => ({ scoreReplyWithAI: jest.fn() }));

const { Op } = require('sequelize');
const EmailReply = require('../../src/models/EmailReply');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { scoreReplyWithAI: analyzeWithAI } = require('../../src/services/replyScoring');
const { AiError } = require('../../src/ai/errors');
const { processReplyJob, handleFailedJob } = require('../../src/workers/replyAnalysis');

function makeReply(fields) {
  const reply = { id: 5, body: 'Reply five', procurement_request_id: 1, ai_status: 'pending', ...fields };
  reply.update = jest.fn(async (changes) => Object.assign(reply, changes));
  return reply;
}

const job = (data, extra = {}) => ({ id: `reply-${data.reply_id}`, data, ...extra });

beforeEach(() => {
  ProcurementRequest.findByPk.mockResolvedValue({ id: 1, sections: { title: '50 laptops' } });
  analyzeWithAI.mockResolvedValue({ score: 8, reason: 'ok' });
});

describe('processReplyJob', () => {
  test('scores the reply named in the job, not the latest reply of the RFP', async () => {
    const reply = makeReply();
    EmailReply.findByPk.mockResolvedValue(reply);

    await processReplyJob(job({ reply_id: 5, proc_id: 1 }));

    expect(EmailReply.findByPk).toHaveBeenCalledWith(5);
    expect(ProcurementRequest.findByPk).toHaveBeenCalledWith(1);
    expect(analyzeWithAI).toHaveBeenCalledWith(expect.objectContaining({ id: 5, body: 'Reply five' }), { title: '50 laptops' });
  });

  test('marks the reply as processing before calling the AI', async () => {
    const reply = makeReply();
    EmailReply.findByPk.mockResolvedValue(reply);
    analyzeWithAI.mockImplementation(async () => {
      expect(reply.ai_status).toBe('processing');
      return { score: 8, reason: 'ok' };
    });

    await processReplyJob(job({ reply_id: 5 }));
    expect(analyzeWithAI).toHaveBeenCalledTimes(1);
  });

  test('is idempotent: a reply that is already scored is not scored again', async () => {
    EmailReply.findByPk.mockResolvedValue(makeReply({ ai_status: 'completed' }));

    await expect(processReplyJob(job({ reply_id: 5 }))).resolves.toEqual({
      skipped: 'already_completed',
    });
    expect(analyzeWithAI).not.toHaveBeenCalled();
  });

  test('finishes without retrying when the reply no longer exists', async () => {
    EmailReply.findByPk.mockResolvedValue(null);
    await expect(processReplyJob(job({ reply_id: 99 }))).resolves.toEqual({
      skipped: 'reply_not_found',
    });
    expect(analyzeWithAI).not.toHaveBeenCalled();
  });

  test('marks the reply failed when its procurement request is missing', async () => {
    const reply = makeReply();
    EmailReply.findByPk.mockResolvedValue(reply);
    ProcurementRequest.findByPk.mockResolvedValue(null);

    await processReplyJob(job({ reply_id: 5 }));
    expect(reply.update).toHaveBeenCalledWith({ ai_status: 'failed' });
    expect(analyzeWithAI).not.toHaveBeenCalled();
  });

  test('skips old jobs that carry only proc_id', async () => {
    await expect(processReplyJob({ id: '1', data: { proc_id: 1 } })).resolves.toEqual({
      skipped: 'no_reply_id',
    });
    expect(EmailReply.findByPk).not.toHaveBeenCalled();
  });

  test('a temporary AI failure propagates, so BullMQ tries the job again later', async () => {
    EmailReply.findByPk.mockResolvedValue(makeReply());
    analyzeWithAI.mockRejectedValue(new AiError('rate_limited', 'The AI service is rate limiting'));

    const err = await processReplyJob(job({ reply_id: 5 })).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
  });

  test('a permanent AI failure (invalid output) ends the job without more attempts', async () => {
    EmailReply.findByPk.mockResolvedValue(makeReply());
    analyzeWithAI.mockRejectedValue(new AiError('invalid_output', 'Output does not match the schema'));

    const err = await processReplyJob(job({ reply_id: 5 })).catch((e) => e);
    expect(err.name).toBe('UnrecoverableError');
    expect(err.message).toBe('AI invalid_output');
  });
});

describe('handleFailedJob', () => {
  const failed = (attemptsMade) =>
    job({ reply_id: 5 }, { attemptsMade, opts: { attempts: 3 } });

  test('does nothing while retries remain', async () => {
    await handleFailedJob(failed(2), new Error('boom'));
    expect(EmailReply.update).not.toHaveBeenCalled();
  });

  test('marks the reply failed after the last attempt, unless it completed', async () => {
    await handleFailedJob(failed(3), new Error('boom'));
    expect(EmailReply.update).toHaveBeenCalledWith(
      { ai_status: 'failed' },
      { where: { id: 5, ai_status: { [Op.ne]: 'completed' } } }
    );
  });

  test('an UnrecoverableError marks the reply failed even with attempts left', async () => {
    const { UnrecoverableError } = require('bullmq');
    await handleFailedJob(failed(1), new UnrecoverableError('AI invalid_output'));
    expect(EmailReply.update).toHaveBeenCalledWith(
      { ai_status: 'failed' },
      { where: { id: 5, ai_status: { [Op.ne]: 'completed' } } }
    );
  });

  test('copes with BullMQ passing no job', async () => {
    await expect(handleFailedJob(undefined, new Error('boom'))).resolves.toBeUndefined();
  });
});
