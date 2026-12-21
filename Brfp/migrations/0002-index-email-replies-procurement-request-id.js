// Postgres does not index foreign keys by itself. Replies are always looked up by their RFP
// (Analysis page, scoring), so index the column. Declared on the model as well.
const INDEX = 'email_replies_procurement_request_id';

async function up({ context: { queryInterface } }) {
  await queryInterface.addIndex('email_replies', ['procurement_request_id'], { name: INDEX });
}

async function down({ context: { queryInterface } }) {
  await queryInterface.removeIndex('email_replies', INDEX);
}

module.exports = { up, down };
