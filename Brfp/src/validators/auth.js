const { z } = require('zod');
const User = require('../models/User');

const email = z.email('Please enter a valid email address').max(254);
// Length is what makes a password strong; no composition rules (NIST SP 800-63B).
const newPassword = z
  .string({ error: 'Password is required' })
  .min(12, 'Password must be at least 12 characters')
  .max(200, 'Password must be at most 200 characters');
const role = z.enum(User.ROLES, { error: `Role must be one of: ${User.ROLES.join(', ')}` });

const loginBody = z.object({
  email: z.string({ error: 'Email is required' }).trim().min(1, 'Email is required').max(254),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(200),
});

const createUserBody = z.object({
  email,
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(200),
  role,
  password: newPassword,
});

const updateUserBody = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    role: role.optional(),
    active: z.boolean().optional(),
    password: newPassword.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');

const userIdParams = z.object({
  id: z.coerce.number({ error: 'id must be a positive integer' }).int().positive('id must be a positive integer'),
});

module.exports = { loginBody, createUserBody, updateUserBody, userIdParams, newPassword };
