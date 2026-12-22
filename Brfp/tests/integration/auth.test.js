// Authentication and roles against the real database and session store (PostgreSQL).
// SMTP is mocked (nothing here sends); the logger writes to memory so tests can check what is logged.
jest.mock('../../src/services/mailService', () => jest.fn());
jest.mock('../../src/utils/logger', () => {
  const pino = require('pino');
  const lines = [];
  const logger = pino({ level: 'debug' }, { write: (line) => lines.push(line) });
  logger.lines = lines;
  return logger;
});

const request = require('supertest');
const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const Session = require('../../src/models/Session');
const User = require('../../src/models/User');
const logger = require('../../src/utils/logger');
const { loginAs, PASSWORD } = require('../support/integrationAuth');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const login = (email, password = PASSWORD) => request(app).post('/api/v1/auth/login').set(XHR).send({ email, password });
const withoutRequestId = ({ requestId, ...body }) => body;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  logger.lines.length = 0;
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

describe('login', () => {
  test('sets an httpOnly, SameSite=Lax session cookie and returns the user without the password hash', async () => {
    await loginAs(app, 'buyer'); // creates the user
    const res = await login('buyer@test.example');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      id: 1,
      email: 'buyer@test.example',
      name: 'buyer',
      role: 'buyer',
      active: true,
      last_login_at: expect.any(String),
    });
    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toMatch(/^rfp\.sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(await Session.count()).toBe(2); // one per login
  });

  test('accepts the email in any case', async () => {
    await loginAs(app, 'buyer');
    expect((await login('  BUYER@Test.Example ')).status).toBe(200);
  });

  test('gives the same answer for a wrong password, an unknown email and a deactivated account', async () => {
    await loginAs(app, 'buyer');
    await loginAs(app, 'evaluator');
    await User.update({ active: false }, { where: { email: 'evaluator@test.example' } });

    const answers = await Promise.all([
      login('buyer@test.example', 'wrong password!'),
      login('nobody@test.example'),
      login('evaluator@test.example'),
    ]);

    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    const bodies = answers.map((r) => withoutRequestId(r.body));
    expect(bodies[0]).toEqual({ success: false, message: 'Email or password is incorrect', code: 'INVALID_CREDENTIALS' });
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
  });

  test('a new session id at every login (no session fixation)', async () => {
    await loginAs(app, 'buyer');
    const first = (await login('buyer@test.example')).headers['set-cookie'][0];
    const second = (await login('buyer@test.example')).headers['set-cookie'][0];
    expect(first.split(';')[0]).not.toBe(second.split(';')[0]);
  });

  test('after 10 failed attempts for one email, the next attempt is refused for 15 minutes', async () => {
    await loginAs(app, 'buyer', 'limited@test.example');
    for (let i = 0; i < 10; i++) expect((await login('limited@test.example', 'wrong password')).status).toBe(401);

    const blocked = await login('limited@test.example'); // even with the right password
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');

    await loginAs(app, 'evaluator', 'other@test.example'); // other accounts are not affected
  });
});

describe('session', () => {
  test('/auth/me needs a session', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    const buyer = await loginAs(app, 'buyer');
    expect((await buyer.get('/api/v1/auth/me')).body.data.email).toBe('buyer@test.example');
  });

  test('logout ends the session on the server, not only in the browser', async () => {
    const buyer = await loginAs(app, 'buyer');
    const cookie = (await login('buyer@test.example')).headers['set-cookie'][0].split(';')[0];
    const me = () => request(app).get('/api/v1/auth/me').set('Cookie', cookie);
    expect((await me()).status).toBe(200);

    const out = await request(app).post('/api/v1/auth/logout').set(XHR).set('Cookie', cookie);
    expect(out.status).toBe(200);
    expect(out.headers['set-cookie'][0]).toMatch(/^rfp\.sid=;/);

    expect((await me()).status).toBe(401); // the old cookie no longer works
    expect((await buyer.get('/api/v1/auth/me')).status).toBe(200); // other sessions are untouched
  });

  test('a state-changing request without X-Requested-With is refused (CSRF protection)', async () => {
    const buyer = await loginAs(app, 'buyer');
    const cookie = (await login('buyer@test.example')).headers['set-cookie'][0].split(';')[0];

    const res = await request(app).post('/api/v1/rfps/1/invitations').set('Cookie', cookie).send({ vendor_ids: [1] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF_CHECK_FAILED');

    const loginWithoutHeader = await request(app).post('/api/v1/auth/login').send({ email: 'buyer@test.example', password: PASSWORD });
    expect(loginWithoutHeader.status).toBe(403);
    expect((await buyer.get('/api/v1/get-all-vendors')).status).toBe(200); // GET needs no header
  });
});

describe('who may use which route', () => {
  // Every API route. "allowed" roles must get past the permission check without an error
  // (200, or a 400/404 for the empty body); all others get 403.
  const ROUTES = [
    ['get', '/api/v1/get-all-vendors', ['buyer']],
    ['get', '/api/v1/start-chat-session', ['buyer']],
    ['post', '/api/v1/create-vendor', ['buyer']],
    ['post', '/api/v1/enter-vendor', ['buyer']],
    ['post', '/api/v1/rfps', ['buyer']],
    ['get', '/api/v1/rfps', ['buyer', 'evaluator']],
    ['get', '/api/v1/rfps/1', ['buyer', 'evaluator']],
    ['patch', '/api/v1/rfps/1', ['buyer']],
    ['put', '/api/v1/rfps/1/requirements', ['buyer']],
    ['put', '/api/v1/rfps/1/criteria', ['buyer']],
    ['post', '/api/v1/rfps/1/answers', ['buyer']],
    ['post', '/api/v1/rfps/1/redraft', ['buyer']],
    ['post', '/api/v1/rfps/1/approve', ['buyer']],
    ['get', '/api/v1/rfps/1/invitations', ['buyer', 'evaluator']],
    ['post', '/api/v1/rfps/1/invitations', ['buyer']],
    ['get', '/api/v1/rfps/1/proposals', ['buyer', 'evaluator']],
    ['get', '/api/v1/documents/1/download', ['buyer', 'evaluator']],
    ['get', '/api/v1/documents/1/pages', ['buyer', 'evaluator']],
    ['get', '/api/v1/proposals/1/extraction', ['buyer', 'evaluator']],
    ['post', '/api/v1/proposals/1/extract', ['buyer']],
    ['patch', '/api/v1/extracted-fields/1', ['buyer', 'evaluator']],
    ['get', '/api/v1/rfps/1/evaluations', ['buyer', 'evaluator']],
    ['post', '/api/v1/rfps/1/evaluations', ['buyer', 'evaluator']],
    ['get', '/api/v1/rfps/1/decision', ['buyer', 'evaluator']],
    ['post', '/api/v1/rfps/1/decision', ['buyer']],
    ['get', '/api/v1/rfps/1/audit', ['buyer', 'evaluator']],
    ['post', '/api/v1/proposals/1/review-complete', ['buyer', 'evaluator']],
    ['get', '/api/v1/get-procurements', ['buyer', 'evaluator']],
    ['get', '/api/v1/get-procurements/1', ['buyer', 'evaluator']],
    ['get', '/api/v1/users', []],
    ['post', '/api/v1/users', []],
    ['patch', '/api/v1/users/1', []],
  ];

  test.each(ROUTES)('%s %s', async (method, url, allowed) => {
    expect((await request(app)[method](url).set(XHR).send({})).status).toBe(401);

    for (const role of ['admin', 'buyer', 'evaluator']) {
      const agent = await loginAs(app, role);
      const res = await agent[method](url).send({});
      if (role === 'admin' || allowed.includes(role)) {
        expect([role, res.status]).not.toEqual([role, 401]);
        expect([role, res.status]).not.toEqual([role, 403]);
        expect([role, res.status < 500]).toEqual([role, true]);
      } else {
        expect([role, res.status]).toEqual([role, 403]);
        expect(res.body.code).toBe('FORBIDDEN');
      }
    }
  });

  test('/health needs no login', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
  });
});

describe('user management (admin)', () => {
  test('creates a user; the password hash is never returned', async () => {
    const admin = await loginAs(app, 'admin');
    const res = await admin
      .post('/api/v1/users')
      .send({ email: 'New.Buyer@Test.Example', name: 'New Buyer', role: 'buyer', password: 'a long enough password' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: 'new.buyer@test.example', role: 'buyer', active: true });
    const list = await admin.get('/api/v1/users');
    expect(JSON.stringify([res.body, list.body])).not.toMatch(/scrypt|password/);

    expect((await login('new.buyer@test.example', 'a long enough password')).status).toBe(200);
  });

  test('rejects a short password and a duplicate email', async () => {
    const admin = await loginAs(app, 'admin');
    const body = { email: 'b@test.example', name: 'B', role: 'buyer', password: 'short' };

    expect((await admin.post('/api/v1/users').send(body)).body.message).toBe('Password must be at least 12 characters');
    body.password = 'a long enough password';
    expect((await admin.post('/api/v1/users').send(body)).status).toBe(201);
    expect((await admin.post('/api/v1/users').send({ ...body, email: 'B@test.example' })).status).toBe(409);
  });

  test('deactivating a user ends their sessions at once and blocks login', async () => {
    const admin = await loginAs(app, 'admin');
    const buyer = await loginAs(app, 'buyer');
    const buyerId = (await buyer.get('/api/v1/auth/me')).body.data.id;

    const res = await admin.patch(`/api/v1/users/${buyerId}`).send({ active: false });

    expect(res.status).toBe(200);
    expect((await buyer.get('/api/v1/get-all-vendors')).status).toBe(401);
    expect((await login('buyer@test.example')).status).toBe(401);
    expect((await admin.get('/api/v1/auth/me')).status).toBe(200);
  });

  test('a role change applies to the next request', async () => {
    const admin = await loginAs(app, 'admin');
    const user = await loginAs(app, 'buyer');
    const id = (await user.get('/api/v1/auth/me')).body.data.id;

    await admin.patch(`/api/v1/users/${id}`).send({ role: 'evaluator' });

    expect((await user.get('/api/v1/get-all-vendors')).status).toBe(401); // sessions ended
    const again = await loginAs(app, 'evaluator', 'buyer@test.example');
    expect((await again.get('/api/v1/get-all-vendors')).status).toBe(403);
    expect((await again.get('/api/v1/get-procurements')).status).toBe(200);
  });

  test('an admin cannot deactivate themselves or drop their own admin role', async () => {
    const admin = await loginAs(app, 'admin');
    const id = (await admin.get('/api/v1/auth/me')).body.data.id;

    for (const change of [{ active: false }, { role: 'buyer' }]) {
      const res = await admin.patch(`/api/v1/users/${id}`).send(change);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CANNOT_CHANGE_SELF');
    }
  });
});

describe('logs', () => {
  test('record who made each request, and never passwords or hashes', async () => {
    const admin = await loginAs(app, 'admin');
    await admin.post('/api/v1/users').send({ email: 'x@test.example', name: 'X', role: 'buyer', password: 'SECRET-PASSWORD-123' });
    await login('admin@test.example', 'SECRET-WRONG-PASSWORD');
    await admin.get('/api/v1/users');

    const text = logger.lines.join('');
    expect(text).not.toMatch(/SECRET-PASSWORD-123|SECRET-WRONG-PASSWORD|integration-test-password|scrypt\$/);

    const done = logger.lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'request completed');
    const usersList = done.find((l) => l.req.url === '/api/v1/users' && l.req.method === 'GET');
    expect(usersList.userId).toBe(1);
  });
});
