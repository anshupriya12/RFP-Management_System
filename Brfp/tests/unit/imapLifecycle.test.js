// startImapListener / stopImapListener: reconnecting after errors, and stopping for good on
// shutdown. The IMAP connection is a fake; timers are Jest's fake timers.
const { EventEmitter } = require('events');

jest.mock('imap', () => jest.fn());
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn() }));
jest.mock('../../src/models/EmailReply', () => ({ create: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findAll: jest.fn() }));

const Imap = require('imap');
const { startImapListener, stopImapListener } = require('../../src/services/imapService');

class FakeConnection extends EventEmitter {
  constructor() {
    super();
    this.state = 'connecting';
    this.connect = jest.fn();
    this.end = jest.fn(() => {
      this.state = 'disconnected';
      setImmediate(() => this.emit('close'));
    });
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
});

afterEach(async () => {
  await stopImapListener();
  jest.useRealTimers();
});

test('reconnects after a connection error', () => {
  startImapListener();
  connections[0].emit('error', new Error('ECONNREFUSED'));

  jest.advanceTimersByTime(60_000);

  expect(Imap).toHaveBeenCalledTimes(2);
  expect(connections[1].connect).toHaveBeenCalled();
});

test('stopping cancels a scheduled reconnect, so nothing connects again', async () => {
  startImapListener();
  connections[0].emit('error', new Error('ECONNREFUSED')); // a reconnect is now scheduled

  await stopImapListener();
  jest.advanceTimersByTime(10 * 60_000);

  expect(Imap).toHaveBeenCalledTimes(1);
});

test('an error or end while stopping does not start a new connection', async () => {
  startImapListener();
  const connection = connections[0];
  connection.state = 'authenticated';

  const stopping = stopImapListener();
  connection.emit('error', new Error('socket hang up')); // must not throw or reconnect
  await stopping;
  jest.advanceTimersByTime(10 * 60_000);

  expect(connection.end).toHaveBeenCalledTimes(1);
  expect(Imap).toHaveBeenCalledTimes(1);
});
