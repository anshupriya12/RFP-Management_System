const workflow = require('../services/rfpWorkflow');
const invitations = require('../services/invitationService');
const proposals = require('../services/proposalService');

const ok = (res, message, data, status = 200) => res.status(status).json({ success: true, message, data });

// Shown in the editor: the RFP and, for drafts, why it cannot be approved yet.
const withChecks = async (id) => {
  const rfp = await workflow.loadRfp(id);
  return { ...rfp, approval_problems: rfp.status === 'draft' ? workflow.approvalProblems(rfp) : [] };
};

const create = async (req, res) => {
  const rfp = await workflow.startDraft({ request: req.body.request, user: req.user });
  ok(res, 'Drafting started', { id: rfp.id, reference: rfp.reference, ai_draft_status: rfp.ai_draft_status }, 202);
};

const list = async (req, res) => ok(res, 'RFPs', await workflow.listRfps());

const get = async (req, res) => ok(res, 'RFP', await withChecks(req.params.id));

const update = async (req, res) => {
  await workflow.updateRfp(req.params.id, req.user, req.body);
  ok(res, 'RFP updated', await withChecks(req.params.id));
};

const putRequirements = async (req, res) => {
  await workflow.replaceRequirements(req.params.id, req.user, req.body.requirements);
  ok(res, 'Requirements saved', await withChecks(req.params.id));
};

const putCriteria = async (req, res) => {
  await workflow.setCriteria(req.params.id, req.user, req.body.criteria);
  ok(res, 'Weights saved', await withChecks(req.params.id));
};

const answer = async (req, res) => {
  await workflow.answerQuestions(req.params.id, req.user, req.body);
  ok(res, req.body.redraft ? 'Answers saved; drafting again' : 'Answers saved', await withChecks(req.params.id), req.body.redraft ? 202 : 200);
};

const redraft = async (req, res) => {
  await workflow.redraft(req.params.id, req.user);
  ok(res, 'Drafting again', await withChecks(req.params.id), 202);
};

const approve = async (req, res) => {
  await workflow.approve(req.params.id, req.user);
  ok(res, 'RFP approved', await withChecks(req.params.id));
};

const listInvitations = async (req, res) => ok(res, 'Invitations', await invitations.listInvitations(req.params.id));

// 202: the emails are sent by the worker; the editor polls listInvitations for the result.
const sendInvitations = async (req, res) => {
  const result = await invitations.sendInvitations(req.params.id, req.user, req.body.vendor_ids);
  const message = result.queued.length ? 'Sending started' : 'Nothing to send: these vendors already have this RFP';
  ok(res, message, result, result.queued.length ? 202 : 200);
};

const listProposals = async (req, res) => ok(res, 'Proposals', await proposals.listProposals(req.params.id));

module.exports = {
  create,
  list,
  get,
  update,
  putRequirements,
  putCriteria,
  answer,
  redraft,
  approve,
  listInvitations,
  sendInvitations,
  listProposals,
};
