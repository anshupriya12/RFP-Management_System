const analysisController = require('../controllers/analysisController');
const router = require('express').Router();

router.get('/get-procurements', analysisController.allRequests);
router.get('/get-procurements/:procurementRequestId', analysisController.getRepliesByProcurementId);

module.exports = router;
