// Writes the example proposals and the checklist from sources.js and answers.js (P1.12):
//   npm run eval:build
// Run it after changing either file; the results in results/ are for the files as they were.
const fs = require('fs');
const path = require('path');
const { CASES, RFPS, answers, DOCUMENTS_DIR } = require('./dataset');
const { buildFile } = require('./files');

const cell = (text) => String(text).replace(/\|/g, '\\|');
const shown = (value, unit) =>
  `${Array.isArray(value) ? `mentions ${value.join(' or ')}` : value}${unit ? ` ${unit}` : ''}`;

function answerRow(name, answer) {
  if (!answer) return `| ${name} | *not stated* | |`;
  const [value, quote, unit] = answer;
  return `| ${name} | ${cell(shown(value, unit))} | ${cell(quote)} |`;
}

function checklist() {
  const parts = [
    '# Checklist: are the answers right?',
    '',
    'Written by `npm run eval:build`; do not edit it by hand. For each proposal, open its files and compare them with the table: is every value right, and is "not stated" really not in the documents? Correct mistakes in `answers.js`, put your name in `checked_by`, and run `npm run eval:build` again.',
  ];
  for (const { id, rfp, tests, files } of CASES) {
    const { checked_by, fields, line_items, requirements } = answers[id];
    parts.push(
      '',
      `## ${id}`,
      '',
      `Tests: ${tests}. Files: ${Object.keys(files)
        .map((f) => `[${f}](documents/${id}/${f})`)
        .join(', ')}. Checked by: ${checked_by ?? '**nobody yet**'}.`,
      '',
      '| Value | Correct answer | Where it says so |',
      '|---|---|---|',
      ...Object.entries(fields).map(([key, a]) => answerRow(key, a)),
      ...Object.entries(requirements).map(([label, a]) =>
        answerRow(`${label}: ${RFPS[rfp].requirements[label.slice(1) - 1].description}`, a)
      ),
      '',
      Array.isArray(line_items)
        ? `Line items: ${line_items.map(([d, q, u, t]) => `"${d}" ${q} × ${u} = ${t}`).join('; ') || 'none'}.`
        : 'Line items: not scored.'
    );
  }
  return `${parts.join('\n')}\n`;
}

function build() {
  for (const { id, files } of CASES) {
    const dir = path.join(DOCUMENTS_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, source] of Object.entries(files))
      fs.writeFileSync(path.join(dir, name), buildFile(name, source));
  }
  fs.writeFileSync(path.join(__dirname, 'CHECKLIST.md'), checklist());
}

if (require.main === module) {
  build();
  console.log(`Wrote ${CASES.length} proposals and CHECKLIST.md`);
}

module.exports = { checklist };
