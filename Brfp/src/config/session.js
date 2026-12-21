// Login sessions: a random id in an httpOnly cookie; the session itself lives in Postgres
// (table "session", migration 0004), so logging out or deactivating a user takes effect at
// once and the API needs no Redis. Unit tests replace this module with an in-memory store.
const crypto = require('node:crypto');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const logger = require('../utils/logger').child({ module: 'session' });

const IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000; // logged out after 8 hours without a request
const COOKIE_NAME = 'rfp.sid';

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production');
  }
  // Development only: a random secret, so everyone is logged out when the API restarts.
  logger.warn('SESSION_SECRET is not set; using a random one (sessions end on restart)');
  return crypto.randomBytes(32).toString('hex');
}

const store = new PgStore({
  conObject: {
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: String(process.env.DB_PASSWORD),
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    max: 5,
  },
  tableName: 'session',
  createTableIfMissing: false, // created by migration 0004
  pruneSessionInterval: 15 * 60, // seconds: delete expired sessions
  errorLog: (...args) => logger.error({ detail: String(args[0]) }, 'Session store error'),
});

const sessionMiddleware = session({
  name: COOKIE_NAME,
  secret: sessionSecret(),
  store,
  resave: false,
  saveUninitialized: false, // no cookie until someone logs in
  rolling: true, // each request restarts the idle timer
  cookie: {
    httpOnly: true, // not readable by JavaScript
    sameSite: 'lax', // not sent with requests started by other sites
    secure: process.env.NODE_ENV === 'production', // HTTPS only in production
    maxAge: IDLE_TIMEOUT_MS,
  },
});

const closeSessionStore = () => store.close();

module.exports = { sessionMiddleware, closeSessionStore, COOKIE_NAME };
