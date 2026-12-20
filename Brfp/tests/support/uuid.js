// uuid v13 is ESM-only. Node >= 20.19 can require() it, but Jest's module loader
// cannot (before Node 24.9), so tests map `uuid` to this built-in equivalent.
// Removed when the vendor chat (the only user of uuid) is replaced in roadmap task P1.11.
const { randomUUID } = require('node:crypto');

module.exports = { v4: () => randomUUID() };
