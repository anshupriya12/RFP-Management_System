// Compares what the app extracted with the correct answers (P1.12). Pure functions.
//
// outcome of one value:
//   correct    the right value, or rightly "not stated"
//   wrong      another value than the vendor's
//   missed     the vendor states it, the AI does not
//   invented   the vendor does not state it, the AI gives a value
//
// `misleading` marks a wrong or invented value that the app's own checks called "verified": a
// reviewer would see it with a green label.
const { judge } = require('../../src/evaluation/requirements');

const MONEY_TOLERANCE = 0.01; // a cent
const same = (a, b) => typeof a === 'number' && Math.abs(a - b) <= MONEY_TOLERANCE;
const lower = (text) => String(text).toLowerCase();

function fieldMatches(key, expected, value) {
  if (key === 'support_terms') return expected.some((word) => lower(value).includes(word));
  if (typeof expected === 'number') return same(value, expected);
  return value === expected;
}

// A requirement's value is right when the evaluation engine would read it as the right value:
// "32 GB DDR5" is 32 GB, "4 weeks" is 28 days, but "about 32" is not a number to it.
function requirementMatches([expected, , unit = null], row) {
  const text = typeof expected === 'string' && !['yes', 'no'].includes(expected);
  const target = { comparator: text ? 'includes' : '=', target_value: expected, unit };
  return judge(target, row).result === 'met';
}

function scoreValue({ group, key, label = key, answer, row, matches }) {
  const value = row?.value ?? null;
  let outcome;
  if (!answer) outcome = value === null ? 'correct' : 'invented';
  else if (value === null) outcome = 'missed';
  else outcome = matches(value) ? 'correct' : 'wrong';
  const given = value !== null;
  const verified = given && row.verification === 'verified';
  return {
    group,
    key,
    label, // for the list of mistakes: which requirement
    outcome,
    given,
    verified,
    misleading: verified && outcome !== 'correct',
    expected: answer ? answer[0] : null,
    got: value,
  };
}

// Each expected line item is paired with the first unused row whose description contains its
// words. It is right only if quantity, unit price and line total all are.
function scoreLineItems(expected, rows) {
  if (!Array.isArray(expected)) return [];
  const left = [...rows];
  const scores = expected.map(([words, ...numbers]) => {
    const at = left.findIndex((r) => lower(r.value.description).includes(lower(words)));
    const [row] = at < 0 ? [] : left.splice(at, 1);
    return scoreValue({
      group: 'line_items',
      key: 'line_item',
      answer: [[words, ...numbers].join(' / ')],
      row,
      matches: (v) => [v.quantity, v.unit_price, v.line_total].every((n, i) => same(n, numbers[i])),
    });
  });
  return [
    ...scores,
    ...left.map((row) => scoreValue({ group: 'line_items', key: 'line_item', answer: null, row })),
  ];
}

// answer: an entry of answers.js. rows: what verifyExtraction() returned.
function scoreCase(answer, rows) {
  const fields = Object.entries(answer.fields).map(([key, a]) =>
    scoreValue({
      group: key === 'support_terms' ? 'text' : 'fields',
      key,
      answer: a,
      row: rows.find((r) => r.field_key === key),
      matches: (value) => fieldMatches(key, a[0], value),
    })
  );
  const requirementRows = rows.filter((r) => r.field_key === 'requirement');
  const requirements = Object.entries(answer.requirements).map(([label, a]) => {
    const row = requirementRows[label.slice(1) - 1];
    return scoreValue({
      group: 'requirements',
      key: 'requirement',
      label: `requirement ${label}`,
      answer: a,
      row,
      matches: () => requirementMatches(a, row),
    });
  });
  const items = scoreLineItems(
    answer.line_items,
    rows.filter((r) => r.field_key === 'line_item')
  );
  return [...fields, ...requirements, ...items];
}

// Counts over any set of scores. Every rate is kept as its two counts: with a dataset this
// small, "95%" says little without "of 20".
function tally(scores) {
  const count = (test) => scores.filter(test).length;
  const outcome = (name) => count((s) => s.outcome === name);
  return {
    total: scores.length,
    correct: outcome('correct'),
    wrong: outcome('wrong'),
    missed: outcome('missed'),
    invented: outcome('invented'),
    stated: count((s) => s.expected !== null),
    not_stated: count((s) => s.expected === null),
    given: count((s) => s.given),
    verified: count((s) => s.verified),
    misleading: count((s) => s.misleading),
  };
}

const groupBy = (scores, key) => {
  const groups = {};
  for (const s of scores) (groups[s[key]] ??= []).push(s);
  return Object.fromEntries(Object.entries(groups).map(([name, list]) => [name, tally(list)]));
};

// The free-text field is counted apart: finding a word in a phrase is a weaker check.
function summarizeScores(scores) {
  return {
    overall: tally(scores.filter((s) => s.group !== 'text')),
    by_group: groupBy(scores, 'group'),
    by_field: groupBy(scores, 'key'),
    by_case: groupBy(scores, 'case_id'),
  };
}

module.exports = { scoreCase, summarizeScores, tally };
