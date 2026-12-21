// Proposal extraction job (P1.7, queue `proposal-extract`): reads all pages of a proposal's
// documents, asks the AI for the facts with evidence, checks them in code
// (services/extraction/verify.js) and stores the run. processing → needs_review | failed.
//
// - The model sees pages labelled P1, P2… and requirements R1, R2…, never database ids; code
//   maps the labels back, so evidence can only point at this proposal's own pages.
// - No repeat calls: input_hash covers the prompt version, the model, the requirements and the
//   page texts. A succeeded run with the same hash means nothing changed: no AI call.
// - Logs ids, counts and tokens; never page text, quotes or values.
const crypto = require('crypto');
const { sequelize } = require('../config/db');
const {
  Proposal,
  ProposalExtraction,
  ExtractedField,
  Document,
  DocumentPage,
  ProcurementRequest,
  RfpRequirement,
} = require('../models/index');
const { generate, linkCalls, AiError } = require('../ai/client');
const { extractProposal } = require('../ai/prompts');
const { aiConfig } = require('../ai/config');
const { verifyExtraction, summarize } = require('../services/extraction/verify');
const { carryOverReviews } = require('../services/extraction/reviewRules');
const { audit } = require('../services/auditService');
const logger = require('../utils/logger').child({ module: 'proposal-extract' });

// About 100k tokens. A larger proposal fails visibly instead of being cut: a cut could drop the
// page with the price.
const MAX_INPUT_CHARS = 400_000;

// The model's input, built from the stored pages and requirements, plus what maps labels back.
async function buildInput(proposal) {
  const rfp = await ProcurementRequest.findByPk(proposal.rfp_id, { attributes: ['id', 'title'] });
  const requirements = await RfpRequirement.findAll({
    where: { rfp_id: proposal.rfp_id },
    order: [
      ['position', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  const documents = await Document.findAll({
    where: { proposal_id: proposal.id, status: 'stored' },
    attributes: ['id', 'source', 'filename'],
    order: [['id', 'ASC']],
  });
  const pages = await DocumentPage.findAll({
    where: { document_id: documents.map((d) => d.id) },
    attributes: ['document_id', 'position', 'locator', 'content', 'low_text'],
    order: [
      ['document_id', 'ASC'],
      ['position', 'ASC'],
    ],
  });
  const docById = new Map(documents.map((d) => [d.id, d]));
  const labelledPages = pages.map((p, i) => {
    const doc = docById.get(p.document_id);
    const name =
      doc.source === 'email_body' ? 'email text' : doc.filename || `attachment ${doc.id}`;
    return {
      label: `P${i + 1}`,
      document_id: p.document_id,
      locator: p.locator,
      content: p.content,
      low_text: p.low_text,
      source: `${name}, ${p.locator}`,
    };
  });
  const labelledRequirements = requirements.map((r, i) => ({
    label: `R${i + 1}`,
    id: r.id,
    description: r.description,
    metric_key: r.metric_key,
    comparator: r.comparator,
    target_value: r.target_value,
    unit: r.unit,
  }));
  const input = {
    rfp: { title: rfp?.title ?? '', requirements: labelledRequirements.map(({ id, ...r }) => r) }, // eslint-disable-line no-unused-vars
    pages: labelledPages.map(({ document_id, locator, ...p }) => p), // eslint-disable-line no-unused-vars
  };
  return { input, pages: labelledPages, requirements: labelledRequirements };
}

const hashOf = (model, input) =>
  crypto
    .createHash('sha256')
    .update(
      JSON.stringify({ prompt: `${extractProposal.id}@${extractProposal.version}`, model, input })
    )
    .digest('hex');

// Sets the proposal's status, unless something changed it meanwhile (a new email sets it back
// to 'received': the new documents will ask for another run).
const finishProposal = (proposalId, status, transaction) =>
  Proposal.update({ status }, { where: { id: proposalId, status: 'processing' }, transaction });

async function recordFailure(proposalId, meta, errorCode) {
  await sequelize.transaction(async (transaction) => {
    await ProposalExtraction.create(
      { proposal_id: proposalId, status: 'failed', error_code: errorCode, ...meta },
      { transaction }
    );
    await finishProposal(proposalId, 'failed', transaction);
  });
  logger.warn({ proposalId, errorCode }, 'Proposal extraction failed');
  return 'failed';
}

async function processExtractionJob(job) {
  const proposalId = job.data.proposal_id;
  const proposal = await Proposal.findByPk(proposalId);
  if (!proposal || proposal.status !== 'processing') return 'skipped';
  // A new email arrived after the job was queued: its documents ask for a new run when read.
  if (await Document.count({ where: { proposal_id: proposalId, text_status: 'pending' } }))
    return 'skipped';

  const model = aiConfig().model;
  const { input, pages, requirements } = await buildInput(proposal);
  const inputChars = input.pages.reduce((n, p) => n + p.content.length, 0);
  const meta = {
    prompt_id: extractProposal.id,
    prompt_version: extractProposal.version,
    model,
    input_hash: hashOf(model, input),
    page_count: pages.length,
    input_chars: inputChars,
  };

  if (!pages.some((p) => p.content.trim())) return recordFailure(proposalId, meta, 'no_text');
  if (inputChars > MAX_INPUT_CHARS) return recordFailure(proposalId, meta, 'input_too_large');

  const same = await ProposalExtraction.findOne({
    where: { proposal_id: proposalId, input_hash: meta.input_hash, status: 'succeeded' },
  });
  if (same) {
    await finishProposal(proposalId, 'needs_review');
    logger.info(
      { proposalId, extractionId: same.id },
      'Proposal unchanged since its last extraction; no AI call'
    );
    return 'unchanged';
  }

  let result;
  try {
    result = await generate({
      prompt: extractProposal,
      input,
      entity: { type: 'proposal', id: proposalId },
    });
  } catch (err) {
    // Invalid output (after its repair) or a rejected request will not improve with a retry.
    if (err instanceof AiError && !err.retryable)
      return recordFailure(proposalId, meta, `ai_${err.code}`);
    throw err; // temporary: retried by the queue
  }

  const verified = verifyExtraction(result.data, { pages, requirements });
  let carried = 0;
  const extraction = await sequelize.transaction(async (transaction) => {
    // People's reviews of the previous run are kept where the AI found the same thing (P1.8).
    const previous = await ProposalExtraction.findOne({
      where: { proposal_id: proposalId, status: 'succeeded' },
      order: [['id', 'DESC']],
      attributes: ['id'],
      transaction,
    });
    const reviewed = previous
      ? await ExtractedField.findAll({
          where: {
            extraction_id: previous.id,
            verification: ['human_verified', 'human_edited'],
          },
          transaction,
        })
      : [];
    const carriedOver = carryOverReviews(verified, reviewed);
    carried = carriedOver.carried;

    const run = await ProposalExtraction.create(
      { proposal_id: proposalId, status: 'succeeded', ...meta },
      { transaction }
    );
    await ExtractedField.bulkCreate(
      carriedOver.rows.map((r) => ({ ...r, extraction_id: run.id, proposal_id: proposalId })),
      { transaction }
    );
    if (carried) {
      await audit(
        {
          actor: null,
          action: 'extraction.reviews_carried_over',
          entity: { type: 'proposal_extraction', id: run.id },
          after: { from_extraction_id: previous.id, fields: carried },
        },
        { transaction }
      );
    }
    await finishProposal(proposalId, 'needs_review', transaction);
    return run;
  });
  await linkCalls(result.callIds, { type: 'proposal_extraction', id: extraction.id });

  logger.info(
    {
      proposalId,
      extractionId: extraction.id,
      pages: pages.length,
      inputChars,
      reviewsCarriedOver: carried,
      ...summarize(verified),
    },
    'Proposal extracted'
  );
  return 'extracted';
}

// After its retries are used up (the AI service kept failing), the proposal shows as failed
// and the buyer can ask again.
async function handleFailedExtractionJob(job, err) {
  const proposalId = job?.data?.proposal_id;
  logger.error(
    {
      err: { name: err?.name, code: err?.code },
      jobId: job?.id,
      proposalId,
      attemptsMade: job?.attemptsMade,
    },
    'Extraction job failed'
  );
  if (!proposalId || job.attemptsMade < (job.opts?.attempts ?? 1)) return;
  await finishProposal(proposalId, 'failed');
}

module.exports = { processExtractionJob, handleFailedExtractionJob, MAX_INPUT_CHARS };
