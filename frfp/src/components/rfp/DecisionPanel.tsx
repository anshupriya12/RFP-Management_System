import { useEffect, useState, type ReactNode } from 'react';
import {
  decisionApi,
  type DecisionBody,
  type DecisionResponse,
  type Outcome,
} from '../../api/decisions';
import { errorMessage } from '../../api/errorMessage';
import { useAuth } from '../../auth/useAuth';

// The decision about an RFP (P1.10): a buyer awards a ranked proposal, rejects all, or asks
// for a rebid. The server says what may be awarded and when a reason is needed; a decision is
// final, so it is confirmed first.
const REASON_MIN = 20;
const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const primary =
  'bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';

const nameOf = (p: { proposal_id: number; vendor: { name: string } | null } | null) =>
  p ? (p.vendor?.name ?? `Proposal ${p.proposal_id}`) : '';

function Recorded({ decision: d }: { decision: NonNullable<DecisionResponse['decision']> }) {
  return (
    <div className="text-sm space-y-1" data-testid="decision">
      <p className="font-medium">
        {d.outcome === 'award' && `Awarded to ${nameOf(d.selected)}`}
        {d.outcome === 'reject_all' && 'All proposals were rejected'}
        {d.outcome === 'rebid' && 'Closed without an award, to ask for new proposals (rebid)'}
      </p>
      {d.is_override && (
        <p className="text-amber-800">
          This overrides the recommendation{d.recommended ? `, ${nameOf(d.recommended)}` : ''}.
        </p>
      )}
      {d.reason && <p>Reason: {d.reason}</p>}
      <p className="text-gray-500">
        Decided by {d.decided_by.name} on {new Date(d.decided_at).toLocaleString()}
      </p>
    </div>
  );
}

function DecisionPanel({ rfpId, onDecided }: { rfpId: number; onDecided: () => void }) {
  const { user } = useAuth();
  const mayDecide = user?.role === 'buyer' || user?.role === 'admin';
  const [data, setData] = useState<DecisionResponse | null>(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState(''); // a proposal id, 'reject_all' or 'rebid'
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    decisionApi
      .get(rfpId)
      .then((next) => active && (setData(next), setError('')))
      .catch((err) => active && setError(errorMessage(err, 'The decision could not be loaded.')));
    return () => {
      active = false;
    };
  }, [rfpId]);

  const option = data?.options.find((o) => String(o.proposal_id) === choice);
  const closing = choice === 'reject_all' || choice === 'rebid';
  const reasonRequired = closing || Boolean(option?.reason_required);
  const ready = (closing || option) && (!reasonRequired || reason.trim().length >= REASON_MIN);

  const choose = (next: string) => {
    setChoice(next);
    setError('');
  };

  const submit = async () => {
    const body: DecisionBody = option
      ? {
          outcome: 'award',
          evaluation_id: data!.evaluation_id!,
          proposal_id: option.proposal_id,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }
      : { outcome: choice as Exclude<Outcome, 'award'>, reason: reason.trim() };
    setBusy(true);
    setError('');
    try {
      setData(await decisionApi.decide(rfpId, body));
      onDecided();
    } catch (err) {
      setError(errorMessage(err, 'The decision could not be saved.'));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const radio = (value: string, label: ReactNode) => (
    <label key={value} className="flex items-center gap-2 text-sm">
      <input
        type="radio"
        name="decision"
        value={value}
        checked={choice === value}
        disabled={confirming}
        onChange={() => choose(value)}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <section className={card} aria-labelledby="decision-heading">
      <h2 id="decision-heading" className="font-semibold">
        Decision
      </h2>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {!data && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {data?.decision && <Recorded decision={data.decision} />}
      {data && !data.decision && !data.can_decide && (
        <p className="text-sm text-gray-600">This RFP cannot be decided before it is sent.</p>
      )}
      {data?.can_decide && !mayDecide && (
        <p className="text-sm text-gray-600">No decision yet. A buyer decides about this RFP.</p>
      )}
      {data?.can_decide && mayDecide && (
        <>
          {!data.options.length && (
            <p className="text-sm text-gray-600">
              {data.evaluation_id
                ? 'No proposal can be awarded: none meets every mandatory requirement.'
                : 'To award a proposal, run an up-to-date evaluation first.'}
            </p>
          )}
          <fieldset className="space-y-1">
            <legend className="sr-only">Decision</legend>
            {data.options.map((o) =>
              radio(
                String(o.proposal_id),
                `Award ${nameOf(o)} (#${o.rank}, ${o.total.toFixed(1)} points${o.is_override ? '' : ', recommended'})`
              )
            )}
            {radio('reject_all', 'Reject all proposals')}
            {radio('rebid', 'Ask for new proposals (rebid): this RFP is closed')}
          </fieldset>
          {choice && (
            <div className="space-y-1">
              {option?.reason_required_because.map((why) => (
                <p key={why} className="text-sm text-amber-800">
                  {why}: say why you choose it.
                </p>
              ))}
              <label htmlFor="decision-reason" className="text-sm font-medium">
                Reason{' '}
                {reasonRequired ? `(required, at least ${REASON_MIN} characters)` : '(optional)'}
              </label>
              <textarea
                id="decision-reason"
                className="w-full border border-gray-300 rounded p-2 text-sm"
                rows={3}
                maxLength={2000}
                value={reason}
                disabled={confirming}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          {!confirming && (
            <button
              type="button"
              className={primary}
              disabled={!ready}
              onClick={() => setConfirming(true)}
            >
              Continue
            </button>
          )}
          {confirming && (
            <div className="rounded bg-amber-50 p-3 space-y-2">
              <p className="text-sm">
                {option
                  ? `Award this RFP to ${nameOf(option)}?`
                  : choice === 'rebid'
                    ? 'Close this RFP to ask for new proposals?'
                    : 'Reject all proposals and close this RFP?'}{' '}
                A decision is final and cannot be changed. Vendors are not told automatically.
              </p>
              <div className="flex gap-2">
                <button type="button" className={primary} disabled={busy} onClick={submit}>
                  {busy ? 'Saving…' : 'Confirm the decision'}
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  Back
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default DecisionPanel;
