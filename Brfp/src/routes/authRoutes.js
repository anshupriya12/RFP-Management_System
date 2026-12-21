const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { loginBody } = require('../validators/auth');
const AppError = require('../utils/AppError');

const router = express.Router();

// Slows down password guessing: 10 failed attempts per 15 minutes for one email from one IP.
// Successful logins don't count. Kept in memory, so per API process.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email || '').trim().toLowerCase()}`,
  handler: (req, res, next) =>
    next(new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many login attempts. Please try again in 15 minutes.')),
});

router.post('/auth/login', loginLimiter, validate({ body: loginBody }), authController.login);
router.post('/auth/logout', authController.logout);
router.get('/auth/me', requireAuth, authController.me);

module.exports = router;
