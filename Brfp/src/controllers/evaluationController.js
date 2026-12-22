const { runEvaluation, getEvaluations, whatIf } = require('../services/evaluationService');

// The latest evaluation of an RFP, earlier runs, and whether the latest is out of date (P1.9).
const list = async (req, res) => {
  res.json({ success: true, message: 'Evaluations', data: await getEvaluations(req.params.id) });
};

// Runs the deterministic evaluation now and stores it (milliseconds: no background job).
const run = async (req, res) => {
  res.status(201).json({
    success: true,
    message: 'Evaluation complete',
    data: await runEvaluation(req.params.id, req.user),
  });
};

// The ranking with other weights, next to the RFP's own (P2.6). Calculated, never stored.
const whatIfRanking = async (req, res) => {
  res.json({
    success: true,
    message: 'What-if ranking',
    data: await whatIf(req.params.id, req.body.weights),
  });
};

module.exports = { list, run, whatIfRanking };
