import { useState } from 'react';
import { errorMessage } from '../../api/errorMessage';
import { evaluationApi, type WhatIfResponse } from '../../api/evaluations';
import { CRITERIA_LABELS } from '../../api/rfps';
import { nameOf, pts } from './format';

// "What if the weights were different?" (P2.6). The server ranks the same reviewed values with
// the weights typed here and with the RFP's own, using the same engine. Nothing is saved: the
// recommendation and the decision stay as they are.

const button = 'px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';

function change(now: number | null, next: number | null) {
  if (now === null || next === null) return { text: '', className: '' };
  if (next < now) return { text: `↑ ${now - next}`, className: 'text-green-700' };
  if (next > now) return { text: `↓ ${next - now}`, className: 'text-red-600' };
  return { text: '=', className: 'text-gray-500' };
}

function Verdict({ data }: { data: WhatIfResponse }) {
  const now = data.recommendation;
  const next = data.what_if_recommendation;
  const name = (id: number) => {
    const r = data.results.find((x) => x.proposal_id === id);
    return r ? nameOf(r) : `Proposal ${id}`;
  };
  if (!next) return <p className="text-sm">No proposal can be recommended with any weights.</p>;
  return (
    <div className="rounded bg-blue-50 p-3 text-sm space-y-1" data-testid="what-if-verdict">
      {now && now.proposal_id !== next.proposal_id ? (
        <p>
          <strong>
            With these weights, {name(next.proposal_id)} would be recommended instead of{' '}
            {name(now.proposal_id)}.
          </strong>
        </p>
      ) : (
        <p>
          <strong>The recommendation stays the same: {name(next.proposal_id)}.</strong>
        </p>
      )}
      {(next.tie || next.close) && (
        <p className="text-amber-800">
          {next.tie ? 'It would be a tie.' : `A close result: ${pts(next.gap)} points apart.`}
        </p>
      )}
      <p className="text-gray-600">Not saved: the recommendation and the decision do not change.</p>
    </div>
  );
}

function WhatIfPanel({
  rfpId,
  criteria,
}: {
  rfpId: number;
  criteria: { key: string; weight: number }[];
}) {
  const initial = () => Object.fromEntries(criteria.map((c) => [c.key, String(c.weight)]));
  const [weights, setWeights] = useState<Record<string, string>>(initial);
  const [result, setResult] = useState<WhatIfResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const numbers = Object.fromEntries(
    Object.entries(weights).map(([k, v]) => [k, v.trim() === '' ? NaN : Number(v)])
  );
  const valid = Object.values(numbers).every((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  const total = Object.values(numbers).reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
  const adds = Math.abs(total - 100) < 0.001;

  const edit = (key: string, value: string) => {
    setWeights((w) => ({ ...w, [key]: value }));
    setResult(null); // a result always belongs to the weights shown
    setError('');
  };

  const compare = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await evaluationApi.whatIf(rfpId, numbers));
    } catch (err) {
      setError(errorMessage(err, 'The comparison could not be calculated.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-xl shadow p-6 space-y-3 print:hidden">
      <h2 className="font-semibold">What if the weights were different?</h2>
      <p className="text-sm text-gray-600">
        Try other weights to see whether the ranking would change. The same reviewed values and
        formulas are used; only the weights differ. Nothing is saved.
      </p>
      <div className="flex flex-wrap gap-4 items-end">
        {criteria.map((c) => (
          <label key={c.key} className="text-sm">
            <span className="block text-gray-700">
              {CRITERIA_LABELS[c.key] ?? c.key}
              <span className="text-gray-400"> (now {c.weight}%)</span>
            </span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={weights[c.key]}
              onChange={(e) => edit(c.key, e.target.value)}
              className="border rounded px-2 py-1 w-24"
              aria-label={`${CRITERIA_LABELS[c.key] ?? c.key} weight`}
            />
            %
          </label>
        ))}
        <p
          className={`text-sm ${adds && valid ? 'text-gray-600' : 'text-red-600'}`}
          data-testid="what-if-total"
        >
          Total: {pts(total)}%{!adds && ' (must be 100)'}
          {!valid && ' · each weight from 0 to 100'}
        </p>
      </div>
      <div className="flex gap-3">
        <button
          type="button"
          className={`${button} bg-blue-600 text-white`}
          onClick={compare}
          disabled={busy || !valid || !adds}
        >
          {busy ? 'Calculating…' : 'Compare'}
        </button>
        <button
          type="button"
          className={`${button} border`}
          onClick={() => {
            setWeights(initial());
            setResult(null);
            setError('');
          }}
          disabled={busy}
        >
          Reset
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {result && (
        <>
          <Verdict data={result} />
          <div className="overflow-x-auto">
            <table className="text-sm w-full border-collapse">
              <thead>
                <tr className="text-left border-b">
                  <th className="py-2 pr-3">Proposal</th>
                  <th className="py-2 pr-3">With the RFP's weights</th>
                  <th className="py-2 pr-3">With these weights</th>
                  <th className="py-2 pr-3">Change</th>
                </tr>
              </thead>
              <tbody>
                {result.results.map((r) => {
                  const moved = change(r.now.rank, r.what_if.rank);
                  return (
                    <tr
                      key={r.proposal_id}
                      className="border-b"
                      data-testid={`what-if-${r.proposal_id}`}
                    >
                      <td className="py-2 pr-3">{nameOf(r)}</td>
                      {r.what_if.status === 'disqualified' ? (
                        <td className="py-2 pr-3 text-gray-500" colSpan={3}>
                          Disqualified: weights do not change that
                        </td>
                      ) : (
                        <>
                          <td className="py-2 pr-3">
                            #{r.now.rank} · {pts(r.now.total)} pts
                          </td>
                          <td className="py-2 pr-3">
                            #{r.what_if.rank} · {pts(r.what_if.total)} pts
                          </td>
                          <td className={`py-2 pr-3 ${moved.className}`}>{moved.text}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {result.excluded.length > 0 && (
            <p className="text-xs text-gray-500">
              Not evaluated: {result.excluded.map(nameOf).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default WhatIfPanel;
