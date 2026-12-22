// Which RFP invitation a received email answers (P1.5). Strongest evidence first:
//   1. its In-Reply-To / References headers name an invitation's Message-ID;
//   2. it was sent to an invitation's "+rfp-<token>" reply address (survives mail clients that
//      drop the reply headers, and vendors who write a new email instead of replying);
//   3. legacy: the RFP's old email_message_id list, for RFPs sent before P1.4.
// Then the sender is checked against the vendor (utils/emailParsing.acceptedSender): the
// address the RFP was sent to, or the vendor's address now if it changed since (P1.11).
//
// Returns null when nothing matches, or
//   { rfpId, invitation (or null for a legacy address without a vendor record), senderAccepted, via }.
const { Op } = require('sequelize');
const RfpInvitation = require('../../models/RfpInvitation');
const Vendor = require('../../models/vendorModel');
const ProcurementRequest = require('../../models/procurementRequest');
const { findInvitation } = require('../rfpService');
const { acceptedSender, findMatchingRequest } = require('../../utils/emailParsing');

async function byInvitation(invitation, from, via) {
  const vendor = await Vendor.findByPk(invitation.vendor_id, { attributes: ['vendor_email'] });
  return {
    rfpId: invitation.rfp_id,
    invitation,
    senderAccepted: acceptedSender(from, [invitation.sent_to_email, vendor?.vendor_email]) !== null,
    via,
  };
}

// referenceIds: normalised In-Reply-To + References (In-Reply-To first); tokens: reply tokens
// found in the recipient addresses.
async function matchInvitation({ from, referenceIds, tokens }) {
  if (referenceIds.length) {
    const invitations = await RfpInvitation.findAll({ where: { outbound_message_id: { [Op.in]: referenceIds } } });
    if (invitations.length) {
      // The email it directly replies to wins over older ones in the thread.
      const rank = (inv) => referenceIds.indexOf(inv.outbound_message_id);
      invitations.sort((a, b) => rank(a) - rank(b));
      return byInvitation(invitations[0], from, 'message_id');
    }
  }

  if (tokens.length) {
    const invitation = await RfpInvitation.findOne({ where: { reply_token: { [Op.in]: tokens } }, order: [['id', 'ASC']] });
    if (invitation) return byInvitation(invitation, from, 'reply_token');
  }

  if (referenceIds.length) {
    const requests = await ProcurementRequest.findAll({
      attributes: ['id', 'email_message_id', 'sent_vendors'],
      where: { email_message_id: { [Op.ne]: null } },
    });
    const request = findMatchingRequest(requests, referenceIds);
    if (request) {
      const invitedAddress = acceptedSender(from, request.sent_vendors);
      return {
        rfpId: request.id,
        invitation: invitedAddress ? await findInvitation(request.id, invitedAddress) : null,
        senderAccepted: invitedAddress !== null,
        via: 'legacy',
      };
    }
  }

  return null;
}

module.exports = { matchInvitation };
