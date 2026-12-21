const procurementController = require('../controllers/procurementController');
const validate = require('../middleware/validate');
const { sendEmailBody } = require('../validators/procurement');
const router = require('express').Router();
const { requireRole } = require('../middleware/auth');

// Who may use these routes (admins always may). Login itself is checked in app.js.
// Creating and editing RFPs moved to /rfps (routes/rfpRoutes.js) in P1.3.
const canUse = requireRole('buyer');

router.post('/send-email', canUse, validate({ body: sendEmailBody }), procurementController.mail);

module.exports = router;
