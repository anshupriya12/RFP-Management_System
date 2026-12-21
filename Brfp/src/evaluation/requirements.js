// Does a vendor's value meet one RFP requirement? (P1.9) Pure function.
//
// result:
//   met | not_met
//   not_stated      the vendor did not state it (a missing value is never assumed to be a yes)
//   cannot_compare  code cannot judge it (text where a number is needed, unknown units)
//   no_target       the requirement has no measurable target ("durable laptops")
// Values converted between units (1 TB vs 512 GB, 3 years vs 36 months) are compared with a
// 2.5% tolerance, so rounding in a conversion never decides a result.
const { convert, normalizeUnit } = require('./units');

const TOLERANCE = 0.025;

const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const withUnit = (n, unit) => (unit ? `${fmt(n)} ${unit}` : fmt(n));

// A leading number and the word right after it as its unit: "32 GB" → 32 GB, "16GB DDR5"
// → 16 GB, "1,024" → 1024. Other words after it are ignored; "about 32" → null. An odd
// "unit" ("2 x 16 GB" → 2 "x", "5 to 7 days" → 5 "to") makes the comparison fail safely.
function numberIn(value) {
  if (typeof value === 'number') return { number: value, unit: null };
  if (typeof value !== 'string') return null;
  const m = value
    .trim()
    .match(/^(-?\d{1,3}(?:,\d{3})+|-?\d+(?:\.\d+)?)\s*([a-zA-Z%]+)?(?:[\s.,;:)(-]|$)/);
  return m ? { number: Number(m[1].replace(/,/g, '')), unit: m[2] ?? null } : null;
}

const textOf = (v) => String(v).trim().toLowerCase().replace(/\s+/g, ' ');
const YES = new Set(['yes', 'true', 'y']);
const NO = new Set(['no', 'false', 'n']);
const yesNo = (v) => {
  if (typeof v === 'boolean') return v;
  const t = textOf(v);
  return YES.has(t) ? true : NO.has(t) ? false : null;
};

function judge(requirement, field) {
  const { comparator, target_value: target, unit: targetUnit } = requirement;
  const flags = [];
  const out = (result, explanation) => ({ result, explanation, flags });

  if (!comparator || target === null || target === undefined || target === '')
    return out('no_target', 'No measurable target: not scored by code');
  if (!field || field.value === null || field.value === undefined)
    return out('not_stated', 'Not stated by the vendor');
  const value = field.value;
  const asked = `${comparator} ${typeof target === 'number' ? withUnit(target, targetUnit) : target}`;

  if (comparator === 'includes') {
    if (typeof value === 'object') return out('cannot_compare', 'The value is not text');
    const ok = textOf(value).includes(textOf(target));
    return out(
      ok ? 'met' : 'not_met',
      `"${value}" ${ok ? 'includes' : 'does not include'} "${target}"`
    );
  }

  // Yes/no requirements ("= yes").
  const targetYesNo = typeof target === 'number' ? null : yesNo(target);
  if (targetYesNo !== null) {
    const v = yesNo(value);
    if (v === null) return out('cannot_compare', `"${value}" is not a yes or no`);
    const ok = v === targetYesNo;
    return out(ok ? 'met' : 'not_met', `${v ? 'Yes' : 'No'}; asked ${targetYesNo ? 'yes' : 'no'}`);
  }

  const t = numberIn(target);
  if (!t) {
    // Text equality ("= Windows 11 Pro").
    if (comparator !== '=' || typeof value === 'object')
      return out('cannot_compare', `Cannot compare "${value}" with ${asked}`);
    const ok = textOf(value) === textOf(target);
    return out(ok ? 'met' : 'not_met', `"${value}" ${ok ? 'is' : 'is not'} "${target}"`);
  }

  const v = numberIn(value);
  if (!v)
    return out(
      'cannot_compare',
      `"${typeof value === 'object' ? JSON.stringify(value) : value}" is not a number`
    );
  const wantUnit = targetUnit ?? t.unit;
  const haveUnit = field.unit ?? v.unit;
  if (normalizeUnit(wantUnit) && !normalizeUnit(haveUnit))
    flags.push(`The vendor gave no unit; ${wantUnit} assumed`);
  const conv = convert(v.number, haveUnit, wantUnit);
  if (!conv)
    return out('cannot_compare', `Cannot compare ${withUnit(v.number, haveUnit)} with ${asked}`);

  const have = conv.value;
  const want = t.number;
  const slack = conv.converted ? Math.abs(want) * TOLERANCE : 1e-9;
  const ok =
    comparator === '>='
      ? have >= want - slack
      : comparator === '<='
        ? have <= want + slack
        : Math.abs(have - want) <= slack;
  const shown = conv.converted
    ? `${withUnit(v.number, haveUnit)} (= ${withUnit(have, wantUnit)})`
    : withUnit(v.number, haveUnit ?? wantUnit);
  return out(ok ? 'met' : 'not_met', `${shown}; asked ${asked}`);
}

module.exports = { judge, numberIn, fmt };
