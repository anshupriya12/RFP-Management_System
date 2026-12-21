const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const ROLES = ['admin', 'buyer', 'evaluator'];

// People who use the system. Vendors are not users: email is their only interface.
const User = sequelize.define(
  'User',
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    // Stored lower-case (see services/userService.js), so the unique check ignores case.
    email: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: 'users_email_key',
    },
    name: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    role: {
      type: DataTypes.ENUM(...ROLES),
      allowNull: false,
    },
    // scrypt hash with its parameters (utils/password.js). Never sent to clients or logged.
    password_hash: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    // Deactivated users cannot log in, and their sessions stop working at once.
    active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    last_login_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: 'users',
    timestamps: true,
    defaultScope: { attributes: { exclude: ['password_hash'] } },
    scopes: { withPassword: { attributes: { include: ['password_hash'] } } },
  }
);

User.ROLES = ROLES;

module.exports = User;
