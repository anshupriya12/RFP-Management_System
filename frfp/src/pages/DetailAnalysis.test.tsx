import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import DetailAnalysis from './DetailAnalysis';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn() } }));

function renderPage(replies: object[]) {
  vi.mocked(axiosInstance.get).mockResolvedValue({ data: { data: replies } });
  return render(
    <MemoryRouter initialEntries={['/analysis/7']}>
      <Routes>
        <Route path="/analysis/:id" element={<DetailAnalysis />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => vi.mocked(axiosInstance.get).mockReset());

test('a reply from an uninvited sender is labelled and never marked best', async () => {
  renderPage([
    { id: 1, vendor_email: 'stranger@other.example', ai_status: 'sender_mismatch', ai_score: null },
    { id: 2, vendor_email: 'sales@acme.example', ai_status: 'pending', ai_score: null },
  ]);

  const badge = await screen.findByText('Sender not invited');
  expect(badge).toHaveAttribute('title', expect.stringContaining('not sent to'));
  expect(screen.queryByText(/Best Vendor/)).not.toBeInTheDocument();
});

test('only the highest scored reply is marked best', async () => {
  renderPage([
    { id: 1, vendor_email: 'a@vendor.example', ai_status: 'completed', ai_score: '7.50' },
    { id: 2, vendor_email: 'b@vendor.example', ai_status: 'completed', ai_score: '9.00' },
    { id: 3, vendor_email: 'c@vendor.example', ai_status: 'pending', ai_score: null },
  ]);

  expect(await screen.findAllByText(/Best Vendor/)).toHaveLength(1);
  const best = screen.getByText(/Best Vendor/).closest('div');
  expect(best).toHaveTextContent('b@vendor.example');
});

test('a failed load shows the message instead of an endless loader', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce({
    response: { status: 404, data: { message: 'Not found' } },
  });
  render(
    <MemoryRouter initialEntries={['/analysis/7']}>
      <Routes>
        <Route path="/analysis/:id" element={<DetailAnalysis />} />
      </Routes>
    </MemoryRouter>
  );

  expect(await screen.findByRole('alert')).toHaveTextContent('Not found');
  expect(screen.queryByText('Loading replies...')).not.toBeInTheDocument();
});
