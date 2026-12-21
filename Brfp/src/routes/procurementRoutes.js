const procurementController = require('../controllers/procurementController');
const validate = require('../middleware/validate');
const { saveTemplateBody, requestProposalBody, sendEmailBody } = require('../validators/procurement');
const router = require('express').Router();
const { requireRole } = require('../middleware/auth');

// Who may use these routes (admins always may). Login itself is checked in app.js.
const canUse = requireRole('buyer');

router.post('/template-items', canUse, validate({ body: saveTemplateBody }), procurementController.addTemplateItems);

router.post('/request-proposal', canUse, validate({ body: requestProposalBody }), procurementController.requestForProposal);

router.get('/template-items', canUse, procurementController.currentTemplate);

router.post('/send-email', canUse, validate({ body: sendEmailBody }), procurementController.mail);

module.exports = router;
