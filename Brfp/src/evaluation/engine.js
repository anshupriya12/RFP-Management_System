// Deterministic evaluation of an RFP's proposals (P1.9). Pure: the same input always gives
// the same output, and no AI is involved. The service (services/evaluationService.js) loads
// the input and stores the result.
//
// input: {
//   rfp: { currency },
//   criteria: [{ key, weight, params }],              weights add up to 100
//   requirements: [{ id, category, description, is_mandatory, comparator, target_value, unit }],
//   proposals: [{ id, vendor, fields: [{ id, field_key, requirement_id, value, unit,
//                 verification, evidence_quote, evidence_locator }] }],
// }
// 1. Mandatory gate: a mandatory requirement not met, or not stated → disqualified.
// 2. The others get a 0–100 score per criterion (formulas.js), a weighted total and a rank.
// 3. Recommendation: the top-ranked proposal; a tie or a gap under CLOSE_GAP is marked close.
const { judge } = require('./requirements');
const { convert } = require('./units');
const F = require('./formulas');

const ENGINE_VERSION = 'v2'; // v2: a unit followed by other words is read ("months on-site")
const CLOSE_GAP = 2;
const DEFAULT_PREFERRED_NET_DAYS = 60;
const FACTS = [
  'total_price',
  'currency',
  'prices_include_tax',
  'tax_rate_percent',
  'delivery_days',
  'warranty_months',
  'payment_net_days',
  'advance_payment_percent',
];

const round2 = (n) => Math.round(n * 100) / 100;

// A numeric target of a requirement of this category and comparator, in `unit`.
function targetIn(requirements, category, comparator, unit, defaultUnit) {
  const values = requirements
    .filter(
      (r) =>
        r.category === category && r.comparator === comparator && typeof r.target_value === 'number'
    )
    .map((r) => convert(r.target_value, r.unit ?? defaultUnit, unit))
    .filter(Boolean)
    .map((c) => c.value);
  if (!values.length) return null;
  return comparator === '<=' ? Math.min(...values) : Math.max(...values); // the strictest
}

function factsOf(proposal) {
  const facts = {};
  const used = [];
  for (const key of FACTS) {
    const f = proposal.fields.find((x) => x.field_key === key);
    facts[key] = f?.value ?? null;
    if (f)
      used.push({
        key,
        field_id: f.id,
        value: f.value,
        unit: f.unit,
        verification: f.verification,
      });
  }
  return { facts, used };
}

function evaluate({ rfp, criteria, requirements, proposals }) {
  const params = Object.fromEntries(criteria.map((c) => [c.key, c.params ?? {}]));

  // 1. Requirements and the mandatory gate.
  const assessed = proposals.map((p) => {
    const judgments = requirements.map((r) => {
      const field = p.fields.find(
        (f) => f.field_key === 'requirement' && f.requirement_id === r.id
      );
      return {
        requirement_id: r.id,
        description: r.description,
        category: r.category,
        is_mandatory: r.is_mandatory,
        field_id: field?.id ?? null,
        quote: field?.evidence_quote ?? null,
        locator: field?.evidence_locator ?? null,
        ...judge(r, field),
      };
    });
    const failed = judgments.filter(
      (j) => j.is_mandatory && (j.result === 'not_met' || j.result === 'not_stated')
    );
    const unchecked = judgments.filter(
      (j) => j.is_mandatory && (j.result === 'cannot_compare' || j.result === 'no_target')
    );
    const { facts, used } = factsOf(p);
    return { proposal: p, judgments, failed, unchecked, facts, used };
  });
  const compliant = assessed.filter((a) => !a.failed.length);

  // 2. What the relative formulas compare against, among compliant proposals only.
  const currency =
    rfp.currency || mostCommon(compliant.map((a) => a.facts.currency).filter(Boolean)) || null;
  const prices = compliant
    .filter((a) => (a.facts.currency ?? currency) === currency)
    .map((a) => F.comparablePrice(a.facts)?.price)
    .filter((x) => typeof x === 'number');
  const days = compliant.map((a) => a.facts.delivery_days).filter((x) => typeof x === 'number');
  const months = compliant.map((a) => a.facts.warranty_months).filter((x) => typeof x === 'number');
  const context = {
    price: { lowest: prices.length ? Math.min(...prices) : null, currency },
    delivery: {
      requiredDays:
        params.delivery?.required_days ?? targetIn(requirements, 'delivery', '<=', 'day', 'day'),
      fastest: days.length ? Math.min(...days) : null,
    },
    warranty: {
      requiredMonths:
        params.warranty?.required_months ??
        targetIn(requirements, 'warranty', '>=', 'month', 'year'),
      longest: months.length ? Math.max(...months) : null,
    },
    payment_terms: {
      preferredNetDays: params.payment_terms?.preferred_net_days ?? DEFAULT_PREFERRED_NET_DAYS,
    },
  };

  const scoreOf = (key, a) => {
    switch (key) {
      case 'technical':
        return F.technicalScore(a.judgments.filter((j) => j.category === 'technical'));
      case 'price':
        return F.priceScore(a.facts, context.price);
      case 'delivery':
        return F.deliveryScore(a.facts, context.delivery);
      case 'warranty':
        return F.warrantyScore(a.facts, context.warranty);
      case 'payment_terms':
        return F.paymentScore(a.facts, context.payment_terms);
      default:
        return {
          score: 0,
          explanation: `Unknown criterion "${key}": 0`,
          flags: ['Unknown criterion'],
        };
    }
  };

  const results = assessed.map((a) => {
    const base = {
      proposal_id: a.proposal.id,
      vendor: a.proposal.vendor ?? null,
      requirements: a.judgments,
      inputs: a.used,
    };
    if (a.failed.length) {
      return {
        ...base,
        status: 'disqualified',
        rank: null,
        total: null,
        reasons: a.failed.map((j) => ({
          requirement_id: j.requirement_id,
          text: `Mandatory requirement "${j.description}" ${j.result === 'not_stated' ? 'not stated' : 'not met'}: ${j.explanation}`,
          quote: j.quote,
          locator: j.locator,
          field_id: j.field_id,
        })),
        scores: [],
      };
    }
    const scores = criteria.map((c) => {
      const s = scoreOf(c.key, a);
      const weight = Number(c.weight);
      return {
        criterion_key: c.key,
        weight,
        score: s.score,
        weighted: (s.score * weight) / 100,
        explanation: s.explanation,
        flags: s.flags,
      };
    });
    const reasons = a.unchecked.map((j) => ({
      requirement_id: j.requirement_id,
      text: `Mandatory requirement "${j.description}" could not be checked by code: check it by hand (${j.explanation})`,
      quote: j.quote,
      locator: j.locator,
      field_id: j.field_id,
    }));
    return {
      ...base,
      status: 'ranked',
      total: scores.reduce((sum, s) => sum + s.weighted, 0),
      reasons,
      scores,
    };
  });

  // 3. Ranking: by unrounded total; equal totals (to 2 decimals) share a rank.
  const ranked = results.filter((r) => r.status === 'ranked').sort((x, y) => y.total - x.total);
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1];
    r.rank = prev && round2(prev.total) === round2(r.total) ? prev.rank : i + 1;
  });
  const [first, second] = ranked;
  const recommendation = first
    ? {
        proposal_id: first.proposal_id,
        total: round2(first.total),
        gap: second ? round2(first.total - second.total) : null,
        close: Boolean(second && first.total - second.total < CLOSE_GAP),
        tie: Boolean(second && second.rank === first.rank),
      }
    : null;

  for (const r of results) {
    if (r.total !== null) r.total = round2(r.total);
    for (const s of r.scores) {
      s.score = round2(s.score);
      s.weighted = round2(s.weighted);
    }
  }
  const order = { ranked: 0, disqualified: 1 };
  results.sort(
    (x, y) =>
      order[x.status] - order[y.status] ||
      (x.rank ?? 0) - (y.rank ?? 0) ||
      x.proposal_id - y.proposal_id
  );

  return {
    engine_version: ENGINE_VERSION,
    context: {
      currency,
      required_delivery_days: context.delivery.requiredDays,
      required_warranty_months: context.warranty.requiredMonths,
      preferred_net_days: context.payment_terms.preferredNetDays,
    },
    results,
    recommendation,
  };
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = null;
  for (const [v, n] of counts) if (best === null || n > counts.get(best)) best = v;
  return best;
}

module.exports = { evaluate, ENGINE_VERSION, CLOSE_GAP };
