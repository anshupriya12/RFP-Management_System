const { hashPassword, verifyPassword, getDummyHash } = require('../../src/utils/password');

test('hashes with scrypt, a random salt and the parameters stored in the hash', async () => {
  const a = await hashPassword('correct horse battery staple');
  const b = await hashPassword('correct horse battery staple');

  expect(a).toMatch(/^scrypt\$32768\$8\$3\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{88}$/);
  expect(a).not.toBe(b); // different salts
  expect(a).not.toContain('correct horse');
});

test('verifies the right password and rejects others', async () => {
  const hash = await hashPassword('correct horse battery staple');

  expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
  expect(await verifyPassword('Correct horse battery staple', hash)).toBe(false);
  expect(await verifyPassword('', hash)).toBe(false);
});

test('rejects malformed or missing hashes instead of throwing', async () => {
  for (const bad of [undefined, null, '', 'plain-text', 'bcrypt$1$2$3$4$5', 'scrypt$1$2']) {
    expect(await verifyPassword('x', bad)).toBe(false);
  }
});

test('the dummy hash used for unknown emails is a real hash, made once', async () => {
  const dummy = await getDummyHash();
  expect(dummy).toMatch(/^scrypt\$/);
  expect(await getDummyHash()).toBe(dummy);
});
