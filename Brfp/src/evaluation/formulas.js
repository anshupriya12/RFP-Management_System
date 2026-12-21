// The scoring formulas (roadmap §5.5), each 0–100 with a plain-language explanation and flags
// for anything a person should look at. Pure functions; `n` is the proposal's facts:
// { total_price, currency, prices_include_tax, tax_rate_percent, delivery_days,
//   warranty_months, payment_net_days, advance_payment_percent }, null when not stated.
const { fmt } = require('./requirements');

const result = (score, explanation, flags = []) => ({ score, explanation, flags });
const one = (n) => fmt(Math.round(n * 10) / 10);

// The price that is compared: including tax whenever that can be worked out.
function comparablePrice(n) {
  if (typeof n.total_price !== 'number' || n.total_price <= 0) return null;
  const flags = [];
  let price = n.total_price;
  let basis = 'as stated';
  if (n.prices_include_tax === true) basis = 'including tax';
  else if (n.prices_include_tax === false && typeof n.tax_rate_percent === 'number') {
    price = n.total_price * (1 + n.tax_rate_percent / 100);
    basis = `${fmt(n.total_price)} + ${fmt(n.tax_rate_percent)}% tax`;
  } else if (n.prices_include_tax === false)
    flags.push('Tax is not included and its rate is not stated: price compared as stated');
  else flags.push('Whether the price includes tax is not stated: price compared as stated');
  return { price, basis, flags };
}

// Lowest compliant price ÷ this price × 100. Prices in another currency are not compared
// (no automatic exchange rate): 0 and flagged for a person.
function priceScore(n, { lowest, currency }) {
  const p = comparablePrice(n);
  if (!p) return result(0, 'No total price stated: 0', ['Total price missing']);
  const cur = n.currency ?? currency;
  const flags = [...p.flags];
  if (!n.currency && currency) flags.push(`Currency not stated; ${currency} assumed`);
  if (currency && cur !== currency)
    return result(0, `Price in ${cur}, the comparison is in ${currency}: not compared by code`, [
      ...flags,
      `Different currency (${cur}): compare by hand`,
    ]);
  const score = (lowest / p.price) * 100;
  const basis = p.basis === 'as stated' || p.basis === 'including tax' ? '' : ` (${p.basis})`;
  return result(
    score,
    `Lowest compliant price ${fmt(lowest)} ÷ this price ${fmt(p.price)}${basis} × 100 = ${one(score)}`,
    flags
  );
}

// Within the required days → 100; then −(100 ÷ required) per extra day, never below 0.
// Without a required time: fastest ÷ this × 100.
function deliveryScore(n, { requiredDays, fastest }) {
  const d = n.delivery_days;
  if (typeof d !== 'number')
    return result(0, 'Delivery time not stated: 0', ['Delivery time missing']);
  if (requiredDays) {
    if (d <= requiredDays)
      return result(100, `${fmt(d)} days, within the required ${fmt(requiredDays)}: 100`);
    const late = d - requiredDays;
    const score = Math.max(0, 100 - (late * 100) / requiredDays);
    return result(
      score,
      `${fmt(d)} days, ${fmt(late)} over the required ${fmt(requiredDays)}: 100 − ${fmt(late)} × ${one(100 / requiredDays)} = ${one(score)}`
    );
  }
  const score = d === 0 ? 100 : (fastest / d) * 100;
  return result(
    score,
    `No required delivery time: fastest ${fmt(fastest)} days ÷ ${fmt(d)} × 100 = ${one(score)}`
  );
}

// At least the required warranty → 100; otherwise proportional. Without a requirement:
// this ÷ longest × 100.
function warrantyScore(n, { requiredMonths, longest }) {
  const w = n.warranty_months;
  if (typeof w !== 'number') return result(0, 'Warranty not stated: 0', ['Warranty missing']);
  if (requiredMonths) {
    if (w >= requiredMonths)
      return result(100, `${fmt(w)} months, meets the required ${fmt(requiredMonths)}: 100`);
    const score = (w / requiredMonths) * 100;
    return result(score, `${fmt(w)} of the required ${fmt(requiredMonths)} months: ${one(score)}`);
  }
  const score = longest > 0 ? (w / longest) * 100 : 0;
  return result(
    score,
    `No required warranty: ${fmt(w)} ÷ longest ${fmt(longest)} months × 100 = ${one(score)}`
  );
}

// Net days ÷ preferred net days × 100 (at most 100), reduced by the advance payment share.
function paymentScore(n, { preferredNetDays }) {
  const net = n.payment_net_days;
  if (typeof net !== 'number')
    return result(0, 'Payment terms not stated: 0', ['Payment terms missing']);
  const base = Math.min(net / preferredNetDays, 1) * 100;
  let explanation = `Net ${fmt(net)} days ÷ preferred ${fmt(preferredNetDays)} × 100 = ${one(base)}${base === 100 && net > preferredNetDays ? ' (capped)' : ''}`;
  const flags = [];
  let advance = n.advance_payment_percent;
  if (typeof advance !== 'number') {
    advance = 0;
    flags.push('Advance payment not stated; none assumed');
  }
  const score = base * (1 - Math.min(advance, 100) / 100);
  if (advance > 0)
    explanation += `; ${fmt(advance)}% paid in advance: × ${fmt(1 - advance / 100)} = ${one(score)}`;
  return result(score, explanation, flags);
}

// Share of the measurable technical requirements met.
function technicalScore(judgments) {
  const scored = judgments.filter((j) => j.result !== 'no_target');
  if (!scored.length)
    return result(100, 'No measurable technical requirements: 100 for every proposal', []);
  const met = scored.filter((j) => j.result === 'met').length;
  const score = (met / scored.length) * 100;
  const flags = [];
  const unsure = scored.filter((j) => j.result === 'cannot_compare').length;
  const missing = scored.filter((j) => j.result === 'not_stated').length;
  if (unsure) flags.push(`${unsure} requirement(s) could not be compared by code: check by hand`);
  if (missing) flags.push(`${missing} requirement(s) not stated by the vendor`);
  return result(
    score,
    `${met} of ${scored.length} measurable technical requirements met: ${one(score)}`,
    flags
  );
}

module.exports = {
  comparablePrice,
  priceScore,
  deliveryScore,
  warrantyScore,
  paymentScore,
  technicalScore,
};
