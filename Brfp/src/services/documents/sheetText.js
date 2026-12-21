// XLSX and CSV → pages of up to 200 rows, kept as rows ("Laptop | 50 | 900"), so a price
// table still reads as a table. The locator is the cell range: "Prices!A1:F200" (XLSX) or
// "rows 1-200" (CSV). Numbers keep their value as written (900 stays "900").
const readXlsxFile = require('read-excel-file/node').default;
const { parse } = require('csv-parse/sync');

const ROWS_PER_PAGE = 200;

// 1 → A, 27 → AA.
function columnName(n) {
  let s = '';
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26))
    s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value)
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

// rows: arrays of cell values, row 1 first. Empty rows are left out of the text but still count
// for the range, so a locator always points at the right rows.
function rowPages(rows, locatorFor) {
  const pages = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_PAGE) {
    const slice = rows.slice(start, start + ROWS_PER_PAGE);
    const lines = slice.map((row) => row.map(cellText)).filter((cells) => cells.some(Boolean));
    if (!lines.length) continue;
    const width = Math.max(...slice.map((row) => row.length));
    pages.push({
      locator: locatorFor(start + 1, start + slice.length, width),
      content: lines.map((c) => c.join(' | ')).join('\n'),
    });
  }
  return pages;
}

// A sheet name in a reference is quoted when it is not a plain word: 'Price list'!A1:C9.
const sheetRef = (name) =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;

async function xlsxPages(buffer) {
  const sheets = await readXlsxFile(buffer, { trim: false });
  return sheets.flatMap(({ sheet, data }) =>
    rowPages(
      data,
      (from, to, width) => `${sheetRef(sheet)}!A${from}:${columnName(Math.max(width, 1))}${to}`
    )
  );
}

// The separator used in the first line: comma, semicolon (common in Europe) or tab.
function guessDelimiter(text) {
  const firstLine = text
    .replace(/^\uFEFF/, '')
    .split('\n', 1)[0]
    .replace(/"[^"]*"/g, '');
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function csvPages(buffer) {
  const text = buffer.toString('utf8');
  const rows = parse(text, {
    bom: true,
    delimiter: guessDelimiter(text),
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: false,
  });
  return rowPages(rows, (from, to) => `rows ${from}-${to}`);
}

module.exports = { xlsxPages, csvPages, columnName, guessDelimiter, ROWS_PER_PAGE };
