// Project rules that are cheap to check mechanically across src/.
const fs = require('fs');
const path = require('path');

function sourceFiles(dir = path.join(__dirname, '../../src')) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

const offenders = (pattern) =>
  sourceFiles()
    .filter((file) => pattern.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(path.join(__dirname, '../..'), file));

test('no console logging: use utils/logger.js (structured, no bodies)', () => {
  expect(offenders(/\bconsole\.(log|info|warn|error|debug)\(/)).toEqual([]);
});

test('no internal error messages in responses', () => {
  expect(offenders(/error:\s*(err|error|e)\.message/)).toEqual([]);
});

test('only the AI gateway talks to Gemini (src/ai/client.js)', () => {
  expect(offenders(/@google\/genai/)).toEqual(['src/ai/client.js'.replace(/\//g, path.sep)]);
});
