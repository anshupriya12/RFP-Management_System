// The structure of an RFP's content, and the deterministic rules applied to every AI draft.
// Pure functions: no database, no AI. The AI interprets; this code decides.

// Sections every RFP has, in this order. Content may be empty until the buyer fills it in.
const SECTIONS = [
  { key: 'overview', title: 'Overview' },
  { key: 'scope_of_work', title: 'Scope of work', required: true },
  { key: 'deliverables', title: 'Deliverables', required: true },
  { key: 'timeline', title: 'Timeline and milestones', required: true },
  { key: 'vendor_qualifications', title: 'Vendor qualifications' },
  { key: 'submission_guidelines', title: 'Proposal submission guidelines' },
  { key: 'evaluation_notes', title: 'How proposals are evaluated' },
  { key: 'legal_and_compliance', title: 'Legal and compliance' },
];
const SECTION_KEYS = SECTIONS.map((s) => s.key);

const CATEGORIES = ['technical', 'commercial', 'delivery', 'warranty', 'payment'];
const COMPARATORS = ['>=', '<=', '=', 'includes'];

// Default evaluation criteria (roadmap §5.5). The buyer may change the weights; they must add
// up to 100 before the RFP can be approved.
const DEFAULT_CRITERIA = [
  { key: 'technical', weight: 35, method: 'requirements_met' },
  { key: 'price', weight: 30, method: 'lowest_price' },
  { key: 'delivery', weight: 15, method: 'delivery_days' },
  { key: 'warranty', weight: 10, method: 'warranty_years' },
  { key: 'payment_terms', weight: 10, method: 'payment_net_days' },
];
const CRITERIA_KEYS = DEFAULT_CRITERIA.map((c) => c.key);

const humanize = (key) => key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function textOf(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([k, v]) => `${humanize(k)}: ${textOf(v)}`)
      .join('\n');
  }
  return String(value);
}

// Sections as a list of { key, title, content, source }. RFPs from before P1.3 stored an
// object of AI fields; those are shown as they are, in their own order.
function normalizeSections(sections) {
  if (Array.isArray(sections)) {
    return sections.map((s) => ({
      key: s.key,
      title: s.title ?? SECTIONS.find((d) => d.key === s.key)?.title ?? humanize(s.key),
      content: s.content ?? null,
      source: s.source === 'user' ? 'user' : 'ai',
    }));
  }
  return Object.entries(sections || {}).map(([key, value]) => ({
    key,
    title: humanize(key),
    content: textOf(value) || null,
    source: 'ai',
  }));
}

// A question is closed once the buyer answered or dismissed it. Approval needs all closed.
const isClosed = (q) => Boolean(q.dismissed) || (typeof q.answer === 'string' && q.answer.trim() !== '');

// A real calendar date as YYYY-MM-DD (2026-02-30 is not: Date would roll it over to March).
const isValidDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// Turns validated AI output into RFP content, and adds a question for every value the RFP needs
// but does not have, whether or not the AI asked. Unknown values stay null; nothing is invented.
function finalizeDraft(draft) {
  const byKey = new Map(draft.sections.map((s) => [s.key, s.content?.trim() || null]));
  const sections = SECTIONS.map(({ key, title }) => ({ key, title, content: byKey.get(key) ?? null, source: 'ai' }));

  const requirements = draft.requirements.map((r, i) => ({
    position: i + 1,
    category: r.category,
    description: r.description.trim(),
    is_mandatory: r.is_mandatory,
    metric_key: r.metric_key || null,
    comparator: r.comparator ?? null,
    target_value: r.target_value ?? null,
    unit: r.unit || null,
    source: 'ai',
  }));

  const currency = draft.currency && /^[A-Z]{3}$/.test(draft.currency) ? draft.currency : null;
  const submission_deadline = draft.submission_deadline && isValidDate(draft.submission_deadline) ? draft.submission_deadline : null;

  const questions = [];
  const ask = (field, question, source) => {
    if (!questions.some((q) => q.field === field)) questions.push({ field, question, source });
  };
  for (const q of draft.clarification_questions) ask(q.field, q.question.trim(), 'ai');

  // Checks by code, in addition to the AI's own questions.
  for (const r of requirements) {
    if (r.comparator && (r.target_value === null || r.target_value === '')) {
      ask(`requirement:${r.position}`, `What value is required for: ${r.description}?`, 'system');
    }
  }
  if (draft.budget_amount === null || !currency) {
    ask('budget', 'What is the budget for this purchase, and in which currency?', 'system');
  }
  if (!submission_deadline) ask('submission_deadline', 'By what date must vendors submit their proposals?', 'system');
  for (const s of SECTIONS.filter((d) => d.required)) {
    if (!byKey.get(s.key)) ask(`section:${s.key}`, `Please describe the ${s.title.toLowerCase()}.`, 'system');
  }

  return {
    title: draft.title.trim().slice(0, 200),
    currency,
    budget_amount: currency ? draft.budget_amount : draft.budget_amount ?? null,
    submission_deadline,
    sections,
    requirements,
    questions,
  };
}

// Applies a finalized draft to an RFP's current content. What the buyer wrote or answered wins:
// - sections and requirements marked source 'user' are kept; AI ones are replaced;
// - title, currency, budget and deadline are only filled when empty (or on the first draft);
// - answered or dismissed questions are kept; open ones are replaced by the new questions,
//   except questions about something already answered.
function mergeDraft(current, draft, { firstDraft }) {
  const currentSections = normalizeSections(current.sections);
  const userSections = new Map(currentSections.filter((s) => s.source === 'user').map((s) => [s.key, s]));
  const sections = draft.sections.map((s) => userSections.get(s.key) ?? s);
  for (const s of currentSections) {
    if (s.source === 'user' && !sections.some((d) => d.key === s.key)) sections.push(s);
  }

  const userRequirements = (current.requirements || []).filter((r) => r.source === 'user');
  const requirements = [...userRequirements, ...draft.requirements].map((r, i) => ({ ...r, position: i + 1 }));

  const closed = (current.open_questions || []).filter(isClosed);
  const closedFields = new Set(closed.map((q) => q.field));
  let nextId = Math.max(0, ...(current.open_questions || []).map((q) => Number(String(q.id).slice(1)) || 0)) + 1;
  const fresh = draft.questions
    .filter((q) => !closedFields.has(q.field))
    .map((q) => ({ id: `q${nextId++}`, field: q.field, question: q.question, source: q.source, answer: null, dismissed: false }));

  const fill = (field) => (firstDraft || current[field] === null || current[field] === undefined ? draft[field] : current[field]);

  return {
    title: firstDraft ? draft.title : current.title,
    currency: fill('currency'),
    budget_amount: fill('budget_amount'),
    submission_deadline: fill('submission_deadline'),
    sections,
    requirements,
    open_questions: [...closed, ...fresh],
  };
}

module.exports = {
  SECTIONS,
  SECTION_KEYS,
  CATEGORIES,
  COMPARATORS,
  DEFAULT_CRITERIA,
  CRITERIA_KEYS,
  normalizeSections,
  isClosed,
  isValidDate,
  finalizeDraft,
  mergeDraft,
  textOf,
};
