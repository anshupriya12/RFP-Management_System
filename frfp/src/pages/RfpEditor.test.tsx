import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import type { Rfp } from '../api/rfps';
import RfpEditor, { POLL_MS } from './RfpEditor';

vi.mock('../api/axiosInstance', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() },
}));
const mockUser = { current: { id: 2, email: 'b@x', name: 'Buyer', role: 'buyer' } };
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: mockUser.current }) }));

const rfp = (over: Partial<Rfp> = {}): Rfp => ({
  id: 7,
  reference: 'RFP-2026-0007',
  title: '50 laptops',
  status: 'draft',
  ai_draft_status: 'ready',
  user_prompt: '50 laptops',
  currency: 'INR',
  budget_amount: null,
  submission_deadline: null,
  sections: [
    { key: 'scope_of_work', title: 'Scope of work', content: 'Supply 50 laptops', source: 'ai' },
  ],
  requirements: [
    {
      id: 1,
      category: 'technical',
      description: 'RAM',
      is_mandatory: true,
      metric_key: 'ram_gb',
      comparator: '>=',
      target_value: 32,
      unit: 'GB',
      source: 'ai',
    },
  ],
  criteria: [
    { key: 'technical', weight: 35 },
    { key: 'price', weight: 30 },
    { key: 'delivery', weight: 15 },
    { key: 'warranty', weight: 10 },
    { key: 'payment_terms', weight: 10 },
  ],
  open_questions: [
    {
      id: 'q1',
      field: 'budget',
      question: 'What is the budget?',
      source: 'ai',
      answer: null,
      dismissed: false,
    },
  ],
  approval_problems: ['1 question(s) are not answered or dismissed.', 'Set a submission deadline.'],
  approved_at: null,
  ...over,
});
const reply = (data: Rfp) => ({ data: { data } });

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/rfps/7']}>
      <Routes>
        <Route path="/rfps/:id" element={<RfpEditor />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockUser.current = { id: 2, email: 'b@x', name: 'Buyer', role: 'buyer' };
  vi.mocked(axiosInstance.get).mockReset().mockResolvedValue(reply(rfp()));
  vi.mocked(axiosInstance.post).mockReset();
  vi.mocked(axiosInstance.patch).mockReset();
  vi.mocked(axiosInstance.put).mockReset();
});
afterEach(() => vi.useRealTimers());

test('while the AI drafts, it shows progress and checks again until the draft is ready', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(axiosInstance.get)
    .mockResolvedValueOnce(
      reply(
        rfp({ ai_draft_status: 'processing', sections: [], requirements: [], open_questions: [] })
      )
    )
    .mockResolvedValueOnce(reply(rfp()));
  renderEditor();

  expect(await screen.findByText(/The AI is drafting this RFP/)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Requirements' })).not.toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS);
  });
  expect(await screen.findByRole('heading', { name: 'Requirements' })).toBeInTheDocument();
  expect(axiosInstance.get).toHaveBeenCalledTimes(2);
});

test('a failed draft can be tried again', async () => {
  vi.mocked(axiosInstance.get).mockResolvedValue(reply(rfp({ ai_draft_status: 'failed' })));
  vi.mocked(axiosInstance.post).mockResolvedValueOnce(reply(rfp({ ai_draft_status: 'pending' })));
  renderEditor();

  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/The AI is drafting this RFP/)).toBeInTheDocument();
  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/rfps/7/redraft', {});
});

test('shows why it cannot be approved, and disables Approve until it can', async () => {
  renderEditor();
  const list = await screen.findByRole('list', { name: 'Before approval' });
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
  ).toEqual(['1 question(s) are not answered or dismissed.', 'Set a submission deadline.']);
  expect(screen.getByRole('button', { name: 'Approve RFP' })).toBeDisabled();
});

test('answers are sent for a new draft', async () => {
  vi.mocked(axiosInstance.post).mockResolvedValueOnce(reply(rfp({ ai_draft_status: 'pending' })));
  renderEditor();

  fireEvent.change(await screen.findByLabelText('What is the budget?'), {
    target: { value: ' 42 lakh ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply answers' }));

  expect(await screen.findByText(/The AI is drafting this RFP/)).toBeInTheDocument();
  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/rfps/7/answers', {
    answers: [{ id: 'q1', answer: '42 lakh' }],
    redraft: true,
  });
});

test('the weights total is shown and checked as you type', async () => {
  vi.mocked(axiosInstance.put).mockResolvedValueOnce(reply(rfp()));
  renderEditor();

  fireEvent.change(await screen.findByLabelText('Price (%)'), { target: { value: '50' } });
  expect(screen.getByText('Total: 120% (must be 100%)')).toHaveClass('text-amber-700');

  fireEvent.click(screen.getByRole('button', { name: 'Save weights' }));
  expect(axiosInstance.put).toHaveBeenCalledWith('/api/v1/rfps/7/criteria', {
    criteria: [
      { key: 'technical', weight: 35 },
      { key: 'price', weight: 50 },
      { key: 'delivery', weight: 15 },
      { key: 'warranty', weight: 10 },
      { key: 'payment_terms', weight: 10 },
    ],
  });
  expect(await screen.findByRole('status')).toHaveTextContent('Weights saved.');
});

test('requirements can be added and saved; a number target is sent as a number', async () => {
  vi.mocked(axiosInstance.put).mockResolvedValueOnce(reply(rfp()));
  renderEditor();

  fireEvent.click(await screen.findByRole('button', { name: 'Add requirement' }));
  const row = screen.getByLabelText('Requirement 2');
  fireEvent.change(within(row).getByLabelText('Description'), { target: { value: 'Warranty' } });
  fireEvent.change(within(row).getByLabelText('Comparator'), { target: { value: '>=' } });
  fireEvent.change(within(row).getByLabelText('Target value'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save requirements' }));

  const sent = vi.mocked(axiosInstance.put).mock.calls[0][1] as { requirements: object[] };
  expect(sent.requirements[1]).toMatchObject({
    description: 'Warranty',
    comparator: '>=',
    target_value: 3,
  });
});

test('a save error shows the server message and buttons work again', async () => {
  vi.mocked(axiosInstance.patch).mockRejectedValueOnce({
    response: { data: { message: 'This RFP has been sent and can no longer be edited' } },
  });
  renderEditor();

  fireEvent.click(await screen.findByRole('button', { name: 'Save details' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('can no longer be edited');
  expect(screen.getByRole('button', { name: 'Save details' })).toBeEnabled();
});

test('the sending panel appears only once the RFP is approved', async () => {
  const { unmount } = renderEditor();
  expect(await screen.findByLabelText('Title')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Send to vendors' })).not.toBeInTheDocument();
  unmount();

  vi.mocked(axiosInstance.get).mockImplementation(async (url: string) => {
    if (url === '/api/v1/get-all-vendors') return { data: { data: [] } };
    if (url === '/api/v1/rfps/7/invitations') return { data: { data: [] } };
    return reply(rfp({ status: 'approved', approval_problems: [], open_questions: [] }));
  });
  renderEditor();

  expect(await screen.findByRole('heading', { name: 'Send to vendors' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve RFP' })).not.toBeInTheDocument();
  // No proposals can have arrived before the RFP is sent.
  expect(screen.queryByRole('heading', { name: 'Proposals received' })).not.toBeInTheDocument();
});

test('received proposals are shown once the RFP has been sent', async () => {
  vi.mocked(axiosInstance.get).mockImplementation(async (url: string) => {
    if (url === '/api/v1/get-all-vendors') return { data: { data: [] } };
    if (url === '/api/v1/rfps/7/invitations') return { data: { data: [] } };
    if (url === '/api/v1/rfps/7/proposals') return { data: { data: [] } };
    return reply(rfp({ status: 'sent', approval_problems: [], open_questions: [] }));
  });
  renderEditor();

  expect(await screen.findByRole('heading', { name: 'Proposals received' })).toBeInTheDocument();
  expect(await screen.findByText(/No proposals yet/)).toBeInTheDocument();
});

test('an evaluator sees the RFP read-only', async () => {
  mockUser.current = { id: 3, email: 'e@x', name: 'Eva', role: 'evaluator' };
  renderEditor();
  expect(await screen.findByLabelText('Title')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save details' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve RFP' })).not.toBeInTheDocument();
});
