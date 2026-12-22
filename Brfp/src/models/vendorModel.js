const { DataTypes, fn, col } = require('sequelize');
const { sequelize } = require('../config/db');

const Vendor = sequelize.define(
  'Vendor',
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    vendor_name: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    vendor_email: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      validate: {
        isEmail: true,
      },
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    // An inactive vendor cannot be invited; its earlier RFPs and proposals stay (P1.11).
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  {
    tableName: 'vendors',
    timestamps: true,
    // One vendor per address, whatever its capitals.
    indexes: [
      {
        name: 'vendors_vendor_email_lower',
        unique: true,
        fields: [fn('lower', col('vendor_email'))],
      },
    ],
  }
);

module.exports = Vendor;
