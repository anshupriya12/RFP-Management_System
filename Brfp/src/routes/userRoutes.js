// User management: admins only.
const express = require('express');
const userController = require('../controllers/userController');
const { requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { createUserBody, updateUserBody, userIdParams } = require('../validators/auth');

const router = express.Router();

router.get('/users', requireRole('admin'), userController.list);
router.post('/users', requireRole('admin'), validate({ body: createUserBody }), userController.create);
router.patch(
  '/users/:id',
  requireRole('admin'),
  validate({ params: userIdParams, body: updateUserBody }),
  userController.update
);

module.exports = router;
