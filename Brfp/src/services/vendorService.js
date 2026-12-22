// Registered vendors (P1.11). They are deactivated, never deleted: invitations, proposals and
// decisions refer to them. Every change is audited with the old and new values.
const { UniqueConstraintError, fn, col } = require('sequelize');
const { sequelize } = require('../config/db');
const Vendor = require('../models/vendorModel');
const { audit } = require('./auditService');
const AppError = require('../utils/AppError');

const EDITABLE = ['vendor_name', 'vendor_email', 'description', 'is_active'];

const pick = (source, keys) => Object.fromEntries(keys.map((key) => [key, source[key]]));

// The unique index ignores capitals (0014), so it also decides between two requests at once.
async function withEmailCheck(change) {
  try {
    return await sequelize.transaction(change);
  } catch (err) {
    if (!(err instanceof UniqueConstraintError)) throw err;
    const message = 'A vendor with this email already exists';
    throw new AppError(409, 'EMAIL_TAKEN', message, {
      errors: [{ field: 'vendor_email', message }],
    });
  }
}

const listVendors = () =>
  Vendor.findAll({
    order: [
      [fn('lower', col('vendor_name')), 'ASC'],
      ['id', 'ASC'],
    ],
  });

const createVendor = (user, body) =>
  withEmailCheck(async (transaction) => {
    const vendor = await Vendor.create(body, { transaction });
    await audit(
      {
        actor: user,
        action: 'vendor.create',
        entity: { type: 'vendor', id: vendor.id },
        after: pick(vendor, EDITABLE),
      },
      { transaction }
    );
    return vendor;
  });

const updateVendor = (id, user, { updated_at, ...body }) =>
  withEmailCheck(async (transaction) => {
    const vendor = await Vendor.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!vendor) throw new AppError(404, 'NOT_FOUND', 'Vendor not found');
    if (vendor.updatedAt.getTime() !== new Date(updated_at).getTime()) {
      throw new AppError(
        409,
        'VENDOR_CHANGED',
        'Someone else changed this vendor meanwhile; reload the page to see it'
      );
    }
    const changed = EDITABLE.filter((key) => body[key] !== undefined && body[key] !== vendor[key]);
    if (!changed.length) return vendor;
    const before = pick(vendor, changed);
    await vendor.update(pick(body, changed), { transaction });
    await audit(
      {
        actor: user,
        action: 'vendor.update',
        entity: { type: 'vendor', id: vendor.id },
        before,
        after: pick(vendor, changed),
      },
      { transaction }
    );
    return vendor;
  });

module.exports = { listVendors, createVendor, updateVendor };
