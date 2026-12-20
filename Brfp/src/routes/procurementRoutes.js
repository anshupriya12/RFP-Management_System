const procurementController = require('../controllers/procurementController');
const router = require('express').Router();

router.post('/template-items', procurementController.addTemplateItems);

router.post('/request-proposal', procurementController.requestForProposal);

router.get('/template-items', procurementController.currentTemplate);

router.post('/send-email', procurementController.mail);

module.exports = router;
