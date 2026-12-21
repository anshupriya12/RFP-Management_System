const { createUser, updateUser, listUsers, toPublicUser } = require('../services/userService');

exports.list = async (req, res) => {
  const users = await listUsers();
  res.json({ success: true, message: 'Users fetched', data: users.map(toPublicUser) });
};

exports.create = async (req, res) => {
  const user = await createUser(req.body); // a duplicate email becomes 409 in the error handler
  req.log.info({ userId: req.user.id, createdUserId: user.id, role: user.role }, 'User created');
  res.status(201).json({ success: true, message: 'User created', data: toPublicUser(user) });
};

exports.update = async (req, res) => {
  const user = await updateUser(req.user, req.params.id, req.body);
  req.log.info({ userId: req.user.id, updatedUserId: user.id, fields: Object.keys(req.body) }, 'User updated');
  res.json({ success: true, message: 'User updated', data: toPublicUser(user) });
};
