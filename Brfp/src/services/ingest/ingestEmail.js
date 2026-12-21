// Handles one received email (P1.5):
//
//   parse ─▶ already stored? ─▶ match to an invitation ─▶ sender check ─▶ store files ─▶ one transaction:
//            (skip)               (matchInvitation.js)                    raw .eml,      email_replies row,
//                                                                         allowed        proposal (upsert),
//                                                                         attachments    documents, invitation
//                                                                                        → responded
//   ─▶ after commit: queue the reply for scoring.
//
// What is kept:
// - matched, sender accepted: everything, filed under the vendor's proposal for that RFP;
// - matched, sender not accepted: kept for the buyer to look at ('sender_mismatch'), no proposal;
// - unmatched but clearly about an RFP (sent to a "+rfp-" address, or an RFP reference in the
//   subject): kept as 'unmatched', no proposal;
// - anything else in the mailbox (newsletters, private mail): not stored at all.
//
// Files are written before the transaction. If the transaction then fails, the files are
// orphans that the retry stores again under the same keys (storage is content-addressed).
//
// Returns what happened, for logs and tests. Throws only on errors worth retrying (database,
// storage, Redis); the caller then stops and retries this email later.
const { UniqueConstraintError, QueryTypes } = require('sequelize');
const { simpleParser } = require('mailparser');
const { sequelize } = require('../../config/db');
const { attachmentLimits } = require('../../config/env');
const EmailReply = require('../../models/EmailReply');
const Document = require('../../models/Document');
const RfpInvitation = require('../../models/RfpInvitation');
const storage = require('../storage');
const { queueReplyAnalysis } = require('../../queue/replyJobs');
const { queueDocuments } = require('../../queue/documentQueue');
const { matchInvitation } = require('./matchInvitation');
const { checkAttachment } = require('./attachmentRules');
const {
  normalizeMessageIds,
  extractReplyOnly,
  emailIdentity,
  replyTokens,
  mentionsRfpReference,
} = require('../../utils/emailParsing');
const logger = require('../../utils/logger').child({ module: 'mail-sync' });

// Every address the email was sent to, including the envelope headers some servers add.
function recipientAddresses(parsed) {
  const addresses = [];
  for (const field of [parsed.to, parsed.cc]) {
    for (const group of [field].flat()) addresses.push(...(group?.value || []).map((v) => v.address));
  }
  for (const header of ['delivered-to', 'x-original-to']) {
    const value = parsed.headers?.get(header);
    for (const item of [value].flat()) {
      if (typeof item === 'string') addresses.push(item);
      else if (item?.value) addresses.push(...item.value.map((v) => v.address));
    }
  }
  return addresses.filter(Boolean);
}

// The attachments to record: inline parts of an HTML body (signature logos) are skipped.
function attachmentsOf(parsed) {
  return (parsed.attachments || []).filter((a) => !a.related);
}

// Applies the attachment rules and stores the allowed files. Returns the documents' fields.
async function storeAttachments(attachments) {
  const limits = attachmentLimits();
  const documents = [];
  for (const [index, attachment] of attachments.entries()) {
    const content = attachment.content || Buffer.alloc(0);
    const verdict = checkAttachment(attachment, index, limits);
    const stored = verdict.status === 'stored' ? await storage.put('files', content) : null;
    documents.push({
      source: 'attachment',
      filename: attachment.filename || null,
      declared_mime_type: attachment.contentType || null,
      mime_type: verdict.mimeType ?? null,
      size_bytes: content.length,
      sha256: stored?.sha256 ?? storage.sha256(content),
      storage_key: stored?.key ?? null,
      status: verdict.status,
      reject_reason: verdict.reason ?? null,
      // Stored files wait for text extraction (P1.6); rejected ones have no text to read.
      text_status: verdict.status === 'stored' ? 'pending' : null,
    });
  }
  return documents;
}

// One proposal per (RFP, vendor): a new email from the same vendor adds to it and puts it back
// to 'received', since there is something new to look at.
async function upsertProposal(invitation, transaction) {
  const [row] = await sequelize.query(
    `INSERT INTO proposals (rfp_id, vendor_id, invitation_id, status, "createdAt", "updatedAt")
     VALUES (:rfpId, :vendorId, :invitationId, 'received', now(), now())
     ON CONFLICT (rfp_id, vendor_id) DO UPDATE SET
       status = 'received',
       invitation_id = COALESCE(proposals.invitation_id, EXCLUDED.invitation_id),
       "updatedAt" = now()
     RETURNING id`,
    {
      replacements: { rfpId: invitation.rfp_id, vendorId: invitation.vendor_id, invitationId: invitation.id },
      type: QueryTypes.SELECT,
      transaction,
    }
  );
  return row.id;
}

async function ingestEmail(raw) {
  let parsed;
  try {
    parsed = await simpleParser(raw);
  } catch (err) {
    // Retrying would fail the same way; skip it rather than block every email after it.
    logger.warn({ err, size: raw.length }, 'Email could not be parsed; skipped');
    return 'unparseable';
  }

  const messageId = emailIdentity(parsed.messageId, raw);
  const from = parsed.from?.value?.[0]?.address;
  if (!from) return 'no_sender';

  const referenceIds = [
    ...new Set([...normalizeMessageIds(parsed.inReplyTo), ...normalizeMessageIds(parsed.references)]),
  ];
  const tokens = replyTokens(recipientAddresses(parsed));
  const aboutAnRfp = tokens.length > 0 || mentionsRfpReference(parsed.subject);
  if (referenceIds.length === 0 && !aboutAnRfp) return 'not_a_reply';

  const existing = await EmailReply.findOne({ where: { message_id: messageId } });
  if (existing) {
    // Saved before but perhaps never queued (Redis was down, or the process stopped in between).
    if (existing.ai_status === 'pending') await queueReplyAnalysis(existing);
    logger.info({ replyId: existing.id }, 'Email already stored; skipped');
    return 'duplicate';
  }

  const match = await matchInvitation({ from, referenceIds, tokens });
  if (!match && !aboutAnRfp) return 'unrelated';

  const matchStatus = !match ? 'unmatched' : match.senderAccepted ? 'matched' : 'sender_mismatch';
  const { key: rawKey } = await storage.put('raw', raw);
  const attachments = await storeAttachments(attachmentsOf(parsed));
  const body = extractReplyOnly(parsed.text || '');

  let reply;
  let documentIds;
  try {
    reply = await sequelize.transaction(async (transaction) => {
      const created = await EmailReply.create(
        {
          invitation_id: matchStatus === 'matched' ? (match.invitation?.id ?? null) : null,
          message_id: messageId,
          vendor_email: from,
          subject: parsed.subject || '',
          body,
          received_at: parsed.date || new Date(),
          procurement_request_id: match?.rfpId ?? null,
          match_status: matchStatus,
          raw_storage_key: rawKey,
          // Only matched replies are scored; the others wait for the buyer.
          ai_status: matchStatus === 'matched' ? 'pending' : matchStatus,
        },
        { transaction }
      );

      const invitation = matchStatus === 'matched' ? match.invitation : null;
      const proposalId = invitation ? await upsertProposal(invitation, transaction) : null;
      const bodyBytes = Buffer.from(body, 'utf8');
      const documents = await Document.bulkCreate(
        [
          {
            source: 'email_body',
            mime_type: 'text/plain',
            size_bytes: bodyBytes.length,
            sha256: storage.sha256(bodyBytes),
            status: 'stored',
            text_status: 'pending',
          },
          ...attachments,
        ].map((doc) => ({ ...doc, proposal_id: proposalId, email_reply_id: created.id })),
        { transaction, returning: ['id', 'status'] }
      );
      documentIds = documents.filter((d) => d.status === 'stored').map((d) => d.id);

      // A reply proves the email arrived, also when sending was uncertain (failed).
      if (invitation && ['sent', 'failed'].includes(invitation.status)) {
        await RfpInvitation.update({ status: 'responded' }, { where: { id: invitation.id }, transaction });
      }
      return created;
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return 'duplicate'; // stored by a concurrent run
    throw err;
  }

  // Text extraction for every stored document, also of emails that wait for the buyer: their
  // text is ready if the buyer accepts them.
  await queueDocuments(documentIds);

  const ids = {
    replyId: reply.id,
    rfpId: match?.rfpId,
    invitationId: reply.invitation_id,
    via: match?.via,
    attachmentsStored: attachments.filter((a) => a.status === 'stored').length,
    attachmentsRejected: attachments.filter((a) => a.status === 'rejected').length,
  };
  if (matchStatus === 'unmatched') {
    logger.warn(ids, 'Email about an RFP matched no invitation; kept for the buyer');
    return 'unmatched';
  }
  if (matchStatus === 'sender_mismatch') {
    logger.warn(ids, 'Reply from a sender the RFP was not sent to; not scored');
    return 'sender_mismatch';
  }

  await queueReplyAnalysis(reply);
  logger.info(ids, 'Vendor reply saved');
  return 'stored';
}

module.exports = { ingestEmail, recipientAddresses };
