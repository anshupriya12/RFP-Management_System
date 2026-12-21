// AI settings from environment variables. A function, so it reads process.env when called
// (after dotenv has loaded). Invalid numbers fail loudly instead of silently becoming NaN.
const DEFAULT_MODEL = 'gemini-3-flash-preview';

function positiveInt(name, fallback, { min = 1 } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} must be a whole number of at least ${min} (got "${raw}")`);
  }
  return value;
}

function aiConfig() {
  return {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
    timeoutMs: positiveInt('AI_TIMEOUT_MS', 60000),
    maxRetries: positiveInt('AI_MAX_RETRIES', 2, { min: 0 }),
    rateLimitPerMinute: positiveInt('AI_RATE_LIMIT_PER_MINUTE', 30),
  };
}

module.exports = { aiConfig, DEFAULT_MODEL };
