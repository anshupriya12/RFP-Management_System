const { GoogleGenAI } = require('@google/genai');
const EmailReply = require('../models/EmailReply');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

async function analyzeWithAI(vendorReply, userPrompt, replyId) {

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
${JSON.stringify(userPrompt, null, 2)}

Vendor Reply:
${vendorReply}

Now evaluate the vendor reply according to the criteria above and minimum score should be 3.
`;


  const response = await ai.models.generateContent({
    model: "models/gemini-3-flash-preview",

    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.1,
    },

    contents: [
      {
        role: "user",
        parts: [{ text: prompt }],
      },
    ],
  });

  const aiText =
    response?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!aiText) {
    throw new Error("Empty AI response");
  }

  const parsed = JSON.parse(aiText);

  const { score, reason } = parsed;

  await EmailReply.update(
    {
      ai_score: score,
      ai_reason: reason,
      ai_status: 'completed',
    },
    { where: { procurement_request_id: replyId } }
  );

  cosnsole.log("Everything worked");

  return { score, reason };
}

module.exports = analyzeWithAI;
