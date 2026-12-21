// Picks the extractor for a stored document's type. Runs inside the extraction process
// (extractionProcess.js). Returns [{ locator, content }] or throws ExtractionError.
const { pdfPages } = require('./pdfText');
const { docxPages } = require('./docxText');
const { xlsxPages, csvPages } = require('./sheetText');
const { zipEntries } = require('../ingest/fileType');
const { ExtractionError } = require('./pages');

// DOCX and XLSX are ZIP archives: one that would unpack to more than this is refused before
// it is opened (a "zip bomb" would exhaust memory). The sizes are those the archive's index
// claims; the process's memory limit and timeout cover an archive that lies about them.
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

function checkUnpackedSize(buffer) {
  const entries = zipEntries(buffer);
  if (!entries) throw new ExtractionError('unreadable');
  if (entries.reduce((sum, e) => sum + e.size, 0) > MAX_UNPACKED_BYTES)
    throw new ExtractionError('too_large_unpacked');
}

// kind: 'pdf' | 'docx' | 'xlsx' | 'csv'
async function extractPages(kind, buffer) {
  try {
    switch (kind) {
      case 'pdf':
        return await pdfPages(buffer);
      case 'docx':
        checkUnpackedSize(buffer);
        return await docxPages(buffer);
      case 'xlsx':
        checkUnpackedSize(buffer);
        return await xlsxPages(buffer);
      case 'csv':
        return csvPages(buffer);
      default:
        throw new ExtractionError('unsupported');
    }
  } catch (err) {
    if (err instanceof ExtractionError) throw err;
    throw new ExtractionError('unreadable');
  }
}

module.exports = { extractPages, MAX_UNPACKED_BYTES };
