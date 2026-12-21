// imapService: connecting, reconnecting, stopping, and the node-imap adapter. The IMAP
// connection is a fake; mailSync is mocked; timers are Jest's fake timers.
const { EventEmitter } = require('events');

jest.mock('imap', () => jest.fn());
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
// mailSync's own dependencies would open real database and Redis connections.
jest.mock('../../src/models/EmailReply', () => ({}));
jest.mock('../../src/models/procurementRequest', () => ({}));
jest.mock('../../src/models/MailIngestState', () => ({}));
jest.mock('../../src/queue/replyJobs', () => ({}));
jest.mock('../../src/services/mailSync', () => {
  const actual = jest.requireActual('../../src/services/mailSync');
  return { createSyncRunner: actual.createSyncRunner, syncMailbox: jest.fn(async () => ({})) };
});

const Imap = require('imap');
const { syncMailbox } = require('../../src/services/mailSync');
const { startImapListener, stopImapListener } = require('../../src/services/imapService');

// Fetch results: uid → raw bytes, delivered in chunks of `chunkSize` bytes.
class FakeConnection extends EventEmitter {
  constructor() {
    super();
    this.state = 'connecting';
    this.messages = new Map();
    this.chunkSize = 1;
    this.connect = jest.fn();
    this.end = jest.fn(() => {
      this.state = 'disconnected';
      setImmediate(() => this.emit('close'));
    });
    this.openBox = jest.fn((name, readOnly, cb) => cb(null, { name, uidvalidity: 7 }));
    this.search = jest.fn((criteria, cb) => cb(null, [...this.messages.keys()]));
    this.fetch = jest.fn((uid) => {
      const fetch = new EventEmitter();
      setImmediate(() => {
        const raw = this.messages.get(uid);
        if (raw) {
          const msg = new EventEmitter();
          const stream = new EventEmitter();
          fetch.emit('message', msg);
          msg.emit('body', stream);
          for (let i = 0; i < raw.length; i += this.chunkSize) stream.emit('data', raw.subarray(i, i + this.chunkSize));
          msg.emit('end');
        }
        fetch.emit('end');
      });
      return fetch;
    });
  }
  // What a successful login does.
  ready() {
    this.state = 'authenticated';
    this.emit('ready');
  }
}

let connections;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  connections = [];
  Imap.mockReset();
  Imap.mockImplementation(() => {
    const c = new FakeConnection();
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

    expect(Imap).toHaveBeenCalledTimes(2);
    expect(connections[1].connect).toHaveBeenCalled();
  });

  test('error, end and close from one broken connection cause exactly one reconnect', () => {
    startImapListener();
    const broken = connections[0];
    broken.emit('error', new Error('ECONNRESET'));
    broken.emit('end');
    broken.emit('close');

    jest.advanceTimersByTime(10 * 60_000);

    expect(Imap).toHaveBeenCalledTimes(2);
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

    expect(Imap).toHaveBeenCalledTimes(1);
  });

  test('an error or end while stopping does not start a new connection', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();

    const stopping = stopImapListener();
    connection.emit('error', new Error('socket hang up'));
    await stopping;
    jest.advanceTimersByTime(10 * 60_000);

    expect(connection.end).toHaveBeenCalledTimes(1);
    expect(Imap).toHaveBeenCalledTimes(1);
  });
});

describe('mailbox', () => {
  test('is opened read-only, so reading mail never marks it as read', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();

    expect(connection.openBox).toHaveBeenCalledWith('INBOX', true, expect.any(Function));
    expect(syncMailbox).toHaveBeenCalledTimes(1);
  });

  test('syncs on new mail and on a timer', async () => {
    startImapListener();
    const connection = connections[0];
    connection.ready();
    await flush();

    connection.emit('mail', 1);
    await flush();
    jest.advanceTimersByTime(60_000);
    await flush();

    expect(syncMailbox).toHaveBeenCalledTimes(3);
  });

  test('the adapter searches by UID or date, and fetches whole emails without marking them read', async () => {
    startImapListener();
    const connection = connections[0];
    // UTF-8 bytes delivered one at a time: every multi-byte character is split.
    const raw = Buffer.from('Subject: Préis\r\n\r\nPreis: 870 € – ₹ 72.000 – ü');
    connection.messages.set(5, raw);
    connection.ready();
    await flush();
    const mailbox = syncMailbox.mock.calls[0][0];

    expect(mailbox).toMatchObject({ name: 'INBOX', uidValidity: 7 });
    expect(await mailbox.search({ afterUid: 4 })).toEqual([5]);
    expect(connection.search).toHaveBeenLastCalledWith([['UID', '5:*']], expect.any(Function));
    const since = new Date('2026-12-01');
    await mailbox.search({ since });
    expect(connection.search).toHaveBeenLastCalledWith([['SINCE', since]], expect.any(Function));

    const fetched = await mailbox.fetchRaw(5);
    expect(fetched.equals(raw)).toBe(true);
    expect(connection.fetch).toHaveBeenCalledWith(5, { bodies: '', markSeen: false });
  });

  test('fetching a message that no longer exists returns an empty email', async () => {
    startImapListener();
    connections[0].ready();
    await flush();
    const mailbox = syncMailbox.mock.calls[0][0];

    expect((await mailbox.fetchRaw(99)).length).toBe(0);
  });
});
