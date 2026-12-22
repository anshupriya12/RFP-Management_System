import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import type { DecisionResponse } from '../api/decisions';
import type { EvaluationsResponse } from '../api/evaluations';
import EvaluationReport from './EvaluationReport';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const get = vi.mocked(axiosInstance.get);

const rfp = { id: 7, reference: 'RFP-2026-0012', title: '50 laptops', status: 'sent' };
const evaluations = (over: Partial<EvaluationsResponse> = {}): EvaluationsResponse => ({
  rfp: { id: 7, status: 'sent', currency: 'USD' },
  reviewed_proposals: 2,
  stale: false,
  runs: [],
  current: {
    id: 2,
    created_at: '2026-12-22T11:00:00.000Z',
    created_by: { id: 1, name: 'Bea' },
    engine_version: 'v2',
    context: {
      currency: 'USD',
      required_delivery_days: 30,
      required_warranty_months: 36,
      preferred_net_days: 60,
    },
    criteria: [
      { key: 'technical', weight: 70 },
      { key: 'price', weight: 30 },
    ],
    recommendation: { proposal_id: 1, total: 98.8, gap: 1.3, close: true, tie: false },
    results: [
      {
        proposal_id: 1,
        vendor: { id: 1, name: 'Alpha' },
        status: 'ranked',
        rank: 1,
        total: 98.8,
        reasons: [],
        requirements: [
          {
            requirement_id: 1,
            description: 'RAM',
            category: 'technical',
            is_mandatory: true,
            field_id: 5,
            quote: null,
            locator: null,
            result: 'met',
            explanation: '32 GB; asked >= 32 GB',
            flags: [],
          },
        ],
        scores: [
          {
            criterion_key: 'technical',
            weight: 70,
            score: 100,
            weighted: 70,
            explanation: '1 of 1 met: 100',
            flags: [],
          },
          {
            criterion_key: 'price',
            weight: 30,
            score: 96,
            weighted: 28.8,
            explanation: 'Lowest compliant price 60,000 ÷ 62,500 × 100 = 96',
            flags: ['Tax rate not stated'],
          },
        ],
      },
      {
        proposal_id: 2,
        vendor: { id: 2, name: 'Bravo' },
        status: 'disqualified',
        rank: null,
        total: null,
        reasons: [
          { text: 'Mandatory requirement "RAM" not met', quote: '16GB DDR5', locator: 'page 3' },
        ],
        requirements: [
          {
            requirement_id: 1,
            description: 'RAM',
            category: 'technical',
            is_mandatory: true,
            field_id: 9,
            quote: '16GB DDR5',
            locator: 'page 3',
            result: 'not_met',
            explanation: '16 GB; asked >= 32 GB',
            flags: [],
          },
        ],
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
const noDecision: DecisionResponse = {
  rfp: { id: 7, status: 'sent' },
  decision: null,
  can_decide: true,
  evaluation_id: 2,
  options: [],
};

const ok = (data: unknown) => Promise.resolve({ data: { data } });
function serve(e: EvaluationsResponse, d: DecisionResponse = noDecision) {
  get.mockImplementation(((url: string) =>
    url.endsWith('/evaluations') ? ok(e) : url.endsWith('/decision') ? ok(d) : ok(rfp)) as never);
}
const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/rfps/7/evaluation/report']}>
      <Routes>
        <Route path="/rfps/:id/evaluation/report" element={<EvaluationReport />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  get.mockReset();
});

test('writes out the ranking and every calculation, with nothing collapsed', async () => {
  serve(evaluations());
  renderPage();
  expect(await screen.findByText('Evaluation report · RFP-2026-0012')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '50 laptops' })).toBeInTheDocument();

  const ranking = within(screen.getByTestId('report-ranking'));
  expect(ranking.getByText('Technical compliance (70%)')).toBeInTheDocument();
  expect(ranking.getByText('28.8')).toBeInTheDocument();
  expect(ranking.getByText('98.8')).toBeInTheDocument();

  // Calculations are visible text, not inside a closed <details>.
  expect(screen.getByText('Lowest compliant price 60,000 ÷ 62,500 × 100 = 96')).toBeVisible();
  expect(screen.getByText('⚠ Tax rate not stated')).toBeInTheDocument();
  expect(document.querySelector('details')).toBeNull();

  expect(screen.getByText(/Alpha/, { selector: 'strong' })).toBeInTheDocument();
  expect(screen.getByTestId('report-decision')).toHaveTextContent('No decision has been made yet');
  expect(screen.getByText('Mandatory requirement "RAM" not met')).toBeInTheDocument();
  expect(screen.getByText('16 GB; asked >= 32 GB')).toBeInTheDocument();
  expect(screen.getByText('Review not complete (status: needs review)')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Print / save as PDF' })).toBeInTheDocument();
  expect(screen.queryByTestId('report-stale')).not.toBeInTheDocument();
});

test('shows the decision, an override and its reason', async () => {
  serve(evaluations({ rfp: { id: 7, status: 'awarded', currency: 'USD' } }), {
    ...noDecision,
    can_decide: false,
    decision: {
      id: 1,
      outcome: 'award',
      evaluation_id: 2,
      selected: { proposal_id: 3, vendor: { id: 3, name: 'Charlie' } },
      recommended: { proposal_id: 1, vendor: { id: 1, name: 'Alpha' } },
      is_override: true,
      reason: 'Charlie already supports our fleet and offers next-day replacement.',
      decided_by: { id: 2, name: 'Mo' },
      decided_at: '2026-12-23T09:00:00.000Z',
    },
  });
  renderPage();
  const decision = await screen.findByTestId('report-decision');
  expect(decision).toHaveTextContent('Awarded: Charlie, by Mo');
  expect(decision).toHaveTextContent('This overrides the recommendation of Alpha.');
  expect(decision).toHaveTextContent('Reason: Charlie already supports our fleet');
});

test('warns when the evaluation is out of date', async () => {
  serve(evaluations({ stale: true }));
  renderPage();
  expect(await screen.findByTestId('report-stale')).toHaveTextContent('Out of date');
});

test('no evaluation yet: says so; a failed load shows the error', async () => {
  serve(evaluations({ current: null }));
  const { unmount } = renderPage();
  expect(await screen.findByText(/has not been evaluated yet/)).toBeInTheDocument();
  unmount();

  // All three loads fail; each call gets its own rejected promise.
  get.mockImplementation((() =>
    Promise.reject({ response: { data: { message: 'RFP not found' } } })) as never);
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('RFP not found');
});
