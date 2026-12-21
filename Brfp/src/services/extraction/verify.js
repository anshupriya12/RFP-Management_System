// Checks what the model extracted against the stored text (P1.7). Pure functions: the
// verification status of every field is decided here, by code, never by the model
// (roadmap §4.5).
//
//   missing          the vendor did not state it (value null)
//   quote_not_found  no evidence, an unknown page label, or the quote is not on that page:
//                    the value may be invented
//   inconsistent     a number is not in its own quote, or the arithmetic does not add up
//   verified         the quote is on the page and the checks pass
const { FIELDS } = require('./fields');

// Arithmetic tolerance: 1% (rounding in vendors' tables), at least one cent.
const TOLERANCE = 0.01;

// Text compared the same way on both sides: Unicode compatibility form, lower case, typographic
// quotes and dashes made plain, table cell separators and all runs of spaces as one space.
function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function quoteOnPage(quote, content) {
  const q = normalize(quote);
  return q.length >= 2 && normalize(content).includes(q);
}

// Every number a vendor's text can mean: "62,500" → 62500 (and 62.5, in a country that writes
// decimals with a comma), "1.234,56" → 1234.56, "62 500" → 62500, "1,25,000" → 125000.
function numbersIn(text) {
  const values = new Set();
  const add = (digits) => {
    const n = Number(digits);
    if (Number.isFinite(n)) values.add(n);
  };
  const runs = String(text ?? '').match(/\d(?:[\d.,'\u00a0\u202f ]*\d)?/g) || [];
  for (const run of runs) {
    // The run as one number, and each part between spaces on its own ("50 900" is 50 and 900).
    const parts = [run, ...run.split(/[\u00a0\u202f ]+/)];
    for (const part of parts) {
      const compact = part.replace(/[\u00a0\u202f ']/g, '').replace(/ /g, '');
      add(compact.replace(/[.,]/g, ''));
      const last = Math.max(compact.lastIndexOf('.'), compact.lastIndexOf(','));
      if (last > 0)
        add(`${compact.slice(0, last).replace(/[.,]/g, '')}.${compact.slice(last + 1)}`);
    }
  }
  return values;
}

const close = (a, b) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * TOLERANCE);
const sameNumber = (a, b) => Math.abs(a - b) < 0.005;
const numberInQuote = (value, quote) => [...numbersIn(quote)].some((n) => sameNumber(n, value));

// Evidence → { document_id, locator, quote, status, note } using the pages the model was shown.
function checkEvidence(evidence, pages) {
  if (!evidence) return { status: 'quote_not_found', note: 'no evidence given' };
  const page = pages.get(evidence.page);
  const quote = evidence.quote;
  if (!page) return { quote, status: 'quote_not_found', note: 'unknown page label' };
  const located = { document_id: page.document_id, locator: page.locator, quote };
  if (!quoteOnPage(quote, page.content))
    return { ...located, status: 'quote_not_found', note: 'quote not found on the page' };
  return { ...located, status: 'verified' };
}

const isMissing = (value) => value === null || value === undefined || value === '';

// One stored row. `numbers`: the values that must appear in the quote as written.
function row({
  field_key,
  item_index = 0,
  requirement_id = null,
  value,
  unit = null,
  evidence,
  pages,
  numbers = [],
}) {
  const base = {
    field_key,
    item_index,
    requirement_id,
    value: isMissing(value) ? null : value,
    unit,
  };
  if (isMissing(value)) {
    return {
      ...base,
      evidence_document_id: null,
      evidence_locator: null,
      evidence_quote: null,
      verification: 'missing',
      verification_note: null,
    };
  }
  const checked = checkEvidence(evidence, pages);
  let status = checked.status;
  let note = checked.note ?? null;
  if (status === 'verified') {
    // 0 is often written in words ("no advance payment"): only the quote is checked for it.
    const absent = numbers.filter(
      (n) => typeof n === 'number' && n !== 0 && !numberInQuote(n, checked.quote)
    );
    if (absent.length) {
      status = 'inconsistent';
      note = `number not in the quote: ${absent.join(', ')}`;
    }
  }
  return {
    ...base,
    evidence_document_id: checked.document_id ?? null,
    evidence_locator: checked.locator ?? null,
    evidence_quote: checked.quote ?? null,
    verification: status,
    verification_note: note,
  };
}

// Marks a verified row inconsistent; a worse status (quote_not_found) is kept.
function flag(r, note) {
  if (r.verification === 'verified') {
    r.verification = 'inconsistent';
    r.verification_note = note;
  }
}

// data: the model's output (prompt schema). pages: [{ label, document_id, locator, content }].
// requirements: [{ label, id }]. Returns the rows to store in extracted_fields.
function verifyExtraction(data, { pages, requirements }) {
  const pageMap = new Map(pages.map((p) => [p.label, p]));
  const currency = data.fields.currency?.value ?? null;
  const unitOf = (f) => (f.unit === 'currency' ? currency : (f.unit ?? null));

  const fields = FIELDS.map((f) => {
    const { value, evidence } = data.fields[f.key] ?? {};
    return row({
      field_key: f.key,
      value,
      unit: isMissing(value) ? null : unitOf(f),
      evidence,
      pages: pageMap,
      numbers: f.check === 'number' ? [value] : [],
    });
  });

  const lineItems = data.line_items.map((item, i) => {
    const { evidence, ...value } = item;
    const r = row({
      field_key: 'line_item',
      item_index: i,
      value,
      unit: currency,
      evidence,
      pages: pageMap,
      numbers: [item.quantity, item.unit_price, item.line_total],
    });
    if (
      item.quantity !== null &&
      item.unit_price !== null &&
      item.line_total !== null &&
      !close(item.quantity * item.unit_price, item.line_total)
    ) {
      flag(r, 'quantity × unit price ≠ line total');
    }
    return r;
  });

  // The line totals must add up to the total price (or to it before tax).
  const total = fields.find((r) => r.field_key === 'total_price');
  const lineTotals = data.line_items.map((i) => i.line_total);
  if (total.value !== null && lineTotals.length && lineTotals.every((t) => t !== null)) {
    const sum = lineTotals.reduce((a, b) => a + b, 0);
    const rate = data.fields.tax_rate_percent?.value;
    const sums = [sum];
    if (typeof rate === 'number') sums.push(sum * (1 + rate / 100));
    if (!sums.some((s) => close(s, total.value)))
      flag(total, 'line totals do not add up to the total price');
  }

  const byLabel = new Map(requirements.map((r) => [r.label, r]));
  const answered = new Map();
  for (const item of data.requirements) {
    if (byLabel.has(item.requirement) && !answered.has(item.requirement))
      answered.set(item.requirement, item);
  }
  // One row per RFP requirement, also those the model left out: they are missing.
  const requirementRows = requirements.map((req, i) => {
    const item = answered.get(req.label);
    return row({
      field_key: 'requirement',
      item_index: i,
      requirement_id: req.id,
      value: item?.value ?? null,
      unit: item?.value === null || item?.value === undefined ? null : (item.unit ?? null),
      evidence: item?.evidence ?? null,
      pages: pageMap,
    });
  });

  return [...fields, ...lineItems, ...requirementRows];
}

// Counts by status, for logs and the proposals list.
function summarize(rows) {
  const counts = {
    total: rows.length,
    verified: 0,
    quote_not_found: 0,
    inconsistent: 0,
    conflicting: 0,
    missing: 0,
    human_verified: 0,
    human_edited: 0,
  };
  for (const r of rows) counts[r.verification] += 1;
  return counts;
}

module.exports = { verifyExtraction, summarize, normalize, quoteOnPage, numbersIn, numberInQuote };
