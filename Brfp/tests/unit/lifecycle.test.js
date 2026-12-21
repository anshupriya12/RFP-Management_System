// runProcess: startup checks and the shutdown sequence, with the database, migrations and
// signals replaced by fakes, and exit() recorded instead of ending Jest.
const { EventEmitter } = require('events');

jest.mock('../../src/config/db', () => ({
  sequelize: { authenticate: jest.fn(), close: jest.fn() },
}));
jest.mock('../../src/db/migrator', () => {
  const pending = jest.fn();
  return { createMigrator: () => ({ pending }), pending };
});
jest.mock('../../src/models/index', () => ({}));
jest.mock('../../src/utils/logger', () => {
  const log = { info: jest.fn(), error: jest.fn(), fatal: jest.fn() };
  log.child = () => log;
  return log;
});

const { sequelize } = require('../../src/config/db');
const { pending } = require('../../src/db/migrator');
const logger = require('../../src/utils/logger');
const { runProcess } = require('../../src/process/lifecycle');

let signals;
let exit;
let closed;

const resource = (name, close = async () => {}) => ({
  name,
  close: jest.fn(async () => {
    await close();
    closed.push(name);
  }),
});

const run = (start, options = {}) => runProcess({ name: 'test', start, exit, signals, ...options });

beforeEach(() => {
  signals = new EventEmitter();
  exit = jest.fn();
  closed = [];
  sequelize.authenticate.mockResolvedValue();
  sequelize.close.mockImplementation(async () => closed.push('database'));
  pending.mockResolvedValue([]);
});

test('starts the role once the database is reachable and migrated', async () => {
  const start = jest.fn(async () => []);

  expect(await run(start).ready).toBe(true);

  expect(start).toHaveBeenCalledTimes(1);
  expect(exit).not.toHaveBeenCalled();
});

test('refuses to start with pending migrations', async () => {
  pending.mockResolvedValue([{ name: '0003-something.js' }]);
  const start = jest.fn();

  expect(await run(start).ready).toBe(false);

  expect(start).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledWith(1);
  expect(logger.fatal).toHaveBeenCalledWith(
    { pending: ['0003-something.js'] },
    expect.stringContaining('npm run db:migrate')
  );
});

test('exits with 1 when the role fails to start', async () => {
  sequelize.authenticate.mockRejectedValue(new Error('ECONNREFUSED'));
  const start = jest.fn();

  expect(await run(start).ready).toBe(false);

  expect(start).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledWith(1);
});

test.each(['SIGTERM', 'SIGINT'])('%s closes resources in order, then the database, and exits 0', async (signal) => {
  const { ready, shutdown } = run(async () => [resource('http server'), resource('redis')]);
  await ready;

  signals.emit(signal);
  await shutdown();

  expect(closed).toEqual(['http server', 'redis', 'database']);
  expect(exit).toHaveBeenCalledTimes(1);
  expect(exit).toHaveBeenCalledWith(0);
});

test('a second signal does not start a second shutdown', async () => {
  const worker = resource('worker');
  const { ready, shutdown } = run(async () => [worker]);
  await ready;

  signals.emit('SIGINT');
  signals.emit('SIGTERM');
  await shutdown();

  expect(worker.close).toHaveBeenCalledTimes(1);
  expect(exit).toHaveBeenCalledTimes(1);
});

test('a resource that fails to close does not stop the others; exit code is 1', async () => {
  const { ready, shutdown } = run(async () => [
    resource('imap', async () => {
      throw new Error('socket hang up');
    }),
    resource('redis'),
  ]);
  await ready;

  await shutdown('SIGTERM');

  expect(closed).toEqual(['redis', 'database']);
  expect(exit).toHaveBeenCalledWith(1);
});

test('a resource that never closes cannot keep the process alive', async () => {
  const { ready, shutdown } = run(async () => [resource('stuck', () => new Promise(() => {})), resource('redis')], {
    shutdownTimeoutMs: 50,
  });
  await ready;

  shutdown('SIGTERM'); // never finishes
  await new Promise((r) => setTimeout(r, 100));

  expect(exit).toHaveBeenCalledWith(1);
  expect(logger.error).toHaveBeenCalledWith({ stillOpen: ['stuck', 'redis', 'database'] }, 'Shutdown timed out');
});
