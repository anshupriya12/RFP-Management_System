const router = require('express').Router();
const documentController = require('../controllers/documentController');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const { documentIdParams } = require('../validators/documents');

// Vendor documents are read by the people who read RFPs (no organisation
// scoping until multi-tenancy).
router.get('/documents/:id/download', requireRole('buyer', 'evaluator'), validate({ params: documentIdParams }), documentController.download);
router.get('/documents/:id/pages', requireRole('buyer', 'evaluator'), validate({ params: documentIdParams }), documentController.pages);

module.exports = router;
