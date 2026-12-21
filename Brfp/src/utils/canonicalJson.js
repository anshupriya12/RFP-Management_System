// JSON with object keys sorted, so equal values always give the same text (Postgres jsonb
// does not keep the key order of an object). Used to compare and hash stored values.
const canonical = (v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
        .join(',')}}`
    : Array.isArray(v)
      ? `[${v.map(canonical).join(',')}]`
      : JSON.stringify(v ?? null);

module.exports = { canonical };
