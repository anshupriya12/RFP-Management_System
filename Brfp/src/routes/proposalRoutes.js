const router = require('express').Router();
const proposalController = require('../controllers/proposalController');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const { proposalIdParams, fieldIdParams, reviewFieldBody } = require('../validators/proposals');

// Proposals are read by the people who read RFPs; buyers may ask for a new extraction
// (no organisation scoping until multi-tenancy).
const id = validate({ params: proposalIdParams });
router.get('/proposals/:id/extraction', requireRole('buyer', 'evaluator'), id, proposalController.extraction);
router.post('/proposals/:id/extract', requireRole('buyer'), id, proposalController.extract);
// Review (P1.8): the people who read proposals check the values.
router.patch(
  '/extracted-fields/:id',
  requireRole('buyer', 'evaluator'),
  validate({ params: fieldIdParams, body: reviewFieldBody }),
  proposalController.review
);
router.post(
  '/proposals/:id/review-complete',
  requireRole('buyer', 'evaluator'),
  id,
  proposalController.reviewComplete
);

module.exports = router;
