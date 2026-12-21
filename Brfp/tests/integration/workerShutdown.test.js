// The worker finishes the job it is running before it shuts down, instead of cutting it off.
// Real Redis (database 15, see integrationEnv.js); the job handler is a slow stand-in.
jest.mock('../../src/workers/replyAnalysis', () => ({
  processReplyJob: jest.fn(),
  handleFailedJob: jest.fn(),
}));

const { Queue } = require('bullmq');
const connection = require('../../src/config/redis');
const { processReplyJob } = require('../../src/workers/replyAnalysis');
const { createWorker } = require('../../src/workers/emailWorker');

let queue;

beforeAll(async () => {
  queue = new Queue('email-replies', { connection });
  await queue.obliterate({ force: true });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await connection.quit();
});

test('close() waits for the running job to complete', async () => {
  const events = [];
  let jobStarted;
  const started = new Promise((resolve) => (jobStarted = resolve));
  processReplyJob.mockImplementation(async () => {
    events.push('job started');
    jobStarted();
    await new Promise((r) => setTimeout(r, 500));
    events.push('job finished');
  });

  const worker = createWorker({ concurrency: 1 });
  await worker.waitUntilReady();
  const job = await queue.add('analyze', { reply_id: 1 });
  await started;

  await worker.close();
  events.push('worker closed');

  expect(events).toEqual(['job started', 'job finished', 'worker closed']);
  expect(await job.getState()).toBe('completed');
});
