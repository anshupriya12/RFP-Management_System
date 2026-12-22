// The fields extracted from a proposal (P1.7), shared by the prompt's schema
// (ai/prompts/extractProposal.vN.js) and the verification (verify.js).
//
// check: how code verifies a value against its quote
//   'number'  the number must appear in the quote as written ("62,500" for 62500)
//   'quote'   only the quote is checked: the model converted the value ("3 years" → 36 months),
//             or it is text, a yes/no or a currency
// unit: the fixed unit the value is stored in ('currency' means the proposal's currency).
const FIELDS = [
  {
    key: 'currency',
    type: 'currency',
    check: 'quote',
    describe: 'ISO 4217 code of the prices, e.g. USD, EUR, INR',
  },
  {
    key: 'total_price',
    type: 'number',
    check: 'number',
    unit: 'currency',
    describe: 'total price of the whole offer',
  },
  {
    key: 'prices_include_tax',
    type: 'boolean',
    check: 'quote',
    describe: 'true if the prices include tax/VAT/GST, false if they exclude it',
  },
  {
    key: 'tax_rate_percent',
    type: 'number',
    check: 'number',
    unit: '%',
    describe: 'tax/VAT/GST rate in percent',
  },
  {
    key: 'delivery_days',
    type: 'number',
    check: 'quote',
    unit: 'days',
    describe: 'delivery time in calendar days (convert weeks/months: 1 week = 7, 1 month = 30)',
  },
  {
    key: 'warranty_months',
    type: 'number',
    check: 'quote',
    unit: 'months',
    describe: 'warranty period in months (1 year = 12)',
  },
  {
    key: 'support_terms',
    type: 'text',
    check: 'quote',
    describe: 'support or maintenance offered, in a short phrase',
  },
  {
    key: 'payment_net_days',
    type: 'number',
    check: 'quote',
    unit: 'days',
    describe: 'days after invoice/delivery the payment is due (net 30 = 30)',
  },
  {
    key: 'advance_payment_percent',
    type: 'number',
    check: 'number',
    unit: '%',
    describe: 'advance payment required, in percent of the total (0 if the vendor says none)',
  },
  {
    key: 'validity_days',
    type: 'number',
    check: 'quote',
    unit: 'days',
    describe: 'how long the offer is valid, in days',
  },
];

const MAX_LINE_ITEMS = 50;

module.exports = { FIELDS, MAX_LINE_ITEMS };
