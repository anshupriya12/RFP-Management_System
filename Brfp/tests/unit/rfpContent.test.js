// The deterministic rules applied to every AI draft (services/rfpContent.js).
const { finalizeDraft, mergeDraft, normalizeSections, SECTION_KEYS, isClosed } = require('../../src/services/rfpContent');

const aiDraft = (over = {}) => ({
  title: ' 50 laptops ',
  currency: 'INR',
  budget_amount: 4200000,
  submission_deadline: '2026-12-31',
  sections: [
    { key: 'scope_of_work', content: 'Supply 50 laptops' },
    { key: 'deliverables', content: '50 laptops, installed' },
    { key: 'timeline', content: 'Deliver within 30 days' },
  ],
  requirements: [
    { category: 'technical', description: 'RAM', is_mandatory: true, metric_key: 'ram_gb', comparator: '>=', target_value: 32, unit: 'GB' },
  ],
  clarification_questions: [],
  ...over,
});

describe('finalizeDraft', () => {
  test('returns every standard section in order, with null for those the AI left empty', () => {
    const d = finalizeDraft(aiDraft());
    expect(d.sections.map((s) => s.key)).toEqual(SECTION_KEYS);
    expect(d.sections.find((s) => s.key === 'overview')).toMatchObject({ content: null, source: 'ai' });
    expect(d.title).toBe('50 laptops');
    expect(d.questions).toEqual([]);
  });

  test('asks about every value the RFP needs but does not have, even when the AI did not ask', () => {
    const d = finalizeDraft(
      aiDraft({
        currency: null,
        submission_deadline: null,
        sections: [],
        requirements: [{ category: 'technical', description: 'Storage', is_mandatory: true, metric_key: 'ssd_gb', comparator: '>=', target_value: null, unit: 'GB' }],
      })
    );
    expect(d.questions.map((q) => [q.field, q.source])).toEqual([
      ['requirement:1', 'system'],
      ['budget', 'system'],
      ['submission_deadline', 'system'],
      ['section:scope_of_work', 'system'],
      ['section:deliverables', 'system'],
      ['section:timeline', 'system'],
    ]);
    expect(d.requirements[0].target_value).toBeNull(); // not invented
  });

  test('keeps the AI question when it already asked about the same field', () => {
    const d = finalizeDraft(aiDraft({ budget_amount: null, clarification_questions: [{ field: 'budget', question: 'Budget in INR?' }] }));
    expect(d.questions).toEqual([{ field: 'budget', question: 'Budget in INR?', source: 'ai' }]);
  });

  test('drops values in the wrong format instead of storing them', () => {
    const d = finalizeDraft(aiDraft({ currency: 'Rs.', submission_deadline: '31/12/2026' }));
    expect([d.currency, d.submission_deadline]).toEqual([null, null]);
  });
});

describe('mergeDraft', () => {
  const current = {
    title: 'My title',
    currency: 'USD',
    budget_amount: null,
    submission_deadline: null,
    sections: [
      { key: 'scope_of_work', title: 'Scope of work', content: 'Written by the buyer', source: 'user' },
      { key: 'timeline', title: 'Timeline and milestones', content: 'old AI text', source: 'ai' },
    ],
    requirements: [
      { position: 1, category: 'technical', description: 'Old AI requirement', source: 'ai' },
      { position: 2, category: 'warranty', description: 'Buyer requirement', source: 'user' },
    ],
    open_questions: [
      { id: 'q1', field: 'budget', question: 'Budget?', answer: '42 lakh', dismissed: false },
      { id: 'q2', field: 'section:overview', question: 'Overview?', answer: null, dismissed: true },
      { id: 'q3', field: 'submission_deadline', question: 'Deadline?', answer: null, dismissed: false },
    ],
  };

  const next = finalizeDraft(
    aiDraft({ budget_amount: null, clarification_questions: [{ field: 'budget', question: 'Budget again?' }, { field: 'x', question: 'New?' }] })
  );
  const merged = mergeDraft(current, next, { firstDraft: false });

  test('keeps what the buyer wrote and replaces what the AI wrote', () => {
    expect(merged.sections.find((s) => s.key === 'scope_of_work')).toMatchObject({ content: 'Written by the buyer', source: 'user' });
    expect(merged.sections.find((s) => s.key === 'timeline')).toMatchObject({ content: 'Deliver within 30 days', source: 'ai' });
    expect(merged.requirements.map((r) => [r.position, r.description])).toEqual([
      [1, 'Buyer requirement'],
      [2, 'RAM'],
    ]);
  });

  test('keeps the title and filled values, and fills only empty ones', () => {
    expect(merged.title).toBe('My title');
    expect(merged.currency).toBe('USD');
    expect(merged.submission_deadline).toBe('2026-12-31');
  });

  test('keeps answered and dismissed questions, does not ask them again, and numbers new ones after the last', () => {
    expect(merged.open_questions.map((q) => [q.id, q.field])).toEqual([
      ['q1', 'budget'],
      ['q2', 'section:overview'],
      ['q4', 'x'],
    ]);
    expect(merged.open_questions.every((q) => q.id !== 'q3')).toBe(true); // the deadline is now filled
  });

  test('on the first draft the AI title is used', () => {
    expect(mergeDraft({ ...current, requirements: [], sections: [], open_questions: [] }, next, { firstDraft: true }).title).toBe('50 laptops');
  });
});

test('normalizeSections shows RFPs from before P1.3 (an object of fields) as text sections', () => {
  expect(normalizeSections({ project_objective: 'Buy laptops', items: ['A', 'B'], terms: { net_days: 30 } })).toEqual([
    { key: 'project_objective', title: 'Project objective', content: 'Buy laptops', source: 'ai' },
    { key: 'items', title: 'Items', content: 'A\nB', source: 'ai' },
    { key: 'terms', title: 'Terms', content: 'Net days: 30', source: 'ai' },
  ]);
});

test('a question is closed when answered (not blank) or dismissed', () => {
  expect([{ answer: 'x' }, { answer: '  ' }, { answer: null, dismissed: true }, {}].map(isClosed)).toEqual([true, false, true, false]);
});
