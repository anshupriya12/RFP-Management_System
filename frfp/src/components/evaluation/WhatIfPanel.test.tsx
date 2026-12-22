import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { WhatIfResponse } from '../../api/evaluations';
import WhatIfPanel from './WhatIfPanel';

vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const post = vi.mocked(axiosInstance.post);

const criteria = [
  { key: 'technical', weight: 70 },
  { key: 'price', weight: 30 },
];
const standing = (rank: number | null, total: number | null) => ({
  status: (rank === null ? 'disqualified' : 'ranked') as 'ranked' | 'disqualified',
  rank,
  total,
});
const answer = (over: Partial<WhatIfResponse> = {}): WhatIfResponse => ({
  rfp: { id: 7, status: 'sent' },
  engine_version: 'v2',
  criteria: [
    { key: 'technical', weight: 70, what_if_weight: 40 },
    { key: 'price', weight: 30, what_if_weight: 60 },
  ],
  recommendation: { proposal_id: 1, total: 93.8, gap: 1.3, close: true, tie: false },
  what_if_recommendation: { proposal_id: 3, total: 95.4, gap: 0.3, close: true, tie: false },
  results: [
    {
      proposal_id: 3,
      vendor: { id: 3, name: 'Charlie' },
      now: standing(2, 92.5),
      what_if: standing(1, 95.42),
      scores: [],
    },
    {
      proposal_id: 1,
      vendor: { id: 1, name: 'Alpha' },
      now: standing(1, 93.8),
      what_if: standing(2, 95.1),
      scores: [],
    },
    {
      proposal_id: 2,
      vendor: { id: 2, name: 'Bravo' },
      now: standing(null, null),
      what_if: standing(null, null),
      scores: [],
    },
  ],
  excluded: [
    {
      proposal_id: 4,
      vendor: { id: 4, name: 'Delta' },
      reasons: [{ text: 'Review not complete' }],
    },
  ],
  ...over,
});

const weight = (label: string) => screen.getByLabelText(`${label} weight`);
const compare = () => screen.getByRole('button', { name: 'Compare' });

beforeEach(() => {
  post.mockReset();
});

test('starts from the weights shown; Compare needs weights that add up to 100', () => {
  render(<WhatIfPanel rfpId={7} criteria={criteria} />);
  expect(weight('Technical compliance')).toHaveValue(70);
  expect(compare()).toBeEnabled();

  fireEvent.change(weight('Price'), { target: { value: '50' } });
  expect(screen.getByTestId('what-if-total')).toHaveTextContent('Total: 120.0% (must be 100)');
  expect(compare()).toBeDisabled();

  fireEvent.change(weight('Price'), { target: { value: '' } });
  expect(compare()).toBeDisabled();
  fireEvent.change(weight('Technical compliance'), { target: { value: '-10' } });
  expect(screen.getByTestId('what-if-total')).toHaveTextContent('each weight from 0 to 100');
});

test('sends the weights and shows how each rank would move; nothing is saved', async () => {
  post.mockResolvedValue({ data: { data: answer() } });
  render(<WhatIfPanel rfpId={7} criteria={criteria} />);
  fireEvent.change(weight('Technical compliance'), { target: { value: '40' } });
  fireEvent.change(weight('Price'), { target: { value: '60' } });
  fireEvent.click(compare());

  expect(await screen.findByTestId('what-if-verdict')).toHaveTextContent(
    'With these weights, Charlie would be recommended instead of Alpha.'
  );
  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/evaluations/what-if', {
    weights: { technical: 40, price: 60 },
  });
  expect(screen.getByTestId('what-if-verdict')).toHaveTextContent('Not saved');
  const charlie = within(screen.getByTestId('what-if-3'));
  expect(charlie.getByText('#2 · 92.5 pts')).toBeInTheDocument();
  expect(charlie.getByText('#1 · 95.4 pts')).toBeInTheDocument();
  expect(charlie.getByText('↑ 1')).toBeInTheDocument();
  expect(within(screen.getByTestId('what-if-1')).getByText('↓ 1')).toBeInTheDocument();
  expect(screen.getByTestId('what-if-2')).toHaveTextContent('Disqualified');
  expect(screen.getByText('Not evaluated: Delta.')).toBeInTheDocument();

  // A result belongs to the weights shown: editing them clears it.
  fireEvent.change(weight('Price'), { target: { value: '59' } });
  expect(screen.queryByTestId('what-if-verdict')).not.toBeInTheDocument();
});

test('the same recommendation is said plainly; Reset brings back the weights shown', async () => {
  post.mockResolvedValue({
    data: {
      data: answer({
        what_if_recommendation: { proposal_id: 1, total: 94, gap: 4, close: false, tie: false },
      }),
    },
  });
  render(<WhatIfPanel rfpId={7} criteria={criteria} />);
  fireEvent.click(compare());
  expect(await screen.findByTestId('what-if-verdict')).toHaveTextContent(
    'The recommendation stays the same: Alpha.'
  );
  fireEvent.change(weight('Price'), { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(weight('Price')).toHaveValue(30);
});

test('a failure is shown and the button works again', async () => {
  post.mockRejectedValueOnce({ response: { data: { message: 'The weights add up to 90, not 100' } } });
  render(<WhatIfPanel rfpId={7} criteria={criteria} />);
  fireEvent.click(compare());
  expect(await screen.findByRole('alert')).toHaveTextContent('The weights add up to 90, not 100');
  expect(compare()).toBeEnabled();
});
