const { getExtraction, extractAgain } = require('../services/extraction/extractionService');
const { reviewField, completeReview } = require('../services/extraction/review');

// The facts extracted from a proposal (P1.7), each with its evidence and verification status.
const extraction = async (req, res) => {
  res.json({
    success: true,
    message: 'Proposal extraction',
    data: await getExtraction(req.params.id),
  });
};

// Asks for the proposal to be extracted again. No AI call is made if nothing changed.
const extract = async (req, res) => {
  res
    .status(202)
    .json({ success: true, message: 'Extraction queued', data: await extractAgain(req.params.id) });
};

// A person confirms or corrects one extracted value (P1.8).
const review = async (req, res) => {
  res.json({
    success: true,
    message: req.body.action === 'confirm' ? 'Value confirmed' : 'Value corrected',
    data: await reviewField(req.params.id, req.user, req.body),
  });
};

// A person states that every value needing a check has been checked (P1.8).
const reviewComplete = async (req, res) => {
  res.json({
    success: true,
    message: 'Review complete',
    data: await completeReview(req.params.id, req.user),
  });
};

module.exports = { extraction, extract, review, reviewComplete };
