// Associations between models. Foreign keys (with their ON DELETE rules) are declared on the
// columns themselves, matching the migrations; associations added in P1.1 use
// `constraints: false` so they only serve queries and never change the schema.
const ProcurementRequest = require('./procurementRequest');
const EmailReply = require('./EmailReply');
const Vendor = require('./vendorModel');
const User = require('./User');
const RfpRequirement = require('./RfpRequirement');
const EvaluationCriterion = require('./EvaluationCriterion');
const RfpInvitation = require('./RfpInvitation');
const AiCall = require('./AiCall');
const AuditLog = require('./AuditLog');
const Proposal = require('./Proposal');
const Document = require('./Document');
const DocumentPage = require('./DocumentPage');
const ProposalExtraction = require('./ProposalExtraction');
const ExtractedField = require('./ExtractedField');
const Evaluation = require('./Evaluation');
const EvaluationResult = require('./EvaluationResult');
const EvaluationScore = require('./EvaluationScore');
const Decision = require('./Decision');

ProcurementRequest.hasMany(EmailReply, {
  foreignKey: 'procurement_request_id',
  as: 'replies',
});

EmailReply.belongsTo(ProcurementRequest, {
  foreignKey: 'procurement_request_id',
  as: 'procurementRequest',
});

const query = { constraints: false };

ProcurementRequest.belongsTo(User, { foreignKey: 'created_by', as: 'creator', ...query });
ProcurementRequest.belongsTo(User, { foreignKey: 'approved_by', as: 'approver', ...query });

ProcurementRequest.hasMany(RfpRequirement, { foreignKey: 'rfp_id', as: 'requirements', ...query });
RfpRequirement.belongsTo(ProcurementRequest, { foreignKey: 'rfp_id', as: 'rfp', ...query });

ProcurementRequest.hasMany(EvaluationCriterion, { foreignKey: 'rfp_id', as: 'criteria', ...query });
EvaluationCriterion.belongsTo(ProcurementRequest, { foreignKey: 'rfp_id', as: 'rfp', ...query });

ProcurementRequest.hasMany(RfpInvitation, { foreignKey: 'rfp_id', as: 'invitations', ...query });
RfpInvitation.belongsTo(ProcurementRequest, { foreignKey: 'rfp_id', as: 'rfp', ...query });
RfpInvitation.belongsTo(Vendor, { foreignKey: 'vendor_id', as: 'vendor', ...query });
Vendor.hasMany(RfpInvitation, { foreignKey: 'vendor_id', as: 'invitations', ...query });

RfpInvitation.hasMany(EmailReply, { foreignKey: 'invitation_id', as: 'replies', ...query });
EmailReply.belongsTo(RfpInvitation, { foreignKey: 'invitation_id', as: 'invitation', ...query });

ProcurementRequest.hasMany(Proposal, { foreignKey: 'rfp_id', as: 'proposals', ...query });
Proposal.belongsTo(ProcurementRequest, { foreignKey: 'rfp_id', as: 'rfp', ...query });
Proposal.belongsTo(Vendor, { foreignKey: 'vendor_id', as: 'vendor', ...query });
Proposal.belongsTo(RfpInvitation, { foreignKey: 'invitation_id', as: 'invitation', ...query });
Proposal.hasMany(Document, { foreignKey: 'proposal_id', as: 'documents', ...query });
Document.belongsTo(Proposal, { foreignKey: 'proposal_id', as: 'proposal', ...query });
EmailReply.hasMany(Document, { foreignKey: 'email_reply_id', as: 'documents', ...query });
Document.belongsTo(EmailReply, { foreignKey: 'email_reply_id', as: 'emailReply', ...query });
Document.hasMany(DocumentPage, { foreignKey: 'document_id', as: 'pages', ...query });
DocumentPage.belongsTo(Document, { foreignKey: 'document_id', as: 'document', ...query });
Proposal.hasMany(ProposalExtraction, { foreignKey: 'proposal_id', as: 'extractions', ...query });
ProposalExtraction.belongsTo(Proposal, { foreignKey: 'proposal_id', as: 'proposal', ...query });
ProposalExtraction.hasMany(ExtractedField, { foreignKey: 'extraction_id', as: 'fields', ...query });
ExtractedField.belongsTo(ProposalExtraction, { foreignKey: 'extraction_id', as: 'extraction', ...query });
ExtractedField.belongsTo(User, { foreignKey: 'reviewed_by_user_id', as: 'reviewer', ...query });
ProcurementRequest.hasMany(Evaluation, { foreignKey: 'rfp_id', as: 'evaluations', ...query });
Evaluation.belongsTo(User, { foreignKey: 'created_by', as: 'creator', ...query });
Evaluation.hasMany(EvaluationResult, { foreignKey: 'evaluation_id', as: 'results', ...query });
EvaluationResult.belongsTo(Proposal, { foreignKey: 'proposal_id', as: 'proposal', ...query });
EvaluationResult.hasMany(EvaluationScore, { foreignKey: 'result_id', as: 'scores', ...query });
ProcurementRequest.hasOne(Decision, { foreignKey: 'rfp_id', as: 'decision', ...query });
Decision.belongsTo(User, { foreignKey: 'decided_by', as: 'decider', ...query });
Decision.belongsTo(Proposal, { foreignKey: 'selected_proposal_id', as: 'selected', ...query });
Decision.belongsTo(Proposal, { foreignKey: 'recommended_proposal_id', as: 'recommended', ...query });
ExtractedField.belongsTo(Document, { foreignKey: 'evidence_document_id', as: 'evidenceDocument', ...query });
ExtractedField.belongsTo(RfpRequirement, { foreignKey: 'requirement_id', as: 'requirement', ...query });

AuditLog.belongsTo(User, { foreignKey: 'actor_user_id', as: 'actor', ...query });

module.exports = {
  ProcurementRequest,
  EmailReply,
  Vendor,
  User,
  RfpRequirement,
  EvaluationCriterion,
  RfpInvitation,
  AiCall,
  AuditLog,
  Proposal,
  Document,
  DocumentPage,
  ProposalExtraction,
  ExtractedField,
  Evaluation,
  EvaluationResult,
  EvaluationScore,
  Decision,
};
