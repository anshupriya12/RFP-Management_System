// One log line per request, with a request id that is also sent back in X-Request-Id.
// Only method, URL and status are logged: no headers (cookies, tokens) and no bodies.
const { randomUUID } = require('node:crypto');
const pinoHttp = require('pino-http');
const logger = require('../utils/logger');

// A client may send its own id (useful for tracing across services). Anything that does not
// look like a plain id is replaced, so it cannot inject text into the logs.
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;

const requestLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  serializers: {
    req: (req) => ({ id: req.id, method: req.method, url: req.url }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
  // Who made the request (set by requireAuth), so every logged action has an actor.
  customProps: (req) => (req.user ? { userId: req.user.id } : {}),
  customLogLevel(req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
});

module.exports = requestLogger;
