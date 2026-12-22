import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../../api/axiosInstance';
import type { Invitation } from '../../api/rfps';
import InvitationsPanel, { INVITATION_POLL_MS } from './InvitationsPanel';

vi.mock('../../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const VENDORS = [
  { id: 5, vendor_name: 'Acme', vendor_email: 'sales@acme.example', is_active: true },
  { id: 6, vendor_name: 'Globex', vendor_email: 'rfp@globex.example', is_active: true },
  { id: 8, vendor_name: 'Initech', vendor_email: 'buy@initech.example', is_active: true },
];
const inv = (vendorId: number, over: Partial<Invitation> = {}): Invitation => {
  const v = VENDORS.find((x) => x.id === vendorId)!;
  return {
    id: vendorId * 10,
    vendor: { id: v.id, name: v.vendor_name, email: v.vendor_email },
    status: 'queued',
    error_code: null,
    sent_to_email: null,
    sent_at: null,
    ...over,
  };
};

let invitations: Invitation[][];
const get = vi.mocked(axiosInstance.get);
const post = vi.mocked(axiosInstance.post);

beforeEach(() => {
  invitations = [[]];
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/v1/vendors') return { data: { data: VENDORS } };
    // Each request for the statuses returns the next prepared list (the last one repeats).
    const next = invitations.length > 1 ? invitations.shift()! : invitations[0];
    return { data: { data: next } };
  });
  post.mockReset();
});
afterEach(() => vi.useRealTimers());

const statusRows = () =>
  within(screen.getByRole('table', { name: 'Sending status' }))
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.textContent);

test('a buyer picks vendors; only ids are sent, and the panel shows each status', async () => {
  invitations = [[], [inv(5), inv(6)]];
  post.mockResolvedValueOnce({
    data: { message: 'Sending started', data: { queued: [inv(5), inv(6)], skipped: [] } },
  });
  render(<InvitationsPanel rfpId={7} canSend onChange={() => {}} />);

  expect(
    await screen.findByText('This RFP has not been sent to any vendor yet.')
  ).toBeInTheDocument();
  const send = screen.getByRole('button', { name: 'Send to selected vendors' });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Acme/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Globex/ }));
  fireEvent.click(send);

  expect(await screen.findByText('Sending started')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/invitations', { vendor_ids: [5, 6] });
  await screen.findByRole('table', { name: 'Sending status' });
  expect(statusRows()).toEqual([
    'Acme (sales@acme.example)Queued',
    'Globex (rfp@globex.example)Queued',
  ]);
  // Vendors who already have the RFP are no longer offered.
  expect(screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual([
    'Initech (buy@initech.example)',
  ]);
  expect(screen.getByText(/check that the worker process is running/)).toBeInTheDocument();
});

test('while emails are queued it checks again, and reloads the RFP when sending ends', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  invitations = [
    [inv(5), inv(6, { status: 'sending' })],
    [
      inv(5, { status: 'sent', sent_at: '2026-12-21T10:00:00Z' }),
      inv(6, { status: 'failed', error_code: 'SMTP_REJECTED' }),
    ],
  ];
  const onChange = vi.fn();
  render(<InvitationsPanel rfpId={7} canSend onChange={onChange} />);

  await screen.findByText('Sending…');
  expect(onChange).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(INVITATION_POLL_MS));

  expect(await screen.findByText(/^Sent /)).toBeInTheDocument();
  expect(screen.getByText(/Failed: The mail server refused this email/)).toBeInTheDocument();
  expect(onChange).toHaveBeenCalledTimes(1);

  // Nothing is in progress any more: no further checks.
  const calls = get.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(INVITATION_POLL_MS * 3));
  expect(get.mock.calls.length).toBe(calls);
});

test('failed vendors can be retried in one click', async () => {
  invitations = [
    [
      inv(5, { status: 'failed', error_code: 'SEND_UNCERTAIN' }),
      inv(6, { status: 'failed', error_code: 'SMTP_ERROR' }),
      inv(8, { status: 'sent', sent_at: '2026-12-21T10:00:00Z' }),
    ],
  ];
  post.mockResolvedValueOnce({
    data: { message: 'Sending started', data: { queued: [], skipped: [] } },
  });
  render(<InvitationsPanel rfpId={7} canSend onChange={() => {}} />);

  expect(await screen.findByText(/may already have this email/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry failed (2)' }));

  expect(post).toHaveBeenCalledWith('/api/v1/rfps/7/invitations', { vendor_ids: [5, 6] });
  expect(await screen.findByText('Every vendor has been sent this RFP.')).toBeInTheDocument();
});

test('an inactive vendor is not offered or retried; a changed address shows where it went', async () => {
  get.mockImplementation(async (url: string) =>
    url === '/api/v1/vendors'
      ? { data: { data: VENDORS.map((v) => ({ ...v, is_active: v.id === 5 })) } }
      : {
          data: {
            data: [
              inv(6, { status: 'failed', error_code: 'VENDOR_INACTIVE' }),
              inv(8, { status: 'sent', sent_to_email: 'old@initech.example' }),
            ],
          },
        }
  );
  render(<InvitationsPanel rfpId={7} canSend onChange={() => {}} />);
  expect(await screen.findByRole('checkbox', { name: /Acme/ })).toBeInTheDocument();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.getByText(/The vendor was deactivated/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Retry failed/ })).not.toBeInTheDocument();
  expect(screen.getByText('sent to old@initech.example')).toBeInTheDocument();
});

test('a refused send shows the server message and re-enables the button', async () => {
  post.mockRejectedValueOnce({
    response: { data: { message: 'Approve the RFP before sending it' } },
  });
  render(<InvitationsPanel rfpId={7} canSend onChange={() => {}} />);

  fireEvent.click(await screen.findByRole('checkbox', { name: /Acme/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send to selected vendors' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Approve the RFP before sending it');
  expect(screen.getByRole('button', { name: 'Send to selected vendors' })).toBeEnabled();
});

test('an evaluator sees the statuses but cannot send', async () => {
  invitations = [[inv(5, { status: 'failed', error_code: 'SMTP_REJECTED' })]];
  render(<InvitationsPanel rfpId={7} canSend={false} onChange={() => {}} />);

  await screen.findByRole('table', { name: 'Sending status' });
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Retry failed|Send to/ })).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalledWith('/api/v1/vendors');
});
