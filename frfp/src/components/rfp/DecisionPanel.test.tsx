import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { AwardOption, DecisionResponse } from '../../api/decisions';
import DecisionPanel from './DecisionPanel';

const mockUser = vi.hoisted(() => ({ role: 'buyer' }));
vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
const get = vi.mocked(axiosInstance.get);
const post = vi.mocked(axiosInstance.post);

const option = (id: number, name: string, rank: number, why: string[] = []): AwardOption => ({
  proposal_id: id,
  vendor: { id, name },
  rank,
  total: 95 - rank,
  is_override: rank !== 1,
  reason_required: why.length > 0,
  reason_required_because: why,
});
const open = (over: Partial<DecisionResponse> = {}): DecisionResponse => ({
  rfp: { id: 7, status: 'sent' },
  decision: null,
  can_decide: true,
  evaluation_id: 4,
  options: [
    option(1, 'Alpha', 1),
    option(3, 'Charlie', 2, ['This is not the recommended proposal']),
  ],
  ...over,
});
const decided: DecisionResponse = open({
  can_decide: false,
  options: [],
  decision: {
    id: 1,
    outcome: 'award',
    evaluation_id: 4,
    selected: { proposal_id: 3, vendor: { id: 3, name: 'Charlie' } },
    recommended: { proposal_id: 1, vendor: { id: 1, name: 'Alpha' } },
    is_override: true,
    reason: 'Charlie supports our docking stations',
    decided_by: { id: 2, name: 'Bea' },
    decided_at: '2026-12-22T12:00:00.000Z',
  },
});
const ok = (data: unknown) => Promise.resolve({ data: { data } }) as never;
const onDecided = vi.fn();
const renderPanel = () => render(<DecisionPanel rfpId={7} onDecided={onDecided} />);

beforeEach(() => {
  mockUser.role = 'buyer';
  get.mockReset().mockReturnValue(ok(open()));
  post.mockReset().mockReturnValue(ok(decided));
  onDecided.mockReset();
});

test('awarding the recommended proposal: no reason needed, but it is confirmed first', async () => {
  renderPanel();
  expect(screen.queryByText('Continue')).not.toBeInTheDocument();
  fireEvent.click(await screen.findByLabelText('Award Alpha (#1, 94.0 points, recommended)'));
  fireEvent.click(screen.getByText('Continue'));
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByText(/Award this RFP to Alpha\?/)).toHaveTextContent('final');

  fireEvent.click(screen.getByText('Back'));
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Confirm the decision'));
  await screen.findByTestId('decision');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/decision', {
    outcome: 'award',
    evaluation_id: 4,
    proposal_id: 1,
  });
  expect(onDecided).toHaveBeenCalledTimes(1);
});

test('an override needs a reason of 20 characters', async () => {
  renderPanel();
  fireEvent.click(await screen.findByLabelText('Award Charlie (#2, 93.0 points)'));
  expect(screen.getByText(/This is not the recommended proposal/)).toBeInTheDocument();
  const reason = screen.getByLabelText(/Reason \(required, at least 20 characters\)/);
  fireEvent.change(reason, { target: { value: `  ${'x'.repeat(19)}  ` } });
  expect(screen.getByText('Continue')).toBeDisabled();
  fireEvent.change(reason, { target: { value: 'Charlie supports our docking stations' } });
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Confirm the decision'));

  expect(await screen.findByTestId('decision')).toHaveTextContent(
    /Awarded to Charlie.*overrides the recommendation, Alpha.*docking stations.*Decided by Bea/
  );
});

test('without a current evaluation only closing the RFP is possible, with a reason', async () => {
  get.mockReturnValue(ok(open({ evaluation_id: null, options: [] })));
  renderPanel();
  expect(await screen.findByText(/run an up-to-date evaluation first/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Reject all proposals'));
  expect(screen.getByText('Continue')).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Reason/), {
    target: { value: 'The budget was withdrawn by finance' },
  });
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Confirm the decision'));
  await screen.findByTestId('decision');
  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/decision', {
    outcome: 'reject_all',
    reason: 'The budget was withdrawn by finance',
  });
});

test("the server's refusal is shown and nothing is recorded", async () => {
  post.mockRejectedValue({
    response: { data: { message: 'Something changed since this evaluation' } },
  });
  renderPanel();
  fireEvent.click(await screen.findByLabelText(/Award Alpha/));
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Confirm the decision'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Something changed');
  expect(onDecided).not.toHaveBeenCalled();
  expect(screen.getByText('Continue')).toBeEnabled();
});

test('an evaluator sees that there is no decision yet, and no form', async () => {
  mockUser.role = 'evaluator';
  renderPanel();
  expect(await screen.findByText(/A buyer decides about this RFP/)).toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
});
