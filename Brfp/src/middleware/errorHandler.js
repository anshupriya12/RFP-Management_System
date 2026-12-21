// The only place that turns errors into HTTP responses. Clients get
// { success: false, message, code, requestId } (plus `errors` for validation problems);
// internal details go to the log only, findable by requestId.
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

function toClientError(err) {
  if (err instanceof AppError) {
    return { status: err.status, code: err.code, message: err.message, errors: err.errors };
  }
  // Raised by express.json() for bodies it cannot accept.
  if (err.type === 'entity.parse.failed') {
    return { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  }
  if (err.type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  }
  if (err.name === 'SequelizeUniqueConstraintError') {
    return { status: 409, code: 'CONFLICT', message: 'A record with these details already exists' };
  }
  if (err.name === 'SequelizeValidationError') {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid data',
      errors: err.errors.map((e) => ({ field: e.path, message: e.message })),
    };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: GENERIC_MESSAGE };
}

function notFound(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', 'Route not found'));
}

// Express recognises an error handler by its four parameters, so `next` must stay.
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const { status, code, message, errors } = toClientError(err);
  const log = req.log || logger;

  if (status >= 500) {
    log.error({ err, cause: err.cause, code }, 'Request failed');
  } else {
    log.warn({ code, status }, message);
  }

  res.status(status).json({
    success: false,
    message,
    code,
    requestId: req.id,
    ...(errors ? { errors } : {}),
  });
}

module.exports = { errorHandler, notFound };
