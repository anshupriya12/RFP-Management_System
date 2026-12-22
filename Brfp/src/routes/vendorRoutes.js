const router = require('express').Router();
const vendorController = require('../controllers/vendorController');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const { vendorIdParams, createVendorBody, updateVendorBody } = require('../validators/vendor');

// Buyers manage vendors (admins always may). Login itself is checked in app.js.
const canUse = requireRole('buyer');

router.get('/vendors', canUse, vendorController.list);
router.post('/vendors', canUse, validate({ body: createVendorBody }), vendorController.create);
router.patch(
  '/vendors/:id',
  canUse,
  validate({ params: vendorIdParams, body: updateVendorBody }),
  vendorController.update
);

module.exports = router;
