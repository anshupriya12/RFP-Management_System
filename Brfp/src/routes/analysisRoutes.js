const analysisController = require('../controllers/analysisController');
const validate = require('../middleware/validate');
const { procurementIdParams } = require('../validators/analysis');
const router = require('express').Router();

router.get('/get-procurements', analysisController.allRequests);
router.get(
  '/get-procurements/:procurementRequestId',
  validate({ params: procurementIdParams }),
  analysisController.getRepliesByProcurementId
);

module.exports = router;
