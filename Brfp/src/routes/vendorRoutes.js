const vendorController = require('../controllers/vendorController');
const validate = require('../middleware/validate');
const { createVendorBody, enterVendorBody } = require('../validators/vendor');
const router = require('express').Router();
const { requireRole } = require('../middleware/auth');

// Who may use these routes (admins always may). Login itself is checked in app.js.
const canUse = requireRole('buyer');

router.post('/create-vendor', canUse, validate({ body: createVendorBody }), vendorController.createVendor);
router.get('/start-chat-session', canUse, vendorController.startChat);
router.post('/enter-vendor', canUse, validate({ body: enterVendorBody }), vendorController.enterVendor);
router.get('/get-all-vendors', canUse, vendorController.getAllVendors);

module.exports = router;
