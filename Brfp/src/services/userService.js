const { sequelize } = require('../config/db');
const User = require('../models/User');
const Session = require('../models/Session');
const AppError = require('../utils/AppError');
const { hashPassword, verifyPassword, getDummyHash } = require('../utils/password');

const normalizeEmail = (email) => email.trim().toLowerCase();

// What clients may see of a user: never the password hash.
const toPublicUser = (user) => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  active: user.active,
  last_login_at: user.last_login_at,
});

async function createUser({ email, name, role, password }) {
  return User.create({
    email: normalizeEmail(email),
    name: name.trim(),
    role,
    password_hash: await hashPassword(password),
  });
}

// The user for these credentials, or null. Wrong password, unknown email and deactivated
// account all return null after the same amount of work, so the answer reveals nothing.
async function authenticate(email, password) {
  const user = await User.scope('withPassword').findOne({ where: { email: normalizeEmail(email) } });
  const ok = await verifyPassword(password, user ? user.password_hash : await getDummyHash());
  if (!user || !ok || !user.active) return null;
  await user.update({ last_login_at: new Date() });
  return user;
}

// Logs a user out everywhere (used when an account is deactivated or its role changes).
async function endSessionsFor(userId) {
  return Session.destroy({
    where: sequelize.where(sequelize.literal(`sess->>'userId'`), String(userId)),
  });
}

async function updateUser(actor, id, changes) {
  const user = await User.findByPk(id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');

  // An admin cannot lock themselves out (and so leave the system without an admin).
  if (user.id === actor.id && (changes.active === false || (changes.role && changes.role !== 'admin'))) {
    throw new AppError(400, 'CANNOT_CHANGE_SELF', 'You cannot deactivate yourself or remove your own admin role');
  }

  const { password, ...fields } = changes;
  if (password) fields.password_hash = await hashPassword(password);
  await user.update(fields);

  if (changes.active === false || changes.role || password) await endSessionsFor(user.id);
  return user;
}

const listUsers = () => User.findAll({ order: [['id', 'ASC']] });


module.exports = {
  normalizeEmail,
  toPublicUser,
  createUser,
  authenticate,
  endSessionsFor,
  updateUser,
  listUsers,
};
