const { GoogleGenAI } = require('@google/genai');

async function generateProcurementJSON(prompt) {
  try {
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
  } catch (error) {
    console.error('Gemini Service Error:', error);
    throw error;
  }
}

module.exports = {
  generateProcurementJSON,
};
