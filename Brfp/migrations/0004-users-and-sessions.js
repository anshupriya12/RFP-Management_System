// P0.9 authentication: users (with roles) and login sessions.
// The session table uses the layout connect-pg-simple expects (sid, sess, expire).
async function up({ context: { queryInterface, Sequelize } }) {
  const { DataTypes } = Sequelize;

  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'users',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        email: { type: DataTypes.STRING, allowNull: false },
        name: { type: DataTypes.STRING, allowNull: false },
        role: { type: DataTypes.ENUM('admin', 'buyer', 'evaluator'), allowNull: false },
        password_hash: { type: DataTypes.TEXT, allowNull: false },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        last_login_at: { type: DataTypes.DATE, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addConstraint('users', {
      type: 'unique',
      fields: ['email'],
      name: 'users_email_key',
      transaction,
    });

    await queryInterface.createTable(
      'session',
      {
        sid: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
        sess: { type: DataTypes.JSON, allowNull: false },
        expire: { type: DataTypes.DATE(6), allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addIndex('session', ['expire'], { name: 'IDX_session_expire', transaction });
  });
}

// Undo refuses to delete user accounts; sessions are disposable.
async function down({ context: { queryInterface, sequelize } }) {
  const [{ count }] = await sequelize.query('SELECT count(*)::int AS count FROM users', {
    type: sequelize.QueryTypes.SELECT,
  });
  if (count > 0) throw new Error(`Refusing to undo 0004: users has ${count} row(s).`);

  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('session', { transaction });
    await queryInterface.dropTable('users', { transaction });
    await sequelize.query('DROP TYPE IF EXISTS "enum_users_role"', { transaction });
  });
}

module.exports = { up, down };
