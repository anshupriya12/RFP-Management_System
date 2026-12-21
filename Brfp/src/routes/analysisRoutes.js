const analysisController = require('../controllers/analysisController');
const validate = require('../middleware/validate');
const { procurementIdParams } = require('../validators/analysis');
const router = require('express').Router();
const { requireRole } = require('../middleware/auth');

// Who may use these routes (admins always may). Login itself is checked in app.js.
const canUse = requireRole('buyer', 'evaluator');

router.get('/get-procurements', canUse, analysisController.allRequests);
router.get(
  '/get-procurements/:procurementRequestId',
  canUse,
  validate({ params: procurementIdParams }),
  analysisController.getRepliesByProcurementId
);

module.exports = router;
