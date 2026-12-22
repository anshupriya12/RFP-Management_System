import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { TimelineEntry } from '../../api/decisions';
import AuditTimeline from './AuditTimeline';

vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn() } }));
const get = vi.mocked(axiosInstance.get);

let nextId = 1;
const entry = (action: string, over: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id: nextId++,
  at: '2026-12-22T12:00:00.000Z',
  actor: { id: 2, name: 'Bea' },
  action,
  proposal_id: null,
  vendor: null,
  field_key: null,
  before: null,
  after: null,
  reason: null,
  ...over,
});

beforeEach(() => get.mockReset());

test('shows each entry as a sentence, with who and why; unknown actions by name', async () => {
  const entries = [
    entry('rfp.create'),
    entry('extracted_field.edit', {
      vendor: 'Alpha',
      field_key: 'total_price',
      before: { value: 50000, unit: 'USD' },
      after: { value: null, unit: 'USD' },
    }),
    entry('extraction.reviews_carried_over', {
      vendor: 'Alpha',
      actor: null,
      after: { fields: 3 },
    }),
    entry('rfp.decision', {
      after: { outcome: 'award', is_override: true },
      reason: 'Supports our docking stations',
    }),
    entry('something.new'),
  ];
  get.mockResolvedValue({ data: { data: entries } });
  render(<AuditTimeline rfpId={7} />);
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Show history'));

  const items = await screen.findAllByRole('listitem');
  expect(get).toHaveBeenCalledWith('/api/v1/rfps/7/audit');
  expect(items.map((li) => li.querySelector('p')!.textContent)).toEqual([
    'Created the RFP',
    `Changed total price of Alpha from ${(50000).toLocaleString()} USD to Not stated`,
    'Kept 3 earlier review(s) of Alpha after a new extraction',
    'Awarded the RFP, overriding the recommendation',
    'something.new',
  ]);
  expect(items[0]).toHaveTextContent('Bea ·');
  expect(items[2]).toHaveTextContent('System ·');
  expect(items[3]).toHaveTextContent('Reason: Supports our docking stations');
});

test('an empty history and a failure', async () => {
  get.mockRejectedValueOnce({ response: { data: { message: 'RFP not found' } } });
  get.mockResolvedValueOnce({ data: { data: [] } });
  render(<AuditTimeline rfpId={7} />);
  fireEvent.click(screen.getByText('Show history'));
  expect(await screen.findByRole('alert')).toHaveTextContent('RFP not found');
  fireEvent.click(screen.getByText('Show history'));
  expect(await screen.findByText('Nothing recorded yet.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
