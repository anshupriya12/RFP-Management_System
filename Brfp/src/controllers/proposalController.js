const { getExtraction, extractAgain } = require('../services/extraction/extractionService');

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

module.exports = { extraction, extract };
