import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import Analysis from './Analysis';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn() } }));

const apiError = (status: number, message: string) => ({ response: { status, data: { message } } });

const procurements = [
  {
    id: 7,
    user_prompt: '50 laptops, 16 GB RAM, delivery in 30 days',
    sent_vendors: ['a@vendor.example', 'b@vendor.example'],
    createdAt: '2026-12-01T10:00:00.000Z',
    replies: [{ vendor_email: 'a@vendor.example', ai_score: 8 }],
  },
  {
    id: 8,
    user_prompt: '10 office chairs',
    sent_vendors: ['c@vendor.example'],
    createdAt: '2026-12-02T10:00:00.000Z',
    replies: [],
  },
];

beforeEach(() => {
  vi.mocked(axiosInstance.get)
    .mockReset()
    .mockResolvedValue({ data: { data: procurements } });
});

function renderPage() {
  return render(
    <MemoryRouter>
      <Analysis />
    </MemoryRouter>
  );
}

test('shows a loading state, then one row per procurement request', async () => {
  renderPage();
  expect(screen.getByText('Loading...')).toBeInTheDocument();

  expect(await screen.findByText('50 laptops, 16 GB RAM, delivery in 30 days')).toBeInTheDocument();
  expect(axiosInstance.get).toHaveBeenCalledWith('/api/v1/get-procurements');

  const rows = screen.getAllByRole('row').slice(1); // skip the header row
  expect(rows).toHaveLength(2);

  const first = within(rows[0]);
  expect(first.getByText('a@vendor.example')).toBeInTheDocument();
  expect(first.getByText('8')).toBeInTheDocument();
  expect(first.getByRole('button', { name: /view full analysis/i })).toBeInTheDocument();

  expect(within(rows[1]).getByText('No reply')).toBeInTheDocument();
});

test('every row has one cell per column header', async () => {
  renderPage();
  await screen.findByText('10 office chairs');

  const headerCount = screen.getAllByRole('columnheader').length;
  for (const row of screen.getAllByRole('row').slice(1)) {
    expect(within(row).getAllByRole('cell')).toHaveLength(headerCount);
  }
});

test('a failed load shows the message and can be retried', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  renderPage();

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  expect(screen.queryByText('Loading...')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('10 office chairs')).toBeInTheDocument();
  expect(axiosInstance.get).toHaveBeenCalledTimes(2);
});

test('with no requests yet, says so instead of an empty table', async () => {
  vi.mocked(axiosInstance.get).mockResolvedValueOnce({ data: { data: [] } });
  renderPage();

  expect(await screen.findByText('No procurement requests yet.')).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
