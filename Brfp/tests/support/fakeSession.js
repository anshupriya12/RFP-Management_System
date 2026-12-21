// Unit tests only: replaces src/config/session.js (which needs PostgreSQL) with express-session
// on an in-memory store. A request may carry X-Test-User-Id to start out logged in as that
// user id; requireAuth then loads the user through the (mocked) User model as usual.
const session = require('express-session');

const COOKIE_NAME = 'rfp.sid';
const store = new session.MemoryStore();
const real = session({ name: COOKIE_NAME, secret: 'unit-test-secret', store, resave: false, saveUninitialized: false });

function sessionMiddleware(req, res, next) {
  real(req, res, (err) => {
    if (err) return next(err);
    const testUser = req.get('X-Test-User-Id');
    if (testUser) req.session.userId = Number(testUser);
    next();
  });
}

module.exports = { sessionMiddleware, closeSessionStore: async () => {}, COOKIE_NAME };
