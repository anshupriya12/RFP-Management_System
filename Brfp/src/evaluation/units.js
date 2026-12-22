// Unit conversion for comparing a vendor's value with an RFP target (P1.9). A small fixed
// table: data sizes and durations. Anything else is compared only when both units are the
// same word; otherwise code says it cannot compare (a person decides), never guesses.
const FAMILIES = {
  data: { mb: 1 / 1024, gb: 1, tb: 1024 }, // in GB; binary, as memory and disks are sold
  time: { day: 1, week: 7, month: 365.25 / 12, year: 365.25 }, // in days
};
const ALIASES = {
  megabyte: 'mb',
  gigabyte: 'gb',
  terabyte: 'tb',
  d: 'day',
  wk: 'week',
  mo: 'month',
  mon: 'month',
  yr: 'year',
  y: 'year',
};

const familyOf = (u) => Object.keys(FAMILIES).find((f) => u in FAMILIES[f]) ?? null;

// One unit word: "Days" → "day", "GB" → "gb", "yr" → "year".
function unitWord(word) {
  let u = word.replace(/\.$/, '');
  if (u.length > 2 && u.endsWith('s')) u = u.slice(0, -1); // days → day, but keep "gb"
  return ALIASES[u] ?? u;
}

// " Years " → "year", "GB" → "gb", "" → null. A known unit followed by other words counts as
// that unit: "months on-site" → "month", "GB DDR5" → "gb". Other text stays as it is, so it
// is compared only with the same words ("per month" is not "month").
function normalizeUnit(unit) {
  if (unit === null || unit === undefined) return null;
  const u = String(unit).trim().toLowerCase();
  if (!u) return null;
  const whole = unitWord(u);
  if (familyOf(whole)) return whole;
  const first = unitWord(u.split(/[\s,;(]+/)[0]);
  return familyOf(first) ? first : whole;
}

// The value expressed in `to`. → { value, converted } or null when the units do not match.
// A missing unit on either side is taken to be the other one (the caller flags that).
function convert(value, from, to) {
  const f = normalizeUnit(from);
  const t = normalizeUnit(to);
  if (f === null || t === null || f === t) return { value, converted: false };
  const family = familyOf(f);
  if (!family || family !== familyOf(t)) return null;
  return { value: (value * FAMILIES[family][f]) / FAMILIES[family][t], converted: true };
}

module.exports = { convert, normalizeUnit };
