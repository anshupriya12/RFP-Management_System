// The model's input for one proposal (P1.7), from its documents' pages and the RFP's
// requirements. Pure: used by the worker (workers/proposalExtract.js) and by the accuracy
// evaluation (eval/extraction, P1.12), so both show the model exactly the same thing.
//
// The model sees pages labelled P1, P2… and requirements R1, R2…, never database ids; `pages`
// and `requirements` in the result map the labels back.
//
// The order of the keys matters: the worker's input_hash is taken over the JSON of `input`.
//
// documents: [{ id, source, filename, pages: [{ locator, content, low_text }] }]
function buildModelInput({ title, requirements, documents }) {
  const pages = documents
    .flatMap((doc) => {
      const name =
        doc.source === 'email_body' ? 'email text' : doc.filename || `attachment ${doc.id}`;
      return doc.pages.map((p) => ({ ...p, document_id: doc.id, source: `${name}, ${p.locator}` }));
    })
    .map((p, i) => ({
      label: `P${i + 1}`,
      document_id: p.document_id,
      locator: p.locator,
      content: p.content,
      low_text: p.low_text,
      source: p.source,
    }));
  const labelled = requirements.map((r, i) => ({
    label: `R${i + 1}`,
    id: r.id,
    description: r.description,
    metric_key: r.metric_key,
    comparator: r.comparator,
    target_value: r.target_value,
    unit: r.unit,
  }));
  const input = {
    rfp: { title: title ?? '', requirements: labelled.map(({ id, ...r }) => r) }, // eslint-disable-line no-unused-vars
    pages: pages.map(({ document_id, locator, ...p }) => p), // eslint-disable-line no-unused-vars
  };
  return { input, pages, requirements: labelled };
}

module.exports = { buildModelInput };
