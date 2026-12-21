const { z } = require('zod');

const proposalIdParams = z.object({
  id: z.coerce.number({ error: 'id must be a positive integer' }).int('id must be a positive integer').positive('id must be a positive integer'),
});

module.exports = { proposalIdParams };
