// The text report of one evaluation result (P1.12).
const percent = (part, whole) =>
  whole ? `${((100 * part) / whole).toFixed(1)}% (${part} of ${whole})` : 'none';

const GROUPS = {
  fields: 'Commercial fields',
  requirements: 'Requirements',
  line_items: 'Line items',
  text: 'Support terms (text, apart)',
};

const show = (value) => (value === null ? 'not stated' : JSON.stringify(value));

function report(result) {
  const { overall, by_group, by_field, mistakes } = result;
  const lines = [
    `Extraction accuracy: ${result.prompt}, ${result.model}, ${result.date}`,
    `${result.proposals} synthetic proposals; answers checked by a person: ${result.answers_checked_by_a_person} of ${result.proposals}`,
    '',
    `Correct                       ${percent(overall.correct, overall.total)}`,
    `Invented (not stated)         ${percent(overall.invented, overall.not_stated)}`,
    `Missed (stated)               ${percent(overall.missed, overall.stated)}`,
    `Evidence verified             ${percent(overall.verified, overall.given)}`,
    `Wrong but shown as verified   ${percent(overall.misleading, overall.verified)}`,
    '',
    ...Object.entries(GROUPS)
      .filter(([key]) => by_group[key])
      .map(
        ([key, name]) => `${name.padEnd(30)}${percent(by_group[key].correct, by_group[key].total)}`
      ),
    '',
    ...Object.entries(by_field).map(
      ([key, t]) => `  ${key.padEnd(28)}${percent(t.correct, t.total)}`
    ),
    '',
    mistakes.length ? 'Mistakes:' : 'No mistakes.',
    ...mistakes.map(
      (m) =>
        `  ${m.case_id}  ${m.label}  ${m.outcome}${m.misleading ? ', shown as verified' : ''}: expected ${show(m.expected)}, got ${show(m.got)}`
    ),
    '',
    `Tokens: ${result.input_tokens} in, ${result.output_tokens} out; ${result.average_seconds} s per proposal on average`,
  ];
  return lines.join('\n');
}

module.exports = { report };
