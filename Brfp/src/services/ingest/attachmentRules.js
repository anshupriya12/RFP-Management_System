// Which attachments of a received email are kept (P1.5). Pure function, no I/O.
//
// Allowed: PDF, DOCX, XLSX, CSV, PNG and JPEG, decided by the file's bytes (fileType.js).
// The file name's extension, when there is one, must agree with the bytes: a program renamed
// "quote.pdf" is rejected, not stored. Old binary Office files (.doc, .xls), macro-enabled
// Office files, archives and everything else are rejected with a reason the buyer can act on.
const path = require('path');
const { detectFileType } = require('./fileType');

const ALLOWED = {
  pdf: { mime: 'application/pdf', extensions: ['pdf'] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['docx'] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['xlsx'] },
  csv: { mime: 'text/csv', extensions: ['csv'] },
  png: { mime: 'image/png', extensions: ['png'] },
  jpeg: { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
};
const ALLOWED_EXTENSIONS = Object.values(ALLOWED).flatMap((t) => t.extensions);

const extensionOf = (filename) => path.extname(String(filename || '')).slice(1).toLowerCase();

// attachment: { filename, contentType, content: Buffer }; index: its position in the email.
// Returns { status: 'stored', mimeType } or { status: 'rejected', reason }.
function checkAttachment({ filename, contentType, content }, index, { maxBytes, maxFiles }) {
  if (index >= maxFiles) return { status: 'rejected', reason: 'too_many_files' };
  if (!content || content.length === 0) return { status: 'rejected', reason: 'empty' };
  if (content.length > maxBytes) return { status: 'rejected', reason: 'too_large' };

  const extension = extensionOf(filename);
  let kind = detectFileType(content);
  // Plain text is only accepted as CSV, and only when it says it is CSV.
  if (kind === 'text') {
    const saysCsv = extension === 'csv' || (!extension && String(contentType).toLowerCase() === 'text/csv');
    kind = saysCsv ? 'csv' : null;
  }

  if (kind === 'docm' || kind === 'xlsm') return { status: 'rejected', reason: 'macros_not_allowed' };
  const allowed = ALLOWED[kind];
  if (!allowed) {
    // The name promises an allowed type the bytes are not: say so, it may be deliberate.
    return { status: 'rejected', reason: ALLOWED_EXTENSIONS.includes(extension) ? 'type_mismatch' : 'type_not_allowed' };
  }
  if (extension && !allowed.extensions.includes(extension)) return { status: 'rejected', reason: 'type_mismatch' };
  return { status: 'stored', mimeType: allowed.mime };
}

module.exports = { checkAttachment, ALLOWED };
