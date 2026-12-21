const { GoogleGenAI } = require('@google/genai');
const EmailReply = require('../models/EmailReply');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// Stopgap scoring (roadmap P0.3): the LLM still produces the score here. It is
// replaced by deterministic, explainable evaluation in P1.9.
const DEFAULT_SCORING_MODEL = 'models/gemini-3-flash-preview';

// Checks the model's reply. Anything that is not exactly { score: 1-10, reason: text }
// is rejected, so invalid output can never be stored as a score.
function parseAnalysis(aiText) {
  if (!aiText) {
    throw new Error('Empty AI response');
  }

  let parsed;
  try {
    parsed = JSON.parse(aiText);
  } catch {
    throw new Error('AI response is not valid JSON');
  }

  const { score, reason } = parsed ?? {};

  if (typeof score !== 'number' || !Number.isFinite(score) || score < 1 || score > 10) {
    throw new Error('AI response has no score between 1 and 10');
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('AI response has no reason');
  }

  return { score, reason };
}

async function analyzeWithAI(vendorReply, rfp, replyId) {

const prompt = `
You are a senior enterprise procurement evaluator.

Your task is to objectively assess a vendor’s reply against the given procurement requirements.

Evaluate the reply based on the following weighted criteria:

Evaluation Criteria & Weights:
- Completeness & Compliance: 30%
  (Does the reply address all required sections, formats, pricing, and timelines?)
- Technical & Functional Fit: 25%
  (Does the solution meet the specified technical and functional needs?)
- Feasibility & Delivery Capability: 15%
  (Is the proposal realistic, achievable, and properly planned?)
- Experience & Credibility: 15%
  (Does the vendor demonstrate relevant experience, certifications, or past work?)
- Communication & Clarity: 10%
  (Is the response professional, clear, and well-structured?)
- Value Proposition & Differentiators: 5%
  (Does the vendor provide competitive advantages or added value?)

Scoring Rules:
- Assign a final score from 1 to 10.
- Higher scores indicate stronger compliance and suitability.
- Penalize missing, vague, unrealistic, or non-compliant information.
- Be strict and objective in your evaluation.
- Do NOT assume missing information.

Response Format:
Return ONLY valid JSON in the following structure:

{
  "score": number,
  "reason": "Detailed explanation referencing each evaluation criterion"
}

Important Instructions:
- Do not include markdown.
- Do not include explanations outside JSON.
- Do not add extra fields.
- Do not include comments.
- Ensure the JSON is valid and parseable.

Procurement Request (RFP):
${JSON.stringify(rfp, null, 2)}

Vendor Reply:
${vendorReply}

Now evaluate the vendor reply according to the criteria above.
`;


  const response = await ai.models.generateContent({
    model: process.env.GEMINI_SCORING_MODEL || DEFAULT_SCORING_MODEL,
    // @google/genai reads generation settings from `config`.
    config: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
  });

  const { score, reason } = parseAnalysis(response?.candidates?.[0]?.content?.parts?.[0]?.text);

  await EmailReply.update(
    {
      ai_score: score,
      ai_reason: reason,
      ai_status: 'completed',
    },
    { where: { id: replyId } }
  );

  return { score, reason };
}

module.exports = { analyzeWithAI, parseAnalysis };
