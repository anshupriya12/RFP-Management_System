const vendorController = require('../controllers/vendorController');
const validate = require('../middleware/validate');
const { createVendorBody, enterVendorBody } = require('../validators/vendor');
const router = require('express').Router();

router.post('/create-vendor', validate({ body: createVendorBody }), vendorController.createVendor);
router.get('/start-chat-session', vendorController.startChat);
router.post('/enter-vendor', validate({ body: enterVendorBody }), vendorController.enterVendor);
router.get('/get-all-vendors', vendorController.getAllVendors);

module.exports = router;
