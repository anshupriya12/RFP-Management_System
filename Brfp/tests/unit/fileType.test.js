const { detectFileType } = require('../../src/services/ingest/fileType');
const { checkAttachment } = require('../../src/services/ingest/attachmentRules');
const files = require('../support/sampleFiles');
const { zip } = require('../support/zip');

describe('detectFileType', () => {
  test.each([
    ['pdf', 'pdf'],
    ['png', 'png'],
    ['jpeg', 'jpeg'],
    ['docx', 'docx'],
    ['xlsx', 'xlsx'],
    ['docm', 'docm'],
    ['xlsm', 'xlsm'],
    ['plainZip', 'zip'],
    ['oleDoc', 'ole'],
    ['exe', 'exe'],
    ['csv', 'text'],
  ])('%s → %s', (name, kind) => {
    expect(detectFileType(files[name])).toBe(kind);
  });

  test('a PDF header after a little junk is still a PDF', () => {
    expect(detectFileType(Buffer.concat([Buffer.from('junk\n'), files.pdf]))).toBe('pdf');
  });

  test('a ZIP with a comment after the index is still read', () => {
    const withComment = Buffer.concat([files.docx, Buffer.from('x'.repeat(100))]);
    withComment.writeUInt16LE(100, files.docx.length - 2);
    expect(detectFileType(withComment)).toBe('docx');
  });

  test.each([
    ['empty', Buffer.alloc(0)],
    ['binary', Buffer.from([0x00, 0x01, 0x02, 0xfe, 0xff])],
    ['invalid UTF-8', Buffer.from([0x61, 0xc3, 0x28])],
    ['a cut-off ZIP', files.docx.subarray(0, 40)],
  ])('%s is not recognised', (_, buf) => {
    expect([null, 'zip']).toContain(detectFileType(buf));
    expect(detectFileType(buf)).not.toBe('docx');
  });

  test('a ZIP claiming more entries than its index holds is not recognised', () => {
    const broken = Buffer.from(zip({ 'a.txt': 'a' }));
    broken.writeUInt16LE(5, broken.length - 12); // total entries
    expect(detectFileType(broken)).toBeNull();
  });
});

describe('checkAttachment', () => {
  const limits = { maxBytes: 1000, maxFiles: 3 };
  const check = (filename, content, { contentType = 'application/octet-stream', index = 0 } = {}) =>
    checkAttachment({ filename, contentType, content }, index, limits);

  test.each([
    ['quote.pdf', 'pdf', 'application/pdf'],
    ['Quote.PDF', 'pdf', 'application/pdf'],
    ['offer.docx', 'docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['prices.xlsx', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['prices.csv', 'csv', 'text/csv'],
    ['photo.jpg', 'jpeg', 'image/jpeg'],
    ['photo.jpeg', 'jpeg', 'image/jpeg'],
    ['diagram.png', 'png', 'image/png'],
    ['no-extension', 'pdf', 'application/pdf'],
  ])('%s is stored as %s', (filename, file, mimeType) => {
    expect(check(filename, files[file])).toEqual({ status: 'stored', mimeType });
  });

  test.each([
    ['a program renamed .pdf', 'quote.pdf', 'exe', 'type_mismatch'],
    ['a DOCX renamed .pdf', 'quote.pdf', 'docx', 'type_mismatch'],
    ['a program', 'setup.exe', 'exe', 'type_not_allowed'],
    ['an old Word file', 'offer.doc', 'oleDoc', 'type_not_allowed'],
    ['a macro-enabled Word file', 'offer.docm', 'docm', 'macros_not_allowed'],
    ['macros in a file named .xlsx', 'prices.xlsx', 'xlsm', 'macros_not_allowed'],
    ['an archive', 'files.zip', 'plainZip', 'type_not_allowed'],
    ['plain text that is not CSV', 'notes.txt', 'csv', 'type_not_allowed'],
  ])('%s is rejected (%s)', (_, filename, file, reason) => {
    expect(check(filename, files[file])).toEqual({ status: 'rejected', reason });
  });

  test('text without an extension is CSV only when the email says text/csv', () => {
    expect(check('prices', files.csv, { contentType: 'text/csv' })).toEqual({ status: 'stored', mimeType: 'text/csv' });
    expect(check('prices', files.csv, { contentType: 'text/plain' })).toEqual({ status: 'rejected', reason: 'type_not_allowed' });
  });

  test('empty, too large and past the file limit', () => {
    expect(check('a.pdf', Buffer.alloc(0))).toEqual({ status: 'rejected', reason: 'empty' });
    expect(check('a.pdf', Buffer.concat([files.pdf, Buffer.alloc(1000)]))).toEqual({ status: 'rejected', reason: 'too_large' });
    expect(check('a.pdf', files.pdf, { index: 3 })).toEqual({ status: 'rejected', reason: 'too_many_files' });
    expect(check('a.pdf', files.pdf, { index: 2 }).status).toBe('stored');
  });
});
