// PDF → one page of text per PDF page, with pdf.js (pdfjs-dist 5.x, the legacy build for
// Node). pdf.js is an ES module, so it is loaded with import(); this runs inside the extraction
// process (extractionProcess.js), never in a Jest test's module system.
const { ExtractionError } = require('./pages');

const MAX_PAGES = 500;

async function pdfPages(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      // The file comes from outside: no JavaScript evaluation, no fonts or files fetched.
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
    }).promise;
  } catch (err) {
    throw new ExtractionError(err?.name === 'PasswordException' ? 'encrypted' : 'unreadable');
  }
  try {
    if (doc.numPages > MAX_PAGES) throw new ExtractionError('too_many_pages');
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const text = items.map((item) => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('');
      pages.push({ locator: `page ${n}`, content: text });
      page.cleanup();
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}

module.exports = { pdfPages, MAX_PAGES };
