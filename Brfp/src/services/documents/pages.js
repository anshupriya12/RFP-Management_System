// Shared rules for extracted text (P1.6). Pure functions.

// A page with fewer visible characters than this is probably scanned (an image of text):
// flagged low_text, for OCR later (P2.4).
const LOW_TEXT_CHARS = 30;

// Failures with a code the buyer can act on; anything else is reported as "unreadable".
// Codes: encrypted, unreadable, too_many_pages, too_large_unpacked, timeout, parser_crashed,
// checksum_mismatch, file_missing.
class ExtractionError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ExtractionError';
    this.code = code;
  }
}

// Text as stored: Unicode NFC (so a later quote check compares like with like), no NUL bytes
// (PostgreSQL text cannot hold them), Windows line endings and trailing spaces removed.
function cleanText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// [{ locator, content }] → the rows to store: position, cleaned content, counts, low_text flag.
// A document with no pages at all becomes one empty page, so it is flagged rather than lost.
function toPages(extracted) {
  const pages = extracted.length ? extracted : [{ locator: 'document', content: '' }];
  return pages.map((page, i) => {
    const content = cleanText(page.content);
    return {
      position: i + 1,
      locator: String(page.locator).slice(0, 255),
      content,
      char_count: content.length,
      low_text: content.replace(/\s/g, '').length < LOW_TEXT_CHARS,
    };
  });
}

module.exports = { ExtractionError, cleanText, toPages, LOW_TEXT_CHARS };
