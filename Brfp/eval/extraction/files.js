// Turns a source in sources.js into the bytes of its file (P1.12).
const path = require('path');
const { docxFile, xlsxFile } = require('../../tests/support/officeFiles');

const COLUMNS = [60, 300, 380, 470]; // where the cells of a table row start
const LINE_HEIGHT = 22;

// A PDF with several lines per page; a line that is an array is a table row.
function linesPdf(pages) {
  const escape = (text) => String(text).replace(/[\\()]/g, (c) => `\\${c}`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  pages.forEach((lines, i) => {
    const text = lines.flatMap((line, row) =>
      (Array.isArray(line) ? line : [line]).map(
        (cell, c) =>
          `BT /F1 11 Tf 1 0 0 1 ${COLUMNS[c]} ${730 - row * LINE_HEIGHT} Tm (${escape(cell)}) Tj ET`
      )
    );
    const stream = text.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    );
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return String(at).padStart(10, '0');
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  if (/[^\x00-\x7f]/.test(out)) throw new Error('PDF text must be ASCII'); // eslint-disable-line no-control-regex
  return Buffer.from(out, 'latin1');
}

const BUILDERS = {
  '.pdf': linesPdf,
  '.docx': docxFile,
  '.xlsx': xlsxFile,
  '.csv': (text) => Buffer.from(text, 'utf8'),
  '.txt': (text) => Buffer.from(text, 'utf8'),
};

const buildFile = (name, source) => BUILDERS[path.extname(name)](source);

module.exports = { buildFile };
