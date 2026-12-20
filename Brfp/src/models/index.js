const ProcurementRequest = require('./procurementRequest');
const EmailReply = require('./EmailReply');

ProcurementRequest.hasMany(EmailReply, {
  foreignKey: 'procurement_request_id',
  as: 'replies',
});

EmailReply.belongsTo(ProcurementRequest, {
  foreignKey: 'procurement_request_id',
  as: 'procurementRequest',
});

module.exports = {
  ProcurementRequest,
  EmailReply,
};
