// An error that is safe to show to the client: an HTTP status, a stable machine-readable
// code and a user-facing message. `cause` (the underlying error) is logged, never sent.
class AppError extends Error {
  constructor(status, code, message, { errors, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

module.exports = AppError;
