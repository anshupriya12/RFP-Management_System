// P1.11 vendor management: vendors can be edited and deactivated.
// - vendors.is_active, and an email that is unique whatever its capitals;
// - rfp_invitations.sent_to_email: the address an RFP really went to, so a reply from it is
//   still recognised after the vendor's address changes;
// - conversations (progress of the old registration chat) is dropped. The vendors made through
//   it are in vendors.
async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  await sequelize.transaction(async (transaction) => {
    const [clashes] = await sequelize.query(
      `SELECT string_agg(id::text, ', ' ORDER BY id) AS ids FROM vendors
        GROUP BY lower(vendor_email) HAVING count(*) > 1`,
      { transaction }
    );
    if (clashes.length) {
      throw new Error(
        'Refusing to run 0014: these vendors have the same email apart from capitals: ids ' +
          `${clashes.map((c) => `(${c.ids})`).join(', ')}. Correct them first.`
      );
    }
    const [[{ n }]] = await sequelize.query(
      `SELECT count(*)::int AS n FROM conversations c
        WHERE c.vendor_email IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM vendors v WHERE lower(v.vendor_email) = lower(c.vendor_email))`,
      { transaction }
    );
    if (n > 0) {
      throw new Error(
        `Refusing to run 0014: conversations has ${n} unfinished chat(s) with an email that is ` +
          'not a vendor. Add those vendors, or delete the rows, first.'
      );
    }

    await queryInterface.addColumn(
      'vendors',
      'is_active',
      { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      { transaction }
    );
    await sequelize.query(
      'CREATE UNIQUE INDEX vendors_vendor_email_lower ON vendors (lower(vendor_email))',
      { transaction }
    );
    await queryInterface.addColumn(
      'rfp_invitations',
      'sent_to_email',
      { type: DataTypes.STRING, allowNull: true },
      { transaction }
    );
    // Emails already sent (or possibly sent) went to the address the vendor has today: until
    // now it could not be changed.
    await sequelize.query(
      `UPDATE rfp_invitations i SET sent_to_email = v.vendor_email FROM vendors v
        WHERE v.id = i.vendor_id
          AND (i.status IN ('sending', 'sent', 'responded') OR i.error_code = 'SEND_UNCERTAIN')`,
      { transaction }
    );
    await queryInterface.dropTable('conversations', { transaction });
  });
}

// Refused when it would lose something: which vendors are inactive, or an address an RFP was
// sent to that is no longer the vendor's.
async function down({ context: { queryInterface, sequelize } }) {
  const [[{ inactive, changed }]] = await sequelize.query(
    `SELECT (SELECT count(*)::int FROM vendors WHERE NOT is_active) AS inactive,
            (SELECT count(*)::int FROM rfp_invitations i JOIN vendors v ON v.id = i.vendor_id
              WHERE lower(i.sent_to_email) <> lower(v.vendor_email)) AS changed`
  );
  if (inactive || changed) {
    throw new Error(
      `Refusing to undo 0014: ${inactive} inactive vendor(s), ${changed} invitation(s) sent to an earlier address.`
    );
  }
  await sequelize.transaction(async (transaction) => {
    await queryInterface.removeColumn('rfp_invitations', 'sent_to_email', { transaction });
    await queryInterface.removeIndex('vendors', 'vendors_vendor_email_lower', { transaction });
    await queryInterface.removeColumn('vendors', 'is_active', { transaction });
    // As in 0001-baseline.
    await sequelize.query(
      `CREATE TABLE conversations (
        conversation_id UUID NOT NULL UNIQUE,
        id SERIAL PRIMARY KEY,
        step INTEGER NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE,
        vendor_name VARCHAR(255),
        vendor_email VARCHAR(255),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`,
      { transaction }
    );
  });
}

module.exports = { up, down };
