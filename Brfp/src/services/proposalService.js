// Proposals received for an RFP and their documents (P1.5), as shown to buyers and evaluators.
// Read-only for now: reviewing proposals comes with P1.8.
const ProcurementRequest = require('../models/procurementRequest');
const { Proposal, Vendor, Document, DocumentPage, EmailReply } = require('../models/index');
const AppError = require('../utils/AppError');
const { summariesFor } = require('./extraction/extractionService');

// What the client sees of a document: never the storage key, the hash or the email text.
function documentView(doc) {
  return {
    id: doc.id,
    source: doc.source,
    filename: doc.filename,
    mime_type: doc.mime_type,
    size_bytes: doc.size_bytes,
    status: doc.status,
    reject_reason: doc.reject_reason,
    received_at: doc.emailReply?.received_at ?? doc.createdAt,
    downloadable: doc.status === 'stored' && Boolean(doc.storage_key),
    // Text extraction (P1.6): pending | ok | low_text | failed, null for rejected files.
    text_status: doc.text_status,
    text_error: doc.text_error,
    page_count: doc.page_count,
  };
}

async function listProposals(rfpId) {
  const rfp = await ProcurementRequest.findByPk(rfpId, { attributes: ['id'] });
  if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');

  const proposals = await Proposal.findAll({
    where: { rfp_id: rfpId },
    include: [
      { model: Vendor, as: 'vendor', attributes: ['id', 'vendor_name', 'vendor_email'] },
      {
        model: Document,
        as: 'documents',
        include: [{ model: EmailReply, as: 'emailReply', attributes: ['received_at'] }],
      },
    ],
    order: [
      ['id', 'ASC'],
      [{ model: Document, as: 'documents' }, 'id', 'ASC'],
    ],
  });

  // Field counts of each proposal's current extraction (P1.7), null before the first one.
  const summaries = await summariesFor(proposals.map((p) => p.id));

  return proposals.map((p) => {
    const documents = p.documents.map(documentView);
    return {
      id: p.id,
      status: p.status,
      vendor: p.vendor ? { id: p.vendor.id, name: p.vendor.vendor_name, email: p.vendor.vendor_email } : null,
      last_received_at: documents.reduce((latest, d) => (!latest || d.received_at > latest ? d.received_at : latest), null),
      documents,
      extraction: summaries.get(p.id) ?? null,
    };
  });
}

// A document whose file can be downloaded, or a 404. Rejected attachments have no file.
async function documentForDownload(documentId) {
  const doc = await Document.findByPk(documentId);
  if (!doc || doc.status !== 'stored' || !doc.storage_key) {
    throw new AppError(404, 'NOT_FOUND', 'Document not found');
  }
  return doc;
}

// The text read from a stored document (P1.6), page by page with its locator. A rejected
// attachment has no text: 404, like its download.
async function documentPages(documentId) {
  const doc = await Document.findByPk(documentId, {
    attributes: ['id', 'filename', 'source', 'status', 'text_status', 'text_error', 'page_count'],
  });
  if (!doc || doc.status !== 'stored') throw new AppError(404, 'NOT_FOUND', 'Document not found');
  const pages = await DocumentPage.findAll({
    where: { document_id: doc.id },
    attributes: ['position', 'locator', 'content', 'char_count', 'low_text'],
    order: [['position', 'ASC']],
  });
  return {
    document: {
      id: doc.id,
      filename: doc.filename,
      source: doc.source,
      text_status: doc.text_status,
      text_error: doc.text_error,
      page_count: doc.page_count,
    },
    pages: pages.map((p) => p.get({ plain: true })),
  };
}

module.exports = { listProposals, documentForDownload, documentPages };
