// imapService: connecting, reconnecting, stopping, and the imapflow adapter. The IMAP
// connection is a fake; mailSync is mocked; timers are Jest's fake timers.
const { EventEmitter } = require('events');

jest.mock('imapflow', () => ({ ImapFlow: jest.fn() }));
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
// mailSync's own dependencies would open real database and Redis connections.
jest.mock('../../src/models/procurementRequest', () => ({}));
jest.mock('../../src/models/MailIngestState', () => ({}));
jest.mock('../../src/services/ingest/ingestEmail', () => ({}));
jest.mock('../../src/services/mailSync', () => {
  const actual = jest.requireActual('../../src/services/mailSync');
  return { createSyncRunner: actual.createSyncRunner, syncMailbox: jest.fn(async () => ({})) };
});

const { ImapFlow } = require('imapflow');
const { syncMailbox } = require('../../src/services/mailSync');
const { startImapListener, stopImapListener } = require('../../src/services/imapService');

// Behaves like an imapflow client: connect() resolves when the test calls ready().
class FakeClient extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.usable = false;
    this.messages = new Map(); // uid → raw bytes
    this.connect = jest.fn(
      () =>
        new Promise((resolve, reject) => {
          this.ready = () => {
            this.usable = true;
            resolve();
          };
          this.refuse = reject;
        })
    );
    this.close = jest.fn(() => {
      this.usable = false;
      setImmediate(() => this.emit('close'));
    });
    this.logout = jest.fn(async () => {
      this.usable = false;
      setImmediate(() => this.emit('close'));
    });
    this.mailboxOpen = jest.fn(async (path) => ({ path, uidValidity: 7n }));
    this.search = jest.fn(async () => [...this.messages.keys()]);
    this.fetchOne = jest.fn(async (uid) => (this.messages.has(Number(uid)) ? { uid: Number(uid), source: this.messages.get(Number(uid)) } : false));
  }
}

let connections;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  connections = [];
  ImapFlow.mockReset();
  ImapFlow.mockImplementation((config) => {
    const c = new FakeClient(config);
    connections.push(c);
    return c;
  });
  syncMailbox.mockClear();
});

afterEach(async () => {
  await stopImapListener();
  jest.useRealTimers();
});

const flush = () => new Promise((r) => setImmediate(r));

describe('connection', () => {
  test('reconnects after a connection error', () => {
    startImapListener();
    connections[0].emit('error', new Error('ECONNREFUSED'));

    jest.advanceTimersByTime(60_000);

    expect(ImapFlow).toHaveBeenCalledTimes(2);
    expect(connections[1].connect).toHaveBeenCalled();
  });

  test('error and close from one broken connection cause exactly one reconnect', () => {
    startImapListener();
    const broken = connections[0];
    broken.emit('error', new Error('ECONNRESET'));
    broken.emit('close');

    jest.advanceTimersByTime(10 * 60_000);

    expect(ImapFlow).toHaveBeenCalledTimes(2);
  });

  test('a late error from an old connection does not crash the process', () => {
    startImapListener();
    const old = connections[0];
    old.emit('error', new Error('first'));

    // Without a listener this emit would throw (Node crashes on unhandled 'error').
    expect(() => old.emit('error', new Error('late'))).not.toThrow();
  });

  test('stopping cancels a scheduled reconnect, so nothing connects again', async () => {
    startImapListener();
    connections[0].emit('error', new Error('ECONNREFUSED'));

    await stopImapListener();
    jest.advanceTimersByTime(10 * 60_000);

    expect(ImapFlow).toHaveBeenCalledTimes(1);
  });

  test('a failed login reconnects later', async () => {
    startImapListener();
    connections[0].refuse(new Error('Invalid credentials'));
    await flush();
    jest.advanceTimersByTime(60_000);
    expect(ImapFlow).toHaveBeenCalledTimes(2);
  });

  test('an error while stopping does not start a new connection; the connection logs out', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();

    const stopping = stopImapListener();
    connection.emit('error', new Error('socket hang up'));
    await stopping;
    jest.advanceTimersByTime(10 * 60_000);

    expect(connection.logout).toHaveBeenCalledTimes(1);
    expect(ImapFlow).toHaveBeenCalledTimes(1);
  });

  test('certificates are verified and imapflow does not write its own protocol log', () => {
    startImapListener();
    expect(connections[0].config).toMatchObject({ secure: true, logger: false });
    expect(connections[0].config.tls?.rejectUnauthorized).not.toBe(false);
  });
});

describe('mailbox', () => {
  test('is opened read-only, so reading mail never marks it as read', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();

    expect(connection.mailboxOpen).toHaveBeenCalledWith('INBOX', { readOnly: true });
    expect(syncMailbox).toHaveBeenCalledTimes(1);
  });

  test('syncs on new mail and on a timer', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();

    connection.emit('exists', { path: 'INBOX', count: 2, prevCount: 1 });
    await flush();
    jest.advanceTimersByTime(60_000);
    await flush();

    expect(syncMailbox).toHaveBeenCalledTimes(3);
  });

  test('the adapter searches by UID or date and fetches whole emails, by UID', async () => {
    startImapListener();
    const connection = connections[0];
    const raw = Buffer.from('Subject: Préis\r\n\r\nPreis: 870 € – ₹ 72.000 – ü');
    connection.messages.set(5, raw);
    connection.ready();
    await flush();
    const mailbox = syncMailbox.mock.calls[0][0];

    expect(mailbox).toMatchObject({ name: 'INBOX', uidValidity: 7 });
    expect(await mailbox.search({ afterUid: 4 })).toEqual([5]);
    expect(connection.search).toHaveBeenLastCalledWith({ uid: '5:*' }, { uid: true });
    const since = new Date('2026-12-01');
    await mailbox.search({ since });
    expect(connection.search).toHaveBeenLastCalledWith({ since }, { uid: true });

    const fetched = await mailbox.fetchRaw(5);
    expect(fetched.equals(raw)).toBe(true);
    expect(connection.fetchOne).toHaveBeenCalledWith('5', { source: true }, { uid: true });
  });

  test('a search with no result, and a message that no longer exists, give empty answers', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();
    const mailbox = syncMailbox.mock.calls[0][0];
    connection.search.mockResolvedValueOnce(false);

    expect(await mailbox.search({ afterUid: 1 })).toEqual([]);
    expect((await mailbox.fetchRaw(99)).length).toBe(0);
  });

  test('a mailbox that cannot be opened reconnects later', async () => {
    startImapListener();
    connections[0].mailboxOpen.mockRejectedValueOnce(new Error('Mailbox does not exist'));
    connections[0].ready();
    await flush();
    jest.advanceTimersByTime(60_000);

    expect(syncMailbox).not.toHaveBeenCalled();
    expect(ImapFlow).toHaveBeenCalledTimes(2);
  });
});
