const procurementController = require('../controllers/procurementController');
const validate = require('../middleware/validate');
const { saveTemplateBody, requestProposalBody, sendEmailBody } = require('../validators/procurement');
const router = require('express').Router();

router.post('/template-items', validate({ body: saveTemplateBody }), procurementController.addTemplateItems);

router.post('/request-proposal', validate({ body: requestProposalBody }), procurementController.requestForProposal);

router.get('/template-items', procurementController.currentTemplate);

router.post('/send-email', validate({ body: sendEmailBody }), procurementController.mail);

module.exports = router;
