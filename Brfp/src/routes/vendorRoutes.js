const vendorController = require('../controllers/vendorController');
const router = require('express').Router();

router.post('/create-vendor', vendorController.createVendor);
router.get('/start-chat-session', vendorController.startChat);
router.post('/enter-vendor', vendorController.enterVendor);
router.get('/get-all-vendors', vendorController.getAllVendors);

module.exports = router;
