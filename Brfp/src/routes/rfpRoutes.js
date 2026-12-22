const router = require('express').Router();
const rfpController = require('../controllers/rfpController');
const evaluationController = require('../controllers/evaluationController');
const decisionController = require('../controllers/decisionController');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const v = require('../validators/rfps');

// Buyers write RFPs; evaluators may read them (admins always may). Organisation scoping comes
// with multi-tenancy: until then every buyer works on the organisation's RFPs.
const canRead = requireRole('buyer', 'evaluator');
const canWrite = requireRole('buyer');
const id = validate({ params: v.rfpIdParams });

router.post('/rfps', canWrite, validate({ body: v.createRfpBody }), rfpController.create);
router.get('/rfps', canRead, rfpController.list);
router.get('/rfps/:id', canRead, id, rfpController.get);
router.patch('/rfps/:id', canWrite, id, validate({ body: v.updateRfpBody }), rfpController.update);
router.put('/rfps/:id/requirements', canWrite, id, validate({ body: v.requirementsBody }), rfpController.putRequirements);
router.put('/rfps/:id/criteria', canWrite, id, validate({ body: v.criteriaBody }), rfpController.putCriteria);
router.post('/rfps/:id/answers', canWrite, id, validate({ body: v.answersBody }), rfpController.answer);
router.post('/rfps/:id/redraft', canWrite, id, rfpController.redraft);
router.post('/rfps/:id/approve', canWrite, id, rfpController.approve);
router.get('/rfps/:id/invitations', canRead, id, rfpController.listInvitations);
router.get('/rfps/:id/proposals', canRead, id, rfpController.listProposals);
router.post('/rfps/:id/invitations', canWrite, id, validate({ body: v.invitationsBody }), rfpController.sendInvitations);
// Evaluation (P1.9): buyers and evaluators run and read it; code scores, never the AI.
router.get('/rfps/:id/evaluations', canRead, id, evaluationController.list);
router.post('/rfps/:id/evaluations', canRead, id, evaluationController.run);
// "What if" weights (P2.6): calculated for buyers and evaluators, never stored.
router.post('/rfps/:id/evaluations/what-if', canRead, id, validate({ body: v.whatIfBody }), evaluationController.whatIfRanking);
// Decision (P1.10): buyers decide, evaluators only read. The history is read-only for both.
router.get('/rfps/:id/decision', canRead, id, decisionController.get);
router.post('/rfps/:id/decision', canWrite, id, validate({ body: v.decisionBody }), decisionController.create);
router.get('/rfps/:id/audit', canRead, id, decisionController.timeline);

module.exports = router;
