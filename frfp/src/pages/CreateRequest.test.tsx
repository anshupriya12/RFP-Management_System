import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import CreateRequest from './CreateRequest';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const apiError = (status: number, message: string) => ({
  response: { status, data: { success: false, message } },
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/create-request']}>
      <Routes>
        <Route path="/create-request" element={<CreateRequest />} />
        <Route path="/rfps/:id" element={<p>Editor for RFP</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.mocked(axiosInstance.get)
    .mockReset()
    .mockResolvedValue({
      data: {
        data: [
          {
            id: 3,
            reference: 'RFP-2026-0003',
            title: 'Chairs',
            status: 'draft',
            ai_draft_status: 'processing',
            submission_deadline: null,
          },
          {
            id: 2,
            reference: 'RFP-2026-0002',
            title: 'Laptops',
            status: 'approved',
            ai_draft_status: 'ready',
            submission_deadline: '2026-12-31',
          },
        ],
      },
    });
  vi.mocked(axiosInstance.post).mockReset();
});

const typeRequest = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText(/describe your procurement/i), {
    target: { value: text },
  });

test('lists RFPs with their status and links to the editor', async () => {
  renderPage();
  expect(await screen.findByRole('link', { name: 'RFP-2026-0003' })).toHaveAttribute(
    'href',
    '/rfps/3'
  );
  expect(screen.getByText('AI drafting…')).toBeInTheDocument();
  expect(screen.getByText('approved')).toBeInTheDocument();
});

test('starting a draft opens its editor', async () => {
  vi.mocked(axiosInstance.post).mockResolvedValueOnce({
    data: { data: { id: 7, reference: 'RFP-2026-0007' } },
  });
  renderPage();
  const button = screen.getByRole('button', { name: 'Generate draft' });
  expect(button).toBeDisabled(); // no text yet

  typeRequest('  50 laptops  ');
  fireEvent.click(button);

  expect(await screen.findByText('Editor for RFP')).toBeInTheDocument();
  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/rfps', { request: '50 laptops' });
});

test('a failure shows the server message and keeps the text', async () => {
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(
    apiError(503, 'Drafting could not be started. Please try again.')
  );
  renderPage();
  typeRequest('50 laptops');
  fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Drafting could not be started');
  expect(screen.getByPlaceholderText(/describe your procurement/i)).toHaveValue('50 laptops');
  expect(screen.getByRole('button', { name: 'Generate draft' })).toBeEnabled();
});

test('a list failure can be retried', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce(
    apiError(500, 'Something went wrong. Please try again.')
  );
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Laptops')).toBeInTheDocument();
});
