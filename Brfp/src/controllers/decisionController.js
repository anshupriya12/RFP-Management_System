const { decide, getDecision } = require('../services/decisionService');
const { getTimeline } = require('../services/timelineService');

// The decision about an RFP, or what can be decided now (P1.10).
const get = async (req, res) => {
  res.json({ success: true, message: 'Decision', data: await getDecision(req.params.id) });
};

const create = async (req, res) => {
  res.status(201).json({
    success: true,
    message: 'Decision recorded',
    data: await decide(req.params.id, req.user, req.body),
  });
};

// Who did what about this RFP, and when.
const timeline = async (req, res) => {
  res.json({ success: true, message: 'History', data: await getTimeline(req.params.id) });
};

module.exports = { get, create, timeline };
