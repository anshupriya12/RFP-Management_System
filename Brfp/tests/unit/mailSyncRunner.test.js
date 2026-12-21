// createSyncRunner: mailbox syncs never overlap, and a request during a sync is not lost.
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
jest.mock('../../src/models/EmailReply', () => ({}));
jest.mock('../../src/models/procurementRequest', () => ({}));
jest.mock('../../src/models/MailIngestState', () => ({}));
jest.mock('../../src/queue/replyJobs', () => ({}));

const logger = require('../../src/utils/logger');
const { createSyncRunner } = require('../../src/services/mailSync');

function controllableSync() {
  const calls = [];
  let running = 0;
  let maxConcurrent = 0;
  const sync = jest.fn(
    () =>
      new Promise((resolve) => {
        running++;
        maxConcurrent = Math.max(maxConcurrent, running);
        calls.push(() => {
          running--;
          resolve();
        });
      })
  );
  return { sync, finishNext: () => calls.shift()(), maxConcurrent: () => maxConcurrent };
}

const tick = () => new Promise((r) => setImmediate(r));

test('requests during a sync run exactly one more sync afterwards, never in parallel', async () => {
  const s = controllableSync();
  const runner = createSyncRunner(s.sync);

  runner.request();
  runner.request();
  runner.request();
  expect(s.sync).toHaveBeenCalledTimes(1);

  s.finishNext();
  await tick();
  expect(s.sync).toHaveBeenCalledTimes(2);

  s.finishNext();
  await runner.idle();
  expect(s.sync).toHaveBeenCalledTimes(2);
  expect(s.maxConcurrent()).toBe(1);
});

test('a failed sync is logged and the runner keeps working', async () => {
  const sync = jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce();
  const runner = createSyncRunner(sync);

  await runner.request();
  await runner.request();

  expect(sync).toHaveBeenCalledTimes(2);
  expect(logger.error).toHaveBeenCalledWith({ err: expect.any(Error) }, 'Mailbox sync failed; will retry');
});

test('idle() resolves at once when nothing is running', async () => {
  await expect(createSyncRunner(jest.fn()).idle()).resolves.toBeUndefined();
});
