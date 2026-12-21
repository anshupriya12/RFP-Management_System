// Small files of each kind the mail pipeline must recognise, built in memory.
const { zip, docx, xlsx } = require('./zip');

const pdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 1)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 2)]);
const csv = Buffer.from('item,quantity,unit_price\nLaptop,50,900\n');
const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0)]);
const oleDoc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64, 0)]);

module.exports = {
  pdf,
  png,
  jpeg,
  csv,
  exe,
  oleDoc,
  docx: docx(),
  xlsx: xlsx(),
  docm: docx({ 'word/vbaProject.bin': 'macro' }),
  xlsm: xlsx({ 'xl/vbaProject.bin': 'macro' }),
  plainZip: zip({ 'readme.txt': 'hello' }),
};
