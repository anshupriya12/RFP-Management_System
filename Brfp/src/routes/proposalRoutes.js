const router = require('express').Router();
const proposalController = require('../controllers/proposalController');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const { proposalIdParams } = require('../validators/proposals');

// Proposals are read by the people who read RFPs; buyers may ask for a new extraction
// (no organisation scoping until multi-tenancy).
const id = validate({ params: proposalIdParams });
router.get('/proposals/:id/extraction', requireRole('buyer', 'evaluator'), id, proposalController.extraction);
router.post('/proposals/:id/extract', requireRole('buyer'), id, proposalController.extract);

module.exports = router;
