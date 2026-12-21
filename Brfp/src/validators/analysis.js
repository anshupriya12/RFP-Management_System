const { z } = require('zod');

const procurementIdParams = z.object({
  procurementRequestId: z.coerce
    .number({ error: 'procurementRequestId must be a positive integer' })
    .int('procurementRequestId must be a positive integer')
    .positive('procurementRequestId must be a positive integer'),
});

module.exports = { procurementIdParams };
