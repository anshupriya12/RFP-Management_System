// What the model is shown for a proposal (P1.7, shared with the evaluation since P1.12).
const { buildModelInput } = require('../../src/services/extraction/modelInput');

const page = (locator, content, low_text = false) => ({ locator, content, low_text });
const build = () =>
  buildModelInput({
    title: 'Laptops',
    requirements: [
      {
        id: 71,
        description: 'RAM',
        metric_key: 'ram_gb',
        comparator: '>=',
        target_value: 32,
        unit: 'GB',
        is_mandatory: true,
      },
      {
        id: 90,
        description: 'Colour',
        metric_key: null,
        comparator: null,
        target_value: null,
        unit: null,
      },
    ],
    documents: [
      { id: 501, source: 'email_body', filename: null, pages: [page('email body', 'Hello')] },
      {
        id: 502,
        source: 'attachment',
        filename: 'quote.pdf',
        pages: [page('page 1', 'A'), page('page 2', '', true)],
      },
      { id: 503, source: 'attachment', filename: null, pages: [page('rows 1-3', 'B')] },
    ],
  });

test('pages and requirements are labelled in order, and the labels map back to the records', () => {
  const { pages, requirements } = build();
  expect(pages.map((p) => [p.label, p.document_id, p.locator])).toEqual([
    ['P1', 501, 'email body'],
    ['P2', 502, 'page 1'],
    ['P3', 502, 'page 2'],
    ['P4', 503, 'rows 1-3'],
  ]);
  expect(requirements.map((r) => [r.label, r.id])).toEqual([
    ['R1', 71],
    ['R2', 90],
  ]);
});

// The exact JSON: the worker hashes it, so another key or order would make every proposal
// already extracted look changed, and be sent to the AI again.
test('the model sees sources and text, never database ids, always as the same JSON', () => {
  expect(JSON.stringify(build().input)).toBe(
    JSON.stringify({
      rfp: {
        title: 'Laptops',
        requirements: [
          {
            label: 'R1',
            description: 'RAM',
            metric_key: 'ram_gb',
            comparator: '>=',
            target_value: 32,
            unit: 'GB',
          },
          {
            label: 'R2',
            description: 'Colour',
            metric_key: null,
            comparator: null,
            target_value: null,
            unit: null,
          },
        ],
      },
      pages: [
        { label: 'P1', content: 'Hello', low_text: false, source: 'email text, email body' },
        { label: 'P2', content: 'A', low_text: false, source: 'quote.pdf, page 1' },
        { label: 'P3', content: '', low_text: true, source: 'quote.pdf, page 2' },
        { label: 'P4', content: 'B', low_text: false, source: 'attachment 503, rows 1-3' },
      ],
    })
  );
});
