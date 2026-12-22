import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import type { EvaluationResult, EvaluationsResponse } from '../api/evaluations';
import Evaluation from './Evaluation';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
// The decision panel loads its own data and has its own tests.
vi.mock('../components/rfp/DecisionPanel', () => ({ default: () => <p>Decision panel</p> }));
const get = vi.mocked(axiosInstance.get);
const post = vi.mocked(axiosInstance.post);

const criteria = [
  { key: 'technical', weight: 35 },
  { key: 'price', weight: 30 },
];
const judgment = (result: 'met' | 'not_met', explanation: string) => ({
  requirement_id: 1,
  description: 'RAM',
  category: 'technical',
  is_mandatory: true,
  field_id: 5,
  quote: null,
  locator: null,
  result,
  explanation,
  flags: [],
});
const ranked = (
  id: number,
  name: string,
  rank: number,
  total: number,
  price: number
): EvaluationResult => ({
  proposal_id: id,
  vendor: { id, name },
  status: 'ranked',
  rank,
  total,
  reasons: [],
  requirements: [judgment('met', '32 GB; asked >= 32 GB')],
  scores: [
    {
      criterion_key: 'technical',
      weight: 35,
      score: 100,
      weighted: 35,
      explanation: '1 of 1 measurable technical requirements met: 100',
      flags: [],
    },
    {
      criterion_key: 'price',
      weight: 30,
      score: price,
      weighted: (price * 30) / 100,
      explanation: `Lowest compliant price 60,000 ÷ this price × 100 = ${price}`,
      flags: id === 3 ? ['Currency not stated; USD assumed'] : [],
    },
  ],
});

const response = (over: Partial<EvaluationsResponse> = {}): EvaluationsResponse => ({
  rfp: { id: 7, status: 'sent', currency: 'USD' },
  reviewed_proposals: 3,
  stale: false,
  runs: [
    {
      id: 2,
      created_at: '2026-12-22T11:00:00.000Z',
      created_by: { id: 1, name: 'Bea' },
      recommended_proposal_id: 1,
    },
    {
      id: 1,
      created_at: '2026-12-22T10:00:00.000Z',
      created_by: { id: 1, name: 'Bea' },
      recommended_proposal_id: 3,
    },
  ],
  current: {
    id: 2,
    created_at: '2026-12-22T11:00:00.000Z',
    created_by: { id: 1, name: 'Bea' },
    engine_version: 'v1',
    context: {
      currency: 'USD',
      required_delivery_days: 30,
      required_warranty_months: 36,
      preferred_net_days: 60,
    },
    criteria,
    recommendation: { proposal_id: 1, total: 63.8, gap: 1.3, close: true, tie: false },
    results: [
      ranked(1, 'Alpha', 1, 63.8, 96),
      ranked(3, 'Charlie', 2, 62.5, 91.7),
      {
        proposal_id: 2,
        vendor: { id: 2, name: 'Bravo' },
        status: 'disqualified',
        rank: null,
        total: null,
        reasons: [
          {
            text: 'Mandatory requirement "RAM" not met: 16 GB; asked >= 32 GB',
            quote: '16GB DDR5',
            locator: 'page 3',
            field_id: 9,
          },
        ],
        requirements: [judgment('not_met', '16 GB; asked >= 32 GB')],
        scores: [],
      },
      {
        proposal_id: 4,
        vendor: { id: 4, name: 'Delta' },
        status: 'excluded',
        rank: null,
        total: null,
        reasons: [{ text: 'Review not complete (status: needs review)' }],
        requirements: [],
        scores: [],
      },
    ],
  },
  ...over,
});

const ok = (data: unknown) => Promise.resolve({ data: { data } });
function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/rfps/7/evaluation']}>
      <Routes>
        <Route path="/rfps/:id/evaluation" element={<Evaluation />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

test('the recommendation, the score table with explanations, and the totals', async () => {
  get.mockReturnValue(ok(response()) as never);
  renderPage();

  expect(await screen.findByTestId('recommendation')).toHaveTextContent(
    'Recommended: Alpha with 63.8 points, 1.3 ahead of Charlie.'
  );
  expect(screen.getByText(/A close result: a person should look/)).toBeInTheDocument();
  expect(screen.getByText('#1 Alpha')).toBeInTheDocument();
  expect(screen.getByText('Price (30%)')).toBeInTheDocument();
  const cell = screen.getByTestId('score-1-price');
  expect(cell).toHaveTextContent('96.0 → 28.8 pts');
  expect(
    within(cell).getByText('Lowest compliant price 60,000 ÷ this price × 100 = 96')
  ).toBeInTheDocument();
  expect(screen.getByTestId('score-3-price')).toHaveTextContent(
    '⚠ Currency not stated; USD assumed'
  );
  expect(screen.getByTestId('total-3')).toHaveTextContent('62.5');
});

test('disqualified and not evaluated proposals, with reasons and links to their values', async () => {
  get.mockReturnValue(ok(response()) as never);
  renderPage();

  const dq = await screen.findByTestId('disqualified-2');
  expect(dq).toHaveTextContent(
    'Mandatory requirement "RAM" not met: 16 GB; asked >= 32 GB — 16GB DDR5 (page 3)'
  );
  expect(within(dq).getByRole('link', { name: 'See the values' })).toHaveAttribute(
    'href',
    '/proposals/2/review'
  );
  expect(screen.getByText('Not evaluated')).toBeInTheDocument();
  expect(screen.getByText(/Review not complete/)).toBeInTheDocument();
  // The requirement table shows each vendor's result.
  expect(screen.getAllByText('Not met')).toHaveLength(1);
  expect(screen.getByText('Earlier evaluations')).toBeInTheDocument();
});

test('an out-of-date evaluation says so; running again shows the new result', async () => {
  get.mockReturnValue(ok(response({ stale: true })) as never);
  post.mockReturnValue(ok(response()) as never);
  renderPage();

  expect(await screen.findByTestId('stale')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Run the evaluation again'));
  await screen.findByText('Run the evaluation again');
  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/evaluations', {});
  expect(screen.queryByTestId('stale')).not.toBeInTheDocument();
});

test('before the first run; the button waits for a reviewed proposal', async () => {
  get.mockReturnValue(ok(response({ current: null, runs: [], reviewed_proposals: 0 })) as never);
  renderPage();
  expect(await screen.findByText('This RFP has not been evaluated yet.')).toBeInTheDocument();
  expect(screen.getByText('Run evaluation')).toBeDisabled();
  expect(screen.getByText(/No proposal has a completed review yet/)).toBeInTheDocument();
});

test("a failed run shows the server's message", async () => {
  get.mockReturnValue(ok(response({ current: null, runs: [] })) as never);
  post.mockRejectedValue({
    response: { data: { message: 'The criteria weights add up to 90, not 100' } },
  });
  renderPage();
  fireEvent.click(await screen.findByText('Run evaluation'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The criteria weights add up to 90, not 100'
  );
  expect(screen.getByText('Run evaluation')).toBeEnabled();
});

test('a tie, and no compliant proposal', async () => {
  const tie = response();
  tie.current!.recommendation = { proposal_id: 1, total: 63.8, gap: 0, close: true, tie: true };
  get.mockReturnValueOnce(ok(tie) as never);
  const { unmount } = renderPage();
  expect(
    await screen.findByText('It is a tie: a person has to decide between them.')
  ).toBeInTheDocument();
  unmount();

  const none = response();
  none.current!.recommendation = null;
  get.mockReturnValueOnce(ok(none) as never);
  renderPage();
  expect(
    await screen.findByText(/No proposal meets every mandatory requirement/)
  ).toBeInTheDocument();
});

test('once decided, it can no longer be run and is not called out of date', async () => {
  const rfp = { id: 7, status: 'awarded', currency: 'USD' };
  get.mockReturnValue(ok(response({ rfp, stale: true })) as never);
  renderPage();
  expect(await screen.findByText(/it is no longer evaluated/)).toBeInTheDocument();
  expect(screen.queryByText('Run the evaluation again')).not.toBeInTheDocument();
  expect(screen.queryByTestId('stale')).not.toBeInTheDocument();
  expect(screen.getByText('Decision panel')).toBeInTheDocument();
});

test('a load failure is shown', async () => {
  get.mockRejectedValue({ response: { data: { message: 'RFP not found' } } });
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('RFP not found');
});
