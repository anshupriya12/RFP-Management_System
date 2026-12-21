// Queue of text-extraction jobs (P1.6): one job per stored document, run by the worker process
// (workers/documentProcess.js). Used by mail ingestion (after an email is saved) and by the
// worker at start-up (documents still waiting). Opened on first use (queue/lazyQueue.js).
const { Op } = require('sequelize');
const { lazyQueue } = require('./lazyQueue');
const Document = require('../models/Document');

const { get: documentQueue, close: closeDocumentQueue } = lazyQueue('document-process');

// The job id makes BullMQ ignore a second job for a document already queued or running; the
// document's text_status ('pending') is what makes a job do the work.
async function queueDocuments(documentIds) {
  if (!documentIds.length) return;
  await documentQueue().addBulk(
    documentIds.map((id) => ({
      name: 'document-process',
      data: { document_id: id },
      opts: {
        jobId: `document-${id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    }))
  );
}

// Stored documents whose text was never read: saved while Redis was down, or stored before
// P1.6 (text_status null). Marks them pending and queues them.
async function requeuePendingDocuments() {
  const waiting = await Document.findAll({
    where: { status: 'stored', [Op.or]: [{ text_status: null }, { text_status: 'pending' }] },
    attributes: ['id'],
    order: [['id', 'ASC']],
  });
  const ids = waiting.map((d) => d.id);
  if (!ids.length) return 0;
  await Document.update({ text_status: 'pending' }, { where: { id: ids, text_status: null } });
  await queueDocuments(ids);
  return ids.length;
}

module.exports = { documentQueue, queueDocuments, requeuePendingDocuments, closeDocumentQueue };
