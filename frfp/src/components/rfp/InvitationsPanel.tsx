import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../api/errorMessage';
import { isSending, rfpApi, type Invitation } from '../../api/rfps';
import { vendorApi, type Vendor } from '../../api/vendors';

// How often the panel checks again while emails are queued or being sent.
export const INVITATION_POLL_MS = 2000;

const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const primary =
  'bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';

// Why an email was not sent, in words a buyer can act on (error codes from the worker).
const FAILURE_REASONS: Record<string, string> = {
  SMTP_REJECTED: "The mail server refused this email. Check the vendor's address.",
  SMTP_AUTH_FAILED:
    'The mail server refused our login. Ask an administrator to check the SMTP settings.',
  SMTP_ERROR: 'The mail server could not be reached.',
  SEND_UNCERTAIN:
    'Sending was interrupted. The vendor may already have this email; check before sending again.',
  RFP_NOT_APPROVED: 'The RFP was no longer approved when the email was due to go out.',
  VENDOR_INACTIVE: 'The vendor was deactivated before the email was sent.',
  QUEUE_UNAVAILABLE: 'Sending could not be started.',
};

function statusText(inv: Invitation): string {
  switch (inv.status) {
    case 'queued':
      return inv.error_code ? 'Queued (retrying after a temporary error)' : 'Queued';
    case 'sending':
      return 'Sending…';
    case 'sent':
      return inv.sent_at ? `Sent ${new Date(inv.sent_at).toLocaleString()}` : 'Sent';
    case 'responded':
      return 'Replied';
    case 'failed':
      return `Failed: ${FAILURE_REASONS[inv.error_code ?? ''] ?? 'Sending failed.'}`;
  }
}

// Sending the approved RFP to vendors (P1.4): each vendor's status, polled while emails are
// queued; buyers pick vendors and retry failures, evaluators only see the statuses.
function InvitationsPanel({
  rfpId,
  canSend,
  onChange,
}: {
  rfpId: number;
  canSend: boolean;
  onChange: () => void;
}) {
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    rfpApi
      .invitations(rfpId)
      .then((next) => active && (setInvitations(next), setError('')))
      .catch(
        (err) => active && setError(errorMessage(err, 'The sending status could not be loaded.'))
      );
    return () => {
      active = false;
    };
  }, [rfpId, reload]);

  useEffect(() => {
    if (!canSend) return;
    let active = true;
    // Only active vendors can be sent an RFP, or sent it again.
    vendorApi
      .list()
      .then((list) => active && setVendors(list.filter((v) => v.is_active)))
      .catch(
        (err) => active && setError(errorMessage(err, 'The vendor list could not be loaded.'))
      );
    return () => {
      active = false;
    };
  }, [canSend, reload]);

  // While emails are on their way, check again; when the last one finishes, the RFP itself may
  // have changed (approved → sent), so the editor reloads it.
  const inProgress = (invitations ?? []).some(isSending);
  const wasInProgress = useRef(false);
  useEffect(() => {
    if (inProgress) {
      wasInProgress.current = true;
      const timer = setTimeout(() => setReload((n) => n + 1), INVITATION_POLL_MS);
      return () => clearTimeout(timer);
    }
    if (wasInProgress.current) {
      wasInProgress.current = false;
      onChange();
    }
  }, [inProgress, invitations, onChange]);

  const invited = new Set((invitations ?? []).map((i) => i.vendor.id));
  const available = (vendors ?? []).filter((v) => !invited.has(v.id));
  const chosen = available.filter((v) => selected[v.id]).map((v) => v.id);
  const failed = (invitations ?? [])
    .filter((i) => i.status === 'failed' && vendors?.some((v) => v.id === i.vendor.id))
    .map((i) => i.vendor.id);

  const send = async (vendorIds: number[]) => {
    if (!vendorIds.length || sending) return;
    setSending(true);
    setError('');
    setNotice('');
    try {
      const result = await rfpApi.sendInvitations(rfpId, vendorIds);
      setNotice(result.message);
      setSelected({});
      setReload((n) => n + 1);
    } catch (err) {
      setError(errorMessage(err, 'Sending could not be started.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className={card} aria-labelledby="send-heading">
      <h2 id="send-heading" className="text-lg font-semibold">
        Send to vendors
      </h2>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}{' '}
          <button onClick={() => setReload((n) => n + 1)} className="underline">
            Retry
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-gray-700">
          {notice}
        </p>
      )}

      {invitations === null && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {invitations?.length === 0 && (
        <p className="text-sm text-gray-500">This RFP has not been sent to any vendor yet.</p>
      )}
      {invitations && invitations.length > 0 && (
        <table className="w-full text-sm" aria-label="Sending status">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1 font-medium">Vendor</th>
              <th className="py-1 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {invitations.map((inv) => (
              <tr key={inv.id} className="border-t border-gray-100 align-top">
                <td className="py-1.5 pr-4">
                  {inv.vendor.name} <span className="text-gray-500">({inv.vendor.email})</span>
                  {inv.sent_to_email && inv.sent_to_email !== inv.vendor.email && (
                    <span className="block text-gray-500">sent to {inv.sent_to_email}</span>
                  )}
                </td>
                <td className={`py-1.5 ${inv.status === 'failed' ? 'text-red-600' : ''}`}>
                  {statusText(inv)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {inProgress && (
        <p className="text-xs text-gray-500">
          Emails are sent in the background. If they stay queued, check that the worker process is
          running.
        </p>
      )}

      {canSend && failed.length > 0 && (
        <button className={secondary} disabled={sending} onClick={() => send(failed)}>
          {sending ? 'Sending…' : `Retry failed (${failed.length})`}
        </button>
      )}

      {canSend && vendors !== null && (
        <div className="space-y-2 pt-2">
          {vendors.length === 0 && (
            <p className="text-sm text-gray-500">No active vendors. Add one on the Vendors page.</p>
          )}
          {vendors.length > 0 && available.length === 0 && (
            <p className="text-sm text-gray-500">Every vendor has been sent this RFP.</p>
          )}
          {available.map((v) => (
            <label key={v.id} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={!!selected[v.id]}
                onChange={() => setSelected((s) => ({ ...s, [v.id]: !s[v.id] }))}
              />
              <span>
                {v.vendor_name} ({v.vendor_email})
              </span>
            </label>
          ))}
          {available.length > 0 && (
            <button
              onClick={() => send(chosen)}
              disabled={sending || chosen.length === 0}
              className={primary}
            >
              {sending ? 'Sending…' : 'Send to selected vendors'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export default InvitationsPanel;
