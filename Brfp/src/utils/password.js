// Password hashing with scrypt (built into Node), a memory-hard function recommended by OWASP.
// argon2id is OWASP's first choice, but its npm package needs a C++ compiler on this setup.
// The parameters are stored in each hash, so they can be raised later without breaking logins.
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

// OWASP's scrypt option with 32 MiB of memory per hash: N=2^15, r=8, p=3.
const PARAMS = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 64;
const maxmem = (N, r, p) => 128 * N * r * p + 1024 * 1024; // scrypt needs ~128·N·r·p bytes

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const { N, r, p } = PARAMS;
  const key = await scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem: maxmem(N, r, p) });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const key = await scrypt(password, salt, expected.length, { N, r, p, maxmem: maxmem(N, r, p) });
  return crypto.timingSafeEqual(key, expected);
}

// A real hash of a random password: verifying against it takes as long as a real check, so a
// login with an unknown email is not answered measurably faster (which would reveal it).
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await hashPassword(crypto.randomBytes(32).toString('hex')));

module.exports = { hashPassword, verifyPassword, getDummyHash };
