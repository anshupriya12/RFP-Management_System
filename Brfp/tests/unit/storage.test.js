const fs = require('fs');
const os = require('os');
const path = require('path');

let dir;
let storage;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfp-storage-'));
  process.env.STORAGE_DIR = dir;
  jest.resetModules();
  storage = require('../../src/services/storage');
});

afterEach(() => {
  delete process.env.STORAGE_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});

const read = (stream) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });

test('stores a file under its sha256 and reads back the same bytes', async () => {
  const content = Buffer.from('quote: $900');
  const { key, sha256 } = await storage.put('files', content);

  expect(sha256).toBe(require('crypto').createHash('sha256').update(content).digest('hex'));
  expect(key).toBe(`files/${sha256.slice(0, 2)}/${sha256}`);
  expect(await read(storage.openRead(key))).toEqual(content);
});

test('raw emails get an .eml key', async () => {
  const { key } = await storage.put('raw', Buffer.from('From: a@b\r\n\r\nhi'));
  expect(key).toMatch(/^raw\/[0-9a-f]{2}\/[0-9a-f]{64}\.eml$/);
});

test('storing the same content twice, even at once, keeps one file and leaves no temporary files', async () => {
  const content = Buffer.from('same');
  const results = await Promise.all([storage.put('files', content), storage.put('files', content), storage.put('files', content)]);

  expect(new Set(results.map((r) => r.key)).size).toBe(1);
  const folder = path.dirname(storage.pathOf(results[0].key));
  expect(fs.readdirSync(folder)).toEqual([path.basename(results[0].key)]);
});

test.each(['../etc/passwd', 'files/../../x', 'files/aa/short', '/abs/path', 'other/aa/' + 'a'.repeat(64), null])(
  'refuses a key it did not make: %s',
  (key) => {
    expect(() => storage.pathOf(key)).toThrow('Invalid storage key');
    expect(() => storage.openRead(key)).toThrow('Invalid storage key');
  }
);

test('refuses an unknown kind', async () => {
  await expect(storage.put('../x', Buffer.from('a'))).rejects.toThrow('Unknown storage kind');
});
