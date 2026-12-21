// Text extraction job (P1.6, queue `document-process`): reads one stored document into pages
// of text (document_pages) and sets its text_status.
//
//   pending → ok         every page has text
//           → low_text   some page has almost none (scanned): OCR later (P2.4)
//           → failed     with text_error (see services/documents/pages.js)
//
// Idempotent: a document whose text was already read is left alone, and the pages are replaced
// in one transaction, so a job that runs twice leaves one set of pages. Parsing happens in a
// separate process (services/documents/runExtraction.js). Logs ids and counts, never text.
const fs = require('fs');
const { sequelize } = require('../config/db');
const Document = require('../models/Document');
const DocumentPage = require('../models/DocumentPage');
const EmailReply = require('../models/EmailReply');
const storage = require('../services/storage');
const { runExtraction } = require('../services/documents/runExtraction');
const { ExtractionError, toPages } = require('../services/documents/pages');
const { requestExtraction } = require('../services/extraction/extractionService');
const logger = require('../utils/logger').child({ module: 'document-process' });

// The extractor for each stored type (the MIME types attachmentRules.js assigns).
const KIND_BY_MIME = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'image/png': 'image',
  'image/jpeg': 'image',
};

async function readStoredFile(document) {
  let buffer;
  try {
    buffer = await fs.promises.readFile(storage.pathOf(document.storage_key));
  } catch {
    throw new ExtractionError('file_missing');
  }
  if (storage.sha256(buffer) !== document.sha256) throw new ExtractionError('checksum_mismatch');
  return buffer;
}

// The pages of one document, before cleaning: [{ locator, content }].
async function extract(document) {
  if (document.source === 'email_body') {
    const reply = await EmailReply.findByPk(document.email_reply_id, { attributes: ['body'] });
    return [{ locator: 'email body', content: reply?.body ?? '' }];
  }
  const kind = KIND_BY_MIME[document.mime_type];
  if (!kind) throw new ExtractionError('unsupported');
  const buffer = await readStoredFile(document);
  // An image has no text layer: one empty page, flagged for OCR.
  if (kind === 'image') return [{ locator: 'image', content: '' }];
  return runExtraction(kind, buffer);
}

// Writes the outcome, unless another run already did (the row is locked meanwhile).
async function saveOutcome(documentId, outcome) {
  return sequelize.transaction(async (transaction) => {
    const document = await Document.findByPk(documentId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!document || document.text_status !== 'pending') return false;
    await DocumentPage.destroy({ where: { document_id: documentId }, transaction });
    if (outcome.pages)
      await DocumentPage.bulkCreate(
        outcome.pages.map((p) => ({ ...p, document_id: documentId })),
        { transaction }
      );
    await document.update(
      {
        text_status: outcome.status,
        text_error: outcome.error ?? null,
        page_count: outcome.pages ? outcome.pages.length : null,
      },
      { transaction }
    );
    return true;
  });
}

async function processDocumentJob(job) {
  const documentId = job.data.document_id;
  const document = await Document.findByPk(documentId);
  if (!document || document.status !== 'stored' || document.text_status !== 'pending')
    return 'skipped';

  let outcome;
  try {
    let pages = toPages(await extract(document));
    // An email body is typed text, never a scan: a short or empty one needs no OCR.
    if (document.source === 'email_body') pages = pages.map((p) => ({ ...p, low_text: false }));
    outcome = { status: pages.some((p) => p.low_text) ? 'low_text' : 'ok', pages };
  } catch (err) {
    // Anything else (the database, the disk) is temporary: the job is retried.
    if (!(err instanceof ExtractionError)) throw err;
    outcome = { status: 'failed', error: err.code };
  }

  const saved = await saveOutcome(documentId, outcome);
  const ids = { documentId, jobId: job.id, status: outcome.status };
  if (outcome.status === 'failed')
    logger.warn({ ...ids, textError: outcome.error }, 'Document text could not be read');
  else
    logger.info(
      {
        ...ids,
        pages: outcome.pages.length,
        lowTextPages: outcome.pages.filter((p) => p.low_text).length,
        saved,
      },
      'Document text read'
    );
  // The last document of a proposal to be read starts its extraction (P1.7). The document is
  // done either way: if queueing fails, the worker's start-up requeue picks the proposal up.
  if (saved && document.proposal_id) {
    try {
      await requestExtraction(document.proposal_id);
    } catch (err) {
      logger.warn({ err: { name: err?.name }, documentId, proposalId: document.proposal_id }, 'Could not request proposal extraction');
    }
  }
  return outcome.status;
}

// Called when a job has failed for good (its retries used up): the document shows as failed
// instead of waiting forever.
async function handleFailedDocumentJob(job, err) {
  const documentId = job?.data?.document_id;
  logger.error(
    {
      err: { name: err?.name, code: err?.code },
      jobId: job?.id,
      documentId,
      attemptsMade: job?.attemptsMade,
    },
    'Document job failed'
  );
  if (!documentId || job.attemptsMade < (job.opts?.attempts ?? 1)) return;
  await Document.update(
    { text_status: 'failed', text_error: 'processing_failed' },
    { where: { id: documentId, text_status: 'pending' } }
  );
}

module.exports = { processDocumentJob, handleFailedDocumentJob, KIND_BY_MIME };
