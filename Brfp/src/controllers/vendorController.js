const { listVendors, createVendor, updateVendor } = require('../services/vendorService');

const list = async (req, res) => {
  res.json({ success: true, message: 'Vendors', data: await listVendors() });
};

const create = async (req, res) => {
  res
    .status(201)
    .json({ success: true, message: 'Vendor added', data: await createVendor(req.user, req.body) });
};

const update = async (req, res) => {
  res.json({
    success: true,
    message: 'Vendor saved',
    data: await updateVendor(req.params.id, req.user, req.body),
  });
};

module.exports = { list, create, update };
