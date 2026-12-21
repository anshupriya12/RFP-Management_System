// Why an AI call failed, and whether trying again later could help.
// Codes: timeout, rate_limited, provider_error (retryable); bad_request, invalid_output,
// not_configured (not retryable: the same request would fail the same way).
const RETRYABLE = new Set(['timeout', 'rate_limited', 'provider_error']);

class AiError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AiError';
    this.code = code;
    this.retryable = RETRYABLE.has(code);
  }
}

module.exports = { AiError };
