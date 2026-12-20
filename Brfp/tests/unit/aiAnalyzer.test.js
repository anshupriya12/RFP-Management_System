// aiAnalyzer with Gemini and the database mocked. Most tests here pin known bugs
// that roadmap task P0.3 fixes; P0.3 turns each `test.failing` into a normal `test`.

const mockGenerateContent = jest.fn();

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

jest.mock('../../src/models/EmailReply', () => ({ update: jest.fn() }));

const EmailReply = require('../../src/models/EmailReply');
const analyzeWithAI = require('../../src/services/aiAnalyzer');

const RFP = { title: '50 laptops', delivery: '30 days' };
const REPLY_ID = 42;

function aiReturns(text) {
  mockGenerateContent.mockResolvedValue({
    candidates: [{ content: { parts: [{ text }] } }],
  });
}

beforeEach(() => {
  EmailReply.update.mockResolvedValue([1]);
});

test('rejects when the AI returns no text', async () => {
  mockGenerateContent.mockResolvedValue({ candidates: [] });
  await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).rejects.toThrow('Empty AI response');
  expect(EmailReply.update).not.toHaveBeenCalled();
});

test('rejects when the AI returns invalid JSON', async () => {
  aiReturns('```json\n{"score": 8}\n```');
  await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).rejects.toThrow(SyntaxError);
  expect(EmailReply.update).not.toHaveBeenCalled();
});

// P0.3: `cosnsole.log` after the update throws a ReferenceError, so every job fails.
test.failing('resolves with the score and reason for a valid AI response', async () => {
  aiReturns('{"score": 8, "reason": "Meets requirements"}');
  await expect(analyzeWithAI('reply body', RFP, REPLY_ID)).resolves.toEqual({
    score: 8,
    reason: 'Meets requirements',
  });
});

// P0.3: the update targets every reply of the RFP instead of one reply.
test.failing('writes the result to exactly one reply, by its id', async () => {
  aiReturns('{"score": 8, "reason": "Meets requirements"}');
  await analyzeWithAI('reply body', RFP, REPLY_ID).catch(() => {});
  expect(EmailReply.update).toHaveBeenCalledWith(
    expect.objectContaining({ ai_score: 8, ai_status: 'completed' }),
    { where: { id: REPLY_ID } }
  );
});

// P0.3: @google/genai reads settings from `config`; `generationConfig` is silently ignored.
test.failing('requests JSON output through the SDK `config` field', async () => {
  aiReturns('{"score": 8, "reason": "ok"}');
  await analyzeWithAI('reply body', RFP, REPLY_ID).catch(() => {});
  expect(mockGenerateContent).toHaveBeenCalledWith(
    expect.objectContaining({
      config: expect.objectContaining({ responseMimeType: 'application/json' }),
    })
  );
});
