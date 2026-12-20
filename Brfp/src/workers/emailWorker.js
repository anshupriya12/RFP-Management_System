const { Worker } = require('bullmq');
const connection = require('../config/redis');
const analyseWithAI = require('../services/aiAnalyzer');
const EmailReply = require('../models/EmailReply');
const ProcurementRequest = require('../models/procurementRequest');

console.log(' Worker file loaded');

const worker = new Worker(
  'email-replies',
  async (job) => {
    console.log('JOB RECEIVED');
    console.log('Job name:', job.name);
    console.log('correct proc is:', job.data.proc_id);

    const procId = job.data.proc_id;

    const latestEmailReply = await EmailReply.findOne({
      where: {
        procurement_request_id: procId,
      },
      order: [['received_at', 'DESC']],
    });

    const procurementRequest = await ProcurementRequest.findOne({
      where: {
        id: procId,
      },
    });

    if (!procurementRequest) {
      console.log('No procurement request found');
      return;
    }

    console.log('my latest emailrply ', latestEmailReply.dataValues.body);
    console.log('my procurement request', procurementRequest.dataValues.ai_response);

    await analyseWithAI(
      latestEmailReply.dataValues.body,
      procurementRequest.dataValues.ai_response,
      procId
    );
  },
  { connection, concurrency: 2 }
);

worker.on('ready', () => console.log('🕵️ Worker is connected and waiting for jobs...'));

worker.on('active', (job) => console.log(`🚀 Job ${job.id} is now ACTIVE`));

worker.on('error', (err) => console.error('🔥 Worker error:', err));
