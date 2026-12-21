import { fireEvent, render, screen } from '@testing-library/react';
import { act, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { Proposal } from '../../api/rfps';
import ProposalsPanel from './ProposalsPanel';

vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn() } }));

const get = vi.mocked(axiosInstance.get);
// The panel links to the review page (P1.8), so it needs a router.
const renderPanel = (ui: ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

const PROPOSAL: Proposal = {
  id: 1,
  status: 'received',
  vendor: { id: 5, name: 'Acme', email: 'sales@acme.example' },
  last_received_at: '2026-12-22T10:00:00.000Z',
  extraction: null,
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
      text_status: 'ok',
      text_error: null,
      page_count: 1,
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
      text_status: 'ok',
      text_error: null,
      page_count: 3,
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
      text_status: null,
      text_error: null,
      page_count: null,
    },
  ],
};

beforeEach(() => get.mockReset());

test('lists each vendor’s documents: files to download, and why others were not kept', async () => {
  get.mockResolvedValue({ data: { data: [PROPOSAL] } });
  renderPanel(<ProposalsPanel rfpId={7} />);

  const link = await screen.findByRole('link', { name: 'quote.pdf' });
  expect(link.getAttribute('href')).toMatch(/\/api\/v1\/documents\/11\/download$/);
  expect(screen.getByText(/Acme \(sales@acme\.example\)/)).toBeInTheDocument();
  expect(screen.getByText('(2.0 MB)')).toBeInTheDocument();
  expect(
    screen.getByText(/setup\.exe: not kept, this file type is not accepted/)
  ).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /setup/ })).toBeNull();
  expect(screen.getByText(/^Email text/)).toBeInTheDocument();
  expect(screen.getByText(/Text read \(3 pages\)/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/api/v1/rfps/7/proposals');
});

const withDocument = (fields: Partial<Proposal['documents'][number]>): Proposal => ({
  ...PROPOSAL,
  documents: [{ ...PROPOSAL.documents[1], ...fields }],
});

test('says when a file looks scanned, or why its text could not be read', async () => {
  get.mockResolvedValueOnce({
    data: { data: [withDocument({ text_status: 'low_text', page_count: 1 })] },
  });
  const { unmount } = renderPanel(<ProposalsPanel rfpId={7} />);
  expect(await screen.findByText(/Looks scanned: .*need OCR \(1 page\)/)).toBeInTheDocument();
  unmount();

  get.mockResolvedValueOnce({
    data: { data: [withDocument({ text_status: 'failed', text_error: 'encrypted' })] },
  });
  renderPanel(<ProposalsPanel rfpId={7} />);
  expect(
    await screen.findByText(/Text could not be read: the file is password-protected/)
  ).toBeInTheDocument();
});

afterEach(() => vi.useRealTimers());

test('while a file is being read, checks again every few seconds until it is done', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  get.mockResolvedValueOnce({ data: { data: [withDocument({ text_status: 'pending' })] } });
  get.mockResolvedValueOnce({
    data: { data: [withDocument({ text_status: 'ok', page_count: 2 })] },
  });
  renderPanel(<ProposalsPanel rfpId={7} />);

  expect(await screen.findByText(/Reading text…/)).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(await screen.findByText(/Text read \(2 pages\)/)).toBeInTheDocument();

  // Done: no more checks.
  await act(() => vi.advanceTimersByTimeAsync(20000));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

test('says when nothing has arrived yet', async () => {
  get.mockResolvedValue({ data: { data: [] } });
  renderPanel(<ProposalsPanel rfpId={7} />);
  expect(await screen.findByText(/No proposals yet/)).toBeInTheDocument();
});

test('shows a failure, and Refresh loads again', async () => {
  get.mockRejectedValueOnce({
    isAxiosError: true,
    response: { data: { message: 'RFP not found' } },
  });
  get.mockResolvedValueOnce({ data: { data: [PROPOSAL] } });
  renderPanel(<ProposalsPanel rfpId={7} />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded|RFP not found/);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('link', { name: 'quote.pdf' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('shows what the extraction found, and checks again while a proposal is being extracted', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const summary = {
    total: 14,
    verified: 9,
    quote_not_found: 1,
    inconsistent: 1,
    conflicting: 0,
    missing: 3,
    human_verified: 0,
    human_edited: 0,
  };
  get.mockResolvedValueOnce({ data: { data: [{ ...PROPOSAL, status: 'processing' }] } });
  get.mockResolvedValueOnce({
    data: { data: [{ ...PROPOSAL, status: 'needs_review', extraction: summary }] },
  });
  renderPanel(<ProposalsPanel rfpId={7} />);

  expect(await screen.findByText(/Extracting prices and terms/)).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(await screen.findByText(/Extracted 14 values/)).toHaveTextContent(
    'Extracted 14 values: 9 verified, 2 to check, 3 not stated. Review values'
  );
  expect(screen.getByRole('link', { name: 'Review values' })).toHaveAttribute(
    'href',
    '/proposals/1/review'
  );
});

test('a reviewed proposal says so and links to its review', async () => {
  const summary = {
    total: 3,
    verified: 1,
    quote_not_found: 0,
    inconsistent: 0,
    conflicting: 0,
    missing: 0,
    human_verified: 1,
    human_edited: 1,
  };
  get.mockResolvedValueOnce({
    data: { data: [{ ...PROPOSAL, status: 'verified', extraction: summary }] },
  });
  renderPanel(<ProposalsPanel rfpId={7} />);
  expect(await screen.findByText(/Review complete/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'See the review' })).toBeInTheDocument();
});

test('says when the extraction failed', async () => {
  get.mockResolvedValueOnce({ data: { data: [{ ...PROPOSAL, status: 'failed' }] } });
  renderPanel(<ProposalsPanel rfpId={7} />);
  expect(await screen.findByText(/could not be extracted\.$/)).toBeInTheDocument();
});
