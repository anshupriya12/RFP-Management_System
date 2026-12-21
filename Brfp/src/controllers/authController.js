const { authenticate, toPublicUser } = require('../services/userService');
const AppError = require('../utils/AppError');
const { COOKIE_NAME } = require('../config/session');

const regenerate = (session) => new Promise((resolve, reject) => session.regenerate((e) => (e ? reject(e) : resolve())));
const save = (session) => new Promise((resolve, reject) => session.save((e) => (e ? reject(e) : resolve())));
const destroy = (session) => new Promise((resolve, reject) => session.destroy((e) => (e ? reject(e) : resolve())));

exports.login = async (req, res) => {
  const user = await authenticate(req.body.email, req.body.password);
  if (!user) {
    // Same answer for an unknown email, a wrong password and a deactivated account.
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }

  // A new session id at login, so an id planted before login is useless (session fixation).
  await regenerate(req.session);
  req.session.userId = user.id;
  await save(req.session);

  req.log.info({ userId: user.id }, 'User logged in');
  res.json({ success: true, message: 'Logged in', data: toPublicUser(user) });
};

exports.logout = async (req, res) => {
  const userId = req.session?.userId;
  if (req.session) await destroy(req.session);
  res.clearCookie(COOKIE_NAME);
  if (userId) req.log.info({ userId }, 'User logged out');
  res.json({ success: true, message: 'Logged out' });
};

exports.me = async (req, res) => {
  res.json({ success: true, message: 'Current user', data: toPublicUser(req.user) });
};
