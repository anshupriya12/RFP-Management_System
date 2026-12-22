// Reads the example proposals (P1.12) the way the app reads a vendor's: the same text
// extraction (in its own process), the same page rules and the same model input.
const fs = require('fs');
const path = require('path');
const { RFPS, CASES } = require('./sources');
const answers = require('./answers');
const { runExtraction } = require('../../src/services/documents/runExtraction');
const { toPages } = require('../../src/services/documents/pages');
const { buildModelInput } = require('../../src/services/extraction/modelInput');

const DOCUMENTS_DIR = path.join(__dirname, 'documents');

async function readDocument(caseId, filename, id) {
  const buffer = await fs.promises.readFile(path.join(DOCUMENTS_DIR, caseId, filename));
  if (filename === 'email.txt') {
    const pages = toPages([{ locator: 'email body', content: buffer.toString('utf8') }]);
    return {
      id,
      source: 'email_body',
      filename: null,
      pages: pages.map((p) => ({ ...p, low_text: false })),
    };
  }
  const kind = path.extname(filename).slice(1);
  return {
    id,
    source: 'attachment',
    filename,
    pages: toPages(await runExtraction(kind, buffer)),
  };
}

// → { id, tests, answer, input, pages, requirements }; the last three as in the worker.
async function loadCase({ id, rfp, tests, files }) {
  const documents = await Promise.all(
    Object.keys(files).map((filename, i) => readDocument(id, filename, i + 1))
  );
  const { title, requirements } = RFPS[rfp];
  return {
    id,
    tests,
    answer: answers[id],
    ...buildModelInput({
      title,
      requirements: requirements.map((r, i) => ({ id: i + 1, ...r })),
      documents,
    }),
  };
}

module.exports = { CASES, RFPS, answers, DOCUMENTS_DIR, loadCase };
