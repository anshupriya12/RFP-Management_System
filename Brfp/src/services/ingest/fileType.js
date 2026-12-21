// What a file really is, from its bytes (content sniffing), not from its name or the type the
// email declared, both of which the sender chooses. Pure function, no I/O.
//
// Office files (DOCX, XLSX) are ZIP archives. They are told apart by the names of the files
// inside, read from the ZIP's central directory (the index at the end of the archive). Nothing
// is decompressed, so a "zip bomb" costs nothing here. A vbaProject.bin inside means macros.
//
// Returns one of: pdf, png, jpeg, docx, xlsx, docm, xlsm, zip, ole (old Office/Outlook
// formats), exe, text (valid UTF-8 without NUL bytes, e.g. CSV), or null (not recognised).

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);

const EOCD = 0x06054b50; // end of central directory
const CENTRAL_ENTRY = 0x02014b50;
const MAX_ENTRIES = 10000;

// Entries of a ZIP archive as { name, size } (size: unpacked, as the index claims), or null if
// the archive is not readable.
function zipEntries(buf) {
  const minEocd = Math.max(0, buf.length - 22 - 0xffff); // the EOCD comment is at most 64 KB
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const count = buf.readUInt16LE(eocd + 10);
  const offset = buf.readUInt32LE(eocd + 16);
  if (offset === 0xffffffff || count === 0xffff || count > MAX_ENTRIES) return null; // ZIP64: not supported

  const entries = [];
  let pos = offset;
  for (let n = 0; n < count; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CENTRAL_ENTRY) return null;
    const nameLength = buf.readUInt16LE(pos + 28);
    const extraLength = buf.readUInt16LE(pos + 30);
    const commentLength = buf.readUInt16LE(pos + 32);
    if (pos + 46 + nameLength > buf.length) return null;
    entries.push({ name: buf.toString('utf8', pos + 46, pos + 46 + nameLength), size: buf.readUInt32LE(pos + 24) });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const zipEntryNames = (buf) => zipEntries(buf)?.map((e) => e.name) ?? null;

function zipKind(buf) {
  const names = zipEntryNames(buf);
  if (!names) return null;
  const has = (name) => names.includes(name);
  const macros = names.some((name) => /(^|\/)vbaProject\.bin$/i.test(name));
  if (has('[Content_Types].xml') && has('word/document.xml')) return macros ? 'docm' : 'docx';
  if (has('[Content_Types].xml') && has('xl/workbook.xml')) return macros ? 'xlsm' : 'xlsx';
  return 'zip';
}

function isText(buf) {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

function detectFileType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
  // The PDF header may follow a little junk; readers accept it within the first 1024 bytes.
  if (buf.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buf, [0x50, 0x4b, 0x05, 0x06])) return zipKind(buf);
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole';
  if (startsWith(buf, [0x4d, 0x5a])) return 'exe';
  if (isText(buf)) return 'text';
  return null;
}

module.exports = { detectFileType, zipEntryNames, zipEntries };
