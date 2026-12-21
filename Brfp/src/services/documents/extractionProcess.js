// Entry point of the extraction process (see runExtraction.js). Receives { kind, data } once
// and answers once with { pages } or { error: code }, then exits. A parser that hangs or uses
// too much memory is stopped from outside; this file only reports what it can.
const { extractPages } = require('./extract');

process.once('message', async ({ kind, data }) => {
  let answer;
  try {
    answer = { pages: await extractPages(kind, Buffer.from(data)) };
  } catch (err) {
    answer = { error: err?.code || 'unreadable' };
  }
  process.send(answer, () => process.exit(0));
});
