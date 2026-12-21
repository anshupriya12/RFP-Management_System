// Authentication and role checks.
//   requireAuth: a logged-in, active user, loaded fresh on every request (so deactivation and
//                role changes apply at once); otherwise 401.
//   requireRole('buyer', ...): 403 unless the user has one of the roles (admin always passes).
//   requireXhr: state-changing requests must carry X-Requested-With, which another site's
//               page cannot add without a CORS preflight that our CORS policy refuses. With the
//               SameSite=Lax cookie this protects against cross-site request forgery (CSRF).
const User = require('../models/User');
const AppError = require('../utils/AppError');

async function requireAuth(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) return next(new AppError(401, 'UNAUTHENTICATED', 'Please log in'));

  const user = await User.findByPk(userId);
  if (!user || !user.active) {
    await new Promise((resolve) => req.session.destroy(resolve));
    return next(new AppError(401, 'UNAUTHENTICATED', 'Please log in'));
  }

  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Please log in'));
    if (req.user.role === 'admin' || roles.includes(req.user.role)) return next();
    next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do this'));
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function requireXhr(req, res, next) {
  if (SAFE_METHODS.has(req.method) || req.get('X-Requested-With') === 'XMLHttpRequest') return next();
  next(new AppError(403, 'CSRF_CHECK_FAILED', 'Request rejected'));
}

module.exports = { requireAuth, requireRole, requireXhr };
