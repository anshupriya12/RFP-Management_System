// The accuracy evaluation (P1.12) without the AI: is the dataset sound, and does the scoring
// notice every kind of mistake? The real documents go through the app's text extraction.
const fs = require('fs');
const path = require('path');
const { CASES, answers, DOCUMENTS_DIR, loadCase } = require('../../eval/extraction/dataset');
const { checklist } = require('../../eval/extraction/build');
const { buildFile } = require('../../eval/extraction/files');
const { scoreCase, summarizeScores } = require('../../eval/extraction/score');
const { report } = require('../../eval/extraction/report');
const { FIELDS } = require('../../src/services/extraction/fields');
const {
  verifyExtraction,
  quoteOnPage,
  numbersIn,
} = require('../../src/services/extraction/verify');
const { extractProposal } = require('../../src/ai/prompts');

let loaded;
beforeAll(async () => {
  loaded = await Promise.all(CASES.map(loadCase));
}, 60000);

const ids = CASES.map((c) => c.id);
const get = (id) => loaded.find((c) => c.id === id);
const pageOf = (example, quote) => example.pages.find((p) => quoteOnPage(quote, p.content));

// What a perfect AI would answer, in the prompt's output format.
function perfect(example) {
  const { fields, requirements, line_items } = example.answer;
  const found = (quote) => ({ page: pageOf(example, quote).label, quote });
  const none = { value: null, evidence: null };
  return {
    fields: Object.fromEntries(
      Object.entries(fields).map(([key, a]) => {
        if (!a) return [key, none];
        const value = Array.isArray(a[0]) ? `Offers ${a[0][0]}` : a[0];
        return [key, { value, evidence: found(a[1]) }];
      })
    ),
    line_items: (Array.isArray(line_items) ? line_items : []).map(
      ([description, quantity, unit_price, line_total]) => {
        const line = example.pages
          .flatMap((p) => p.content.split('\n').map((text) => ({ page: p.label, quote: text })))
          .find(
            ({ quote }) =>
              quote.toLowerCase().includes(description.toLowerCase()) &&
              [quantity, unit_price, line_total].every((n) => numbersIn(quote).has(n))
          );
        return { description, quantity, unit_price, line_total, evidence: line };
      }
    ),
    requirements: Object.entries(requirements).map(([requirement, a]) =>
      a
        ? { requirement, value: a[0], unit: a[2] ?? null, evidence: found(a[1]) }
        : { requirement, unit: null, ...none }
    ),
  };
}

const outcomes = (example, data) => scoreCase(example.answer, verifyExtraction(data, example));

describe('the dataset', () => {
  test('has 14 proposals in every format the app reads, each with a complete answer', () => {
    expect(CASES).toHaveLength(14);
    expect(Object.keys(answers)).toEqual(ids);
    const types = new Set(CASES.flatMap((c) => Object.keys(c.files).map((f) => path.extname(f))));
    expect([...types].sort()).toEqual(['.csv', '.docx', '.pdf', '.txt', '.xlsx']);
    for (const id of ids) {
      expect(Object.keys(answers[id].fields)).toEqual(FIELDS.map((f) => f.key));
      expect(Object.keys(answers[id].requirements)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5', 'R6']);
    }
  });

  test('the files and the checklist are up to date with their sources (npm run eval:build)', () => {
    for (const { id, files } of CASES)
      for (const [name, source] of Object.entries(files))
        expect(
          fs.readFileSync(path.join(DOCUMENTS_DIR, id, name)).equals(buildFile(name, source))
        ).toBe(true);
    const saved = path.join(DOCUMENTS_DIR, '..', 'CHECKLIST.md');
    expect(fs.readFileSync(saved, 'utf8')).toBe(checklist());
  });

  test.each(ids)(
    '%s: every answer is where the answers say, and numbers are in their quote',
    (id) => {
      const example = get(id);
      const { fields, requirements } = example.answer;
      for (const [key, a] of Object.entries({ ...fields, ...requirements })) {
        if (!a) continue;
        expect([key, a[1], Boolean(pageOf(example, a[1]))]).toEqual([key, a[1], true]);
        const written = FIELDS.find((f) => f.key === key)?.check === 'number' && a[0] !== 0;
        if (written) expect([key, numbersIn(a[1]).has(a[0])]).toEqual([key, true]);
      }
    }
  );

  // Also proves that the answers fit the prompt's schema and pass the app's own checks.
  test.each(ids)('%s: a perfect extraction scores 100%% and is fully verified', (id) => {
    const example = get(id);
    const data = perfect(example);
    expect(extractProposal.build(example.input).schema.safeParse(data).success).toBe(true);
    const scores = outcomes(example, data);
    expect(scores.filter((s) => s.outcome !== 'correct' || (s.given && !s.verified))).toEqual([]);
  });
});

describe('the scoring', () => {
  const clean = () => get('01-laptops-clean');
  const change = (edit, example = clean()) => {
    const data = structuredClone(perfect(example));
    edit(data);
    return outcomes(example, data).filter((s) => s.outcome !== 'correct');
  };

  test('a wrong number that is on the page is wrong, and misleading: the app shows it as verified', () => {
    const example = get('07-laptops-misleading-numbers');
    const page = pageOf(example, 'Subtotal').label;
    const mistakes = change((d) => {
      d.fields.total_price = { value: 60000, evidence: { page, quote: 'USD 60,000.00' } };
    }, example);
    expect(mistakes).toEqual([
      expect.objectContaining({
        key: 'total_price',
        outcome: 'wrong',
        misleading: true,
        expected: 64800,
        got: 60000,
      }),
    ]);
  });

  test('a wrong value whose quote is not on the page is wrong but not misleading', () => {
    const mistakes = change((d) => {
      d.fields.delivery_days = { value: 10, evidence: { page: 'P2', quote: 'Delivery: 10 days' } };
    });
    expect(mistakes).toEqual([
      expect.objectContaining({
        outcome: 'wrong',
        given: true,
        verified: false,
        misleading: false,
      }),
    ]);
  });

  test('invented and missed values', () => {
    const mistakes = change((d) => {
      d.fields.tax_rate_percent = { value: 8, evidence: null };
      d.fields.validity_days = { value: null, evidence: null };
      d.requirements = d.requirements.filter((r) => r.requirement !== 'R1');
    });
    expect(mistakes.map((s) => [s.label, s.outcome])).toEqual([
      ['tax_rate_percent', 'invented'],
      ['validity_days', 'missed'],
      ['requirement R1', 'missed'],
    ]);
  });

  test('0 and false are answers, not "not stated"', () => {
    const mistakes = change((d) => {
      d.fields.advance_payment_percent = { value: null, evidence: null };
      d.fields.prices_include_tax = { value: null, evidence: null };
    });
    expect(mistakes.map((s) => s.outcome)).toEqual(['missed', 'missed']);
  });

  test('requirements are read as the evaluation engine reads them', () => {
    const set = (value, unit) => (d) => Object.assign(d.requirements[0], { value, unit });
    expect(change(set('32 GB DDR5', null))).toEqual([]);
    expect(change(set(32768, 'MB'))).toEqual([]);
    expect(change(set(16, 'GB'))).toHaveLength(1);
    expect(change(set('about 32 GB', null))).toHaveLength(1);
    const yesNo = (value) => (d) => Object.assign(d.requirements[2], { value });
    expect(change(yesNo(true), get('09-support-clean'))).toEqual([]);
    expect(change(yesNo(true), get('10-support-words-and-weeks'))).toHaveLength(1);
  });

  test('line items: a wrong number, a missing row and an extra row', () => {
    const mistakes = change((d) => {
      d.line_items[0].unit_price = 1181;
      d.line_items[1] = { ...d.line_items[1], description: 'Mouse' };
    });
    expect(mistakes.map((s) => s.outcome)).toEqual(['wrong', 'missed', 'invented']);
    expect(change((d) => d.line_items.reverse())).toEqual([]); // the order does not matter
  });

  test('support terms: any of the words, counted apart from the overall accuracy', () => {
    const scores = outcomes(clean(), {
      ...perfect(clean()),
      fields: {
        ...perfect(clean()).fields,
        support_terms: { value: 'Carrier pigeon', evidence: null },
      },
    }).map((s) => ({ case_id: 'x', ...s }));
    const summary = summarizeScores(scores);
    expect(summary.by_group.text).toMatchObject({ total: 1, wrong: 1 });
    expect(summary.overall).toMatchObject({ total: 17, correct: 17, wrong: 0 });
  });

  test('the report gives every rate with its counts, and lists the mistakes', () => {
    const scores = [
      {
        case_id: 'a',
        group: 'fields',
        key: 'total_price',
        label: 'total_price',
        outcome: 'wrong',
        given: true,
        verified: true,
        misleading: true,
        expected: 5,
        got: 6,
      },
      {
        case_id: 'a',
        group: 'fields',
        key: 'currency',
        outcome: 'correct',
        given: true,
        verified: true,
        misleading: false,
        expected: 'USD',
        got: 'USD',
      },
      {
        case_id: 'a',
        group: 'fields',
        key: 'validity_days',
        outcome: 'invented',
        given: true,
        verified: false,
        misleading: false,
        expected: null,
        got: 9,
      },
      {
        case_id: 'a',
        group: 'fields',
        key: 'warranty_months',
        outcome: 'missed',
        given: false,
        verified: false,
        misleading: false,
        expected: 12,
        got: null,
      },
    ];
    const text = report({
      prompt: 'p@v1',
      model: 'm',
      date: 'd',
      proposals: 1,
      answers_checked_by_a_person: 0,
      input_tokens: 1,
      output_tokens: 2,
      average_seconds: 3,
      ...summarizeScores(scores),
      mistakes: scores.filter((s) => s.outcome !== 'correct'),
    });
    expect(text).toMatch(/Correct +25\.0% \(1 of 4\)/);
    expect(text).toMatch(/Invented \(not stated\) +100\.0% \(1 of 1\)/);
    expect(text).toMatch(/Missed \(stated\) +33\.3% \(1 of 3\)/);
    expect(text).toMatch(/Evidence verified +66\.7% \(2 of 3\)/);
    expect(text).toMatch(/Wrong but shown as verified +50\.0% \(1 of 2\)/);
    expect(text).toContain('a  total_price  wrong, shown as verified: expected 5, got 6');
    expect(text).toContain('expected not stated, got 9');
  });
});
