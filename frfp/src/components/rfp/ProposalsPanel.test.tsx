import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { Proposal } from '../../api/rfps';
import ProposalsPanel from './ProposalsPanel';

vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn() } }));

const get = vi.mocked(axiosInstance.get);

const PROPOSAL: Proposal = {
  id: 1,
  status: 'received',
  vendor: { id: 5, name: 'Acme', email: 'sales@acme.example' },
  last_received_at: '2026-12-22T10:00:00.000Z',
  documents: [
    {
      id: 10,
      source: 'email_body',
      filename: null,
      mime_type: 'text/plain',
      size_bytes: 20,
      status: 'stored',
      reject_reason: null,
      received_at: '2026-12-22T10:00:00.000Z',
      downloadable: false,
    },
    {
      id: 11,
      source: 'attachment',
      filename: 'quote.pdf',
      mime_type: 'application/pdf',
      size_bytes: 2 * 1024 * 1024,
      status: 'stored',
      reject_reason: null,
      received_at: '2026-12-22T10:00:00.000Z',
      downloadable: true,
    },
    {
      id: 12,
      source: 'attachment',
      filename: 'setup.exe',
      mime_type: null,
      size_bytes: 70,
      status: 'rejected',
      reject_reason: 'type_not_allowed',
      received_at: '2026-12-22T10:00:00.000Z',
      downloadable: false,
    },
  ],
};

beforeEach(() => get.mockReset());

test('lists each vendor’s documents: files to download, and why others were not kept', async () => {
  get.mockResolvedValue({ data: { data: [PROPOSAL] } });
  render(<ProposalsPanel rfpId={7} />);

  const link = await screen.findByRole('link', { name: 'quote.pdf' });
  expect(link.getAttribute('href')).toMatch(/\/api\/v1\/documents\/11\/download$/);
  expect(screen.getByText(/Acme \(sales@acme\.example\)/)).toBeInTheDocument();
  expect(screen.getByText('(2.0 MB)')).toBeInTheDocument();
  expect(
    screen.getByText(/setup\.exe: not kept, this file type is not accepted/)
  ).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /setup/ })).toBeNull();
  expect(screen.getByText(/^Email text/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/api/v1/rfps/7/proposals');
});

test('says when nothing has arrived yet', async () => {
  get.mockResolvedValue({ data: { data: [] } });
  render(<ProposalsPanel rfpId={7} />);
  expect(await screen.findByText(/No proposals yet/)).toBeInTheDocument();
});

test('shows a failure, and Refresh loads again', async () => {
  get.mockRejectedValueOnce({
    isAxiosError: true,
    response: { data: { message: 'RFP not found' } },
  });
  get.mockResolvedValueOnce({ data: { data: [PROPOSAL] } });
  render(<ProposalsPanel rfpId={7} />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded|RFP not found/);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('link', { name: 'quote.pdf' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});
