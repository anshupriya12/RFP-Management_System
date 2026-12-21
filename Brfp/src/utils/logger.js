// Structured JSON logging for every process (API, worker, mail ingestion).
// Never log email bodies, request bodies, AI output text or secrets: log ids, counts and lengths.
const pino = require('pino');

function hasPrettyPrinter() {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

const isTest = process.env.NODE_ENV === 'test';
const isProduction = process.env.NODE_ENV === 'production';

const logger = pino({
  level: process.env.LOG_LEVEL || (isTest ? 'silent' : 'info'),
  // Human-readable output for a developer at a terminal; JSON everywhere else.
  transport:
    !isProduction && !isTest && process.stdout.isTTY && hasPrettyPrinter()
      ? { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } }
      : undefined,
});

module.exports = logger;
