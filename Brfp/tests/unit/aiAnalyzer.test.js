// aiAnalyzer with Gemini and the database mocked.

const mockGenerateContent = jest.fn();

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

jest.mock('../../src/models/EmailReply', () => ({ update: jest.fn() }));

const EmailReply = require('../../src/models/EmailReply');
const { analyzeWithAI, parseAnalysis } = require('../../src/services/aiAnalyzer');

const RFP = { title: '50 laptops', delivery: '30 days' };
const REPLY_ID = 42;

function aiReturns(text) {
  mockGenerateContent.mockResolvedValue({
    candidates: [{ content: { parts: [{ text }] } }],
  });
}

beforeEach(() => {
  EmailReply.update.mockResolvedValue([1]);
  delete process.env.GEMINI_SCORING_MODEL;
});

describe('analyzeWithAI', () => {
  test('resolves with the score and reason for a valid AI response', async () => {
    aiReturns('{"score": 8, "reason": "Meets requirements"}');
    await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).resolves.toEqual({
      score: 8,
      reason: 'Meets requirements',
    });
  });

  test('writes the result to exactly one reply, by its id', async () => {
    aiReturns('{"score": 8, "reason": "Meets requirements"}');
    await analyzeWithAI('reply body', RFP, REPLY_ID);
    expect(EmailReply.update).toHaveBeenCalledTimes(1);
    expect(EmailReply.update).toHaveBeenCalledWith(
      { ai_score: 8, ai_reason: 'Meets requirements', ai_status: 'completed' },
      { where: { id: REPLY_ID } }
    );
  });

  test('requests JSON output through the SDK `config` field', async () => {
    aiReturns('{"score": 8, "reason": "ok"}');
    await analyzeWithAI('reply body', RFP, REPLY_ID);
    const request = mockGenerateContent.mock.calls[0][0];
    expect(request.config).toEqual(
      expect.objectContaining({ responseMimeType: 'application/json', temperature: 0.1 })
    );
    expect(request).not.toHaveProperty('generationConfig');
  });

  test('puts the RFP and the vendor reply in the prompt, without a minimum score', async () => {
    aiReturns('{"score": 2, "reason": "Missing pricing"}');
    await analyzeWithAI('We can deliver in 45 days.', RFP, REPLY_ID);
    const prompt = mockGenerateContent.mock.calls[0][0].contents[0].parts[0].text;
    expect(prompt).toContain('"title": "50 laptops"');
    expect(prompt).toContain('We can deliver in 45 days.');
    expect(prompt).not.toMatch(/minimum score/i);
  });

  test('uses GEMINI_SCORING_MODEL when set, and a default otherwise', async () => {
    aiReturns('{"score": 8, "reason": "ok"}');
    await analyzeWithAI('reply body', RFP, REPLY_ID);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe('models/gemini-3-flash-preview');

    process.env.GEMINI_SCORING_MODEL = 'models/some-other-model';
    await analyzeWithAI('reply body', RFP, REPLY_ID);
    expect(mockGenerateContent.mock.calls[1][0].model).toBe('models/some-other-model');
  });

  test('rejects when the AI returns no text, and stores nothing', async () => {
    mockGenerateContent.mockResolvedValue({ candidates: [] });
    await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).rejects.toThrow('Empty AI response');
    expect(EmailReply.update).not.toHaveBeenCalled();
  });

  test('rejects invalid JSON, and stores nothing', async () => {
    aiReturns('```json\n{"score": 8}\n```');
    await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).rejects.toThrow('not valid JSON');
    expect(EmailReply.update).not.toHaveBeenCalled();
  });

  test('rejects an out-of-range score, and stores nothing', async () => {
    aiReturns('{"score": 11, "reason": "Excellent"}');
    await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).rejects.toThrow('between 1 and 10');
    expect(EmailReply.update).not.toHaveBeenCalled();
  });
});

describe('parseAnalysis', () => {
  test.each([
    ['{"score": 1, "reason": "Poor"}', 1],
    ['{"score": 10, "reason": "Excellent"}', 10],
    ['{"score": 7.5, "reason": "Good"}', 7.5],
  ])('accepts %s', (text, score) => {
    expect(parseAnalysis(text).score).toBe(score);
  });

  test.each([
    ['{"score": 0, "reason": "x"}', 'between 1 and 10'],
    ['{"score": 11, "reason": "x"}', 'between 1 and 10'],
    ['{"score": "8", "reason": "x"}', 'between 1 and 10'],
    ['{"score": null, "reason": "x"}', 'between 1 and 10'],
    ['{"reason": "x"}', 'between 1 and 10'],
    ['{"score": 8}', 'no reason'],
    ['{"score": 8, "reason": "   "}', 'no reason'],
    ['null', 'between 1 and 10'],
    ['not json', 'not valid JSON'],
    ['', 'Empty AI response'],
  ])('rejects %s', (text, message) => {
    expect(() => parseAnalysis(text)).toThrow(message);
  });
});
