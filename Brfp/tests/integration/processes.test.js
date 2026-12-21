// The three backend processes, started for real against the test database and Redis:
// each starts, does only its own job, refuses to run with pending migrations, and shuts down
// cleanly on SIGTERM. Needs `docker compose up -d` (PostgreSQL and Redis).
const { Client } = require('pg');
const cfg = require('../support/testDbConfig');
const { startProcess } = require('../support/processRunner');

jest.setTimeout(40000);

const BASE_ENV = {
  GEMINI_API_KEY: 'placeholder-not-a-real-key',
  // Nothing listens on port 1: mail ingestion gets "connection refused" and keeps retrying,
  // which is exactly the state shutdown must be able to interrupt.
  IMAP_HOST: '127.0.0.1',
  IMAP_PORT: '1',
  PORT: '0', // any free port
};

const running = [];
const start = (entry, env) => {
  const p = startProcess(entry, { ...BASE_ENV, ...env });
  running.push(p);
  return p;
};

afterEach(() => {
  // A failed test must not leave a process behind.
  for (const p of running.splice(0)) if (p.child.exitCode === null) p.child.kill();
});

const messages = (p) => p.logs.map((l) => l.msg);

describe('api', () => {
  test('serves HTTP, runs no worker or mailbox listener, and stops cleanly', async () => {
    const api = start('api.js');
    const { port } = await api.waitForLog((l) => l.msg === 'API server listening');
    await api.waitForLog((l) => l.msg === 'Ready');

    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);

    const modules = await api.loadedModules();
    expect(modules).toContain('app.js');
    expect(modules).not.toContain('workers/emailWorker.js');
    expect(modules).not.toContain('services/imapService.js');
    expect(modules).not.toContain('config/redis.js');

    expect(await api.stop()).toEqual({ code: 0, signal: null });
    expect(messages(api)).toEqual(expect.arrayContaining(['Shutting down', 'Stopped']));
  });

  test('src/server.js still starts the API only', async () => {
    const api = start('server.js');
    await api.waitForLog((l) => l.msg === 'Ready');

    expect(await api.loadedModules()).not.toContain('services/imapService.js');
    expect((await api.stop()).code).toBe(0);
  });

  (process.platform === 'win32' ? test.skip : test)(
    'stops cleanly on a real SIGTERM from the operating system (Linux/CI only)',
    async () => {
      const api = start('api.js');
      await api.waitForLog((l) => l.msg === 'Ready');

      expect(await api.stop({ realSignal: true })).toEqual({ code: 0, signal: null });
      expect(messages(api)).toContain('Stopped');
    }
  );
});

describe('worker', () => {
  test('connects to Redis, waits for jobs, and stops cleanly', async () => {
    const worker = start('worker.js');
    await worker.waitForLog((l) => l.msg === 'Ready');

    const modules = await worker.loadedModules();
    expect(modules).toContain('workers/emailWorker.js');
    expect(modules).not.toContain('app.js');
    expect(modules).not.toContain('services/imapService.js');

    expect(await worker.stop()).toEqual({ code: 0, signal: null });
    expect(messages(worker)).toContain('Stopped');
  });

  test('refuses to start while migrations are pending', async () => {
    const EMPTY_DB = 'rfp_proc_empty_test';
    const admin = new Client({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.adminDatabase });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${EMPTY_DB}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${EMPTY_DB}"`);
    await admin.end();

    const worker = start('worker.js', { DB_NAME: EMPTY_DB });

    expect((await worker.exited).code).toBe(1);
    expect(worker.logs).toContainEqual(
      expect.objectContaining({ level: 60, msg: expect.stringContaining('pending migration(s): run "npm run db:migrate"') })
    );
    expect(messages(worker)).not.toContain('Ready');
  });
});

describe('mail ingestion', () => {
  test('keeps retrying an unreachable mailbox, and SIGTERM still stops it at once', async () => {
    const mail = start('mailIngest.js');
    await mail.waitForLog((l) => l.msg === 'Ready');
    await mail.waitForLog((l) => l.msg === 'IMAP error'); // a reconnect is now scheduled

    const modules = await mail.loadedModules();
    expect(modules).toContain('services/imapService.js');
    expect(modules).not.toContain('app.js');
    expect(modules).not.toContain('workers/emailWorker.js');

    const startedAt = Date.now();
    expect(await mail.stop()).toEqual({ code: 0, signal: null });
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(messages(mail)).toContain('Stopped');
  });
});
