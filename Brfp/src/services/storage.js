// File storage for received emails and attachments (P1.5): a folder on disk (STORAGE_DIR).
//
// Files are stored under the sha256 of their content ("content-addressed"), so:
// - the same file received twice is stored once, and storing it again is harmless (retries);
// - a key never comes from a vendor's filename, so a name like "../../x" cannot reach a path.
// A file is written to a temporary name and then renamed, so a crash never leaves a partly
// written file under its real key.
//
// Kept to a few functions so a move to object storage (S3) later changes only this file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { storageDir } = require('../config/env');

const KINDS = { raw: '.eml', files: '' };
const KEY_PATTERN = /^(raw|files)\/[0-9a-f]{2}\/[0-9a-f]{64}(\.eml)?$/;

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

// The absolute path of a key. Throws for anything that is not a key this module made.
function pathOf(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
  return path.join(storageDir(), ...key.split('/'));
}

async function exists(file) {
  try {
    await fs.promises.access(file);
    return true;
  } catch {
    return false;
  }
}

// Stores `buffer` and returns { key, sha256 }. kind: 'raw' (a whole email) or 'files'.
async function put(kind, buffer) {
  if (!(kind in KINDS)) throw new Error(`Unknown storage kind: ${kind}`);
  const hash = sha256(buffer);
  const key = `${kind}/${hash.slice(0, 2)}/${hash}${KINDS[kind]}`;
  const file = pathOf(key);
  if (await exists(file)) return { key, sha256: hash };

  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(temp, buffer, { flag: 'wx' });
  try {
    await fs.promises.rename(temp, file);
  } catch (err) {
    await fs.promises.rm(temp, { force: true });
    // Another process stored the same content at the same moment: that file is identical.
    if (!(await exists(file))) throw err;
  }
  return { key, sha256: hash };
}

// A read stream for a stored file. Errors (a missing file) arrive on the stream.
function openRead(key) {
  return fs.createReadStream(pathOf(key));
}

module.exports = { put, openRead, pathOf, sha256 };
