const { GoogleGenAI } = require('@google/genai');

// Errors propagate to the caller, which turns them into an AI_ERROR response and logs them.
async function generateProcurementJSON(prompt) {
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
  });

  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: prompt,
  });

  const aiText = response?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!aiText) {
    throw new Error('Empty AI response');
  }

  return aiText;
}

module.exports = {
  generateProcurementJSON,
};
