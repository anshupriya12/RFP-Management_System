import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessage } from '../api/errorMessage';
import {
  evaluationApi,
  type EvaluationResult,
  type EvaluationsResponse,
  type Reason,
  type RequirementResult,
} from '../api/evaluations';
import { CRITERIA_LABELS } from '../api/rfps';
import DecisionPanel from '../components/rfp/DecisionPanel';

// The deterministic evaluation of an RFP (P1.9): a comparison table of the reviewed
// proposals, every score with the calculation behind it, and a recommendation. Code scores;
// the AI is not involved. Awarding is a person's decision, made in the panel below (P1.10).

const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const primary =
  'bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';

const RESULT: Record<RequirementResult, { text: string; className: string }> = {
  met: { text: 'Met', className: 'text-green-700' },
  not_met: { text: 'Not met', className: 'text-red-600' },
  not_stated: { text: 'Not stated', className: 'text-amber-700' },
  cannot_compare: { text: 'Check by hand', className: 'text-amber-700' },
  no_target: { text: 'No target', className: 'text-gray-500' },
};

const pts = (n: number | null) =>
  n === null
    ? '–'
    : n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nameOf = (r: Pick<EvaluationResult, 'vendor' | 'proposal_id'>) =>
  r.vendor?.name ?? `Proposal ${r.proposal_id}`;

function ReasonList({ reasons, proposalId }: { reasons: Reason[]; proposalId: number }) {
  return (
    <ul className="text-sm list-disc pl-5 space-y-1">
      {reasons.map((r, i) => (
        <li key={i}>
          {r.text}
          {r.quote && (
            <span className="text-gray-600">
              {' '}
              — <q className="italic">{r.quote}</q>
              {r.locator ? ` (${r.locator})` : ''}
            </span>
          )}{' '}
          <Link to={`/proposals/${proposalId}/review`} className="text-blue-700 underline">
            See the values
          </Link>
        </li>
      ))}
    </ul>
  );
}

function RecommendationBanner({ data }: { data: EvaluationsResponse }) {
  const evaluation = data.current!;
  const rec = evaluation.recommendation;
  if (!rec) {
    return (
      <p className="rounded bg-red-50 text-red-700 p-3 text-sm">
        No proposal meets every mandatory requirement: there is nothing to recommend.
      </p>
    );
  }
  const ranked = evaluation.results.filter((r) => r.status === 'ranked');
  const first = ranked.find((r) => r.proposal_id === rec.proposal_id)!;
  const second = ranked.find((r) => r.proposal_id !== rec.proposal_id);
  return (
    <div className="rounded bg-green-50 p-3 text-sm space-y-1" data-testid="recommendation">
      <p>
        <strong>Recommended: {nameOf(first)}</strong> with {pts(rec.total)} points
        {second && rec.gap !== null && (
          <>
            , {pts(rec.gap)} ahead of {nameOf(second)}
          </>
        )}
        .
      </p>
      {rec.tie && (
        <p className="text-amber-800">It is a tie: a person has to decide between them.</p>
      )}
      {!rec.tie && rec.close && (
        <p className="text-amber-800">
          A close result: a person should look at the details and decide.
        </p>
      )}
      <p className="text-gray-600">
        This is a recommendation by code; awarding is a decision made by a person.
      </p>
    </div>
  );
}

function ScoreTable({ data }: { data: EvaluationsResponse }) {
  const evaluation = data.current!;
  const ranked = evaluation.results.filter((r) => r.status === 'ranked');
  if (!ranked.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="text-sm w-full border-collapse">
        <thead>
          <tr className="text-left border-b">
            <th className="py-2 pr-3">Criterion (weight)</th>
            {ranked.map((r) => (
              <th key={r.proposal_id} className="py-2 pr-3">
                #{r.rank} {nameOf(r)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {evaluation.criteria.map((c) => (
            <tr key={c.key} className="border-b align-top">
              <td className="py-2 pr-3">
                {CRITERIA_LABELS[c.key] ?? c.key} ({c.weight}%)
              </td>
              {ranked.map((r) => {
                const s = r.scores.find((x) => x.criterion_key === c.key);
                if (!s) return <td key={r.proposal_id}>–</td>;
                return (
                  <td
                    key={r.proposal_id}
                    className="py-2 pr-3"
                    data-testid={`score-${r.proposal_id}-${c.key}`}
                  >
                    <details>
                      <summary className="cursor-pointer">
                        {pts(s.score)} → {pts(s.weighted)} pts
                        {s.flags.length > 0 && (
                          <span className="text-amber-700" title={s.flags.join('\n')}>
                            {' '}
                            ⚠
                          </span>
                        )}
                      </summary>
                      <p className="text-gray-700 mt-1">{s.explanation}</p>
                      {s.flags.map((f) => (
                        <p key={f} className="text-amber-700">
                          ⚠ {f}
                        </p>
                      ))}
                    </details>
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="py-2 pr-3">Total</td>
            {ranked.map((r) => (
              <td key={r.proposal_id} className="py-2 pr-3" data-testid={`total-${r.proposal_id}`}>
                {pts(r.total)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function RequirementTable({ results }: { results: EvaluationResult[] }) {
  const shown = results.filter((r) => r.status !== 'excluded');
  const requirements = shown[0]?.requirements ?? [];
  if (!requirements.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="text-sm w-full border-collapse">
        <thead>
          <tr className="text-left border-b">
            <th className="py-2 pr-3">Requirement</th>
            {shown.map((r) => (
              <th key={r.proposal_id} className="py-2 pr-3">
                {nameOf(r)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {requirements.map((req, i) => (
            <tr key={req.requirement_id} className="border-b align-top">
              <td className="py-2 pr-3">
                {req.description}
                {req.is_mandatory && <span className="text-gray-500"> (mandatory)</span>}
              </td>
              {shown.map((r) => {
                const j = r.requirements[i];
                const look = RESULT[j.result];
                return (
                  <td key={r.proposal_id} className="py-2 pr-3" title={j.explanation}>
                    <span className={look.className}>{look.text}</span>
                    <span className="block text-xs text-gray-500">{j.explanation}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Evaluation() {
  const id = Number(useParams().id);
  const [data, setData] = useState<EvaluationsResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    evaluationApi
      .list(id)
      .then((next) => active && (setData(next), setLoadError('')))
      .catch(
        (err) => active && setLoadError(errorMessage(err, 'The evaluation could not be loaded.'))
      );
    return () => {
      active = false;
    };
  }, [id, reload]);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      setData(await evaluationApi.run(id));
    } catch (err) {
      setError(errorMessage(err, 'The evaluation could not be run.'));
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="p-6">
        <p role="alert" className="text-red-600">
          {loadError}
        </p>
      </div>
    );
  }
  if (!data) return <p className="p-6 text-gray-500">Loading…</p>;

  const evaluation = data.current;
  const decided = ['awarded', 'cancelled'].includes(data.rfp.status);
  const disqualified = evaluation?.results.filter((r) => r.status === 'disqualified') ?? [];
  const excluded = evaluation?.results.filter((r) => r.status === 'excluded') ?? [];
  const unchecked =
    evaluation?.results.filter((r) => r.status === 'ranked' && r.reasons.length) ?? [];

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/rfps/${id}`} className="text-sm text-blue-700 underline">
          ← Back to the RFP
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Evaluation</h1>
      </div>

      <section className={card}>
        {decided ? (
          <p className="text-sm text-gray-600">
            A decision about this RFP has been made: it is no longer evaluated.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={primary}
              onClick={run}
              disabled={busy || data.reviewed_proposals === 0}
            >
              {busy ? 'Evaluating…' : evaluation ? 'Run the evaluation again' : 'Run evaluation'}
            </button>
            <p className="text-sm text-gray-600">
              {data.reviewed_proposals === 0
                ? 'No proposal has a completed review yet: review the extracted values first.'
                : `${data.reviewed_proposals} reviewed proposal(s) will be scored. Proposals not yet reviewed are listed, not scored.`}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {evaluation && (
          <p className="text-xs text-gray-500">
            Evaluated {new Date(evaluation.created_at).toLocaleString()}
            {evaluation.created_by ? ` by ${evaluation.created_by.name}` : ''} · engine{' '}
            {evaluation.engine_version}
            {evaluation.context.currency
              ? ` · prices compared in ${evaluation.context.currency}`
              : ''}
          </p>
        )}
        {data.stale && !decided && (
          <p className="rounded bg-amber-50 text-amber-800 p-3 text-sm" data-testid="stale">
            Something changed since this evaluation (a reviewed value, a weight, a requirement or
            which proposals are reviewed). Run it again to bring it up to date.
          </p>
        )}
      </section>

      {/* Its options depend on the evaluation: a new or outdated one loads them again. */}
      <DecisionPanel
        key={`${evaluation?.id}-${data.stale}`}
        rfpId={id}
        onDecided={() => setReload((n) => n + 1)}
      />

      {!evaluation && <p className="text-gray-600">This RFP has not been evaluated yet.</p>}

      {evaluation && (
        <>
          <RecommendationBanner data={data} />
          <section className={card}>
            <h2 className="font-semibold">Scores</h2>
            <p className="text-xs text-gray-500">Open a score to see how it was calculated.</p>
            <ScoreTable data={data} />
            {unchecked.map((r) => (
              <div key={r.proposal_id} className="text-amber-800">
                <p className="text-sm font-medium">{nameOf(r)}: check by hand</p>
                <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
              </div>
            ))}
          </section>
          {disqualified.length > 0 && (
            <section className={card}>
              <h2 className="font-semibold">Disqualified</h2>
              {disqualified.map((r) => (
                <div key={r.proposal_id} data-testid={`disqualified-${r.proposal_id}`}>
                  <p className="text-sm font-medium">{nameOf(r)}</p>
                  <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
                </div>
              ))}
            </section>
          )}
          <section className={card}>
            <h2 className="font-semibold">Requirements</h2>
            <RequirementTable results={evaluation.results} />
          </section>
          {excluded.length > 0 && (
            <section className={card}>
              <h2 className="font-semibold">Not evaluated</h2>
              {excluded.map((r) => (
                <div key={r.proposal_id}>
                  <p className="text-sm font-medium">{nameOf(r)}</p>
                  <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
                </div>
              ))}
            </section>
          )}
          {data.runs.length > 1 && (
            <section className={card}>
              <h2 className="font-semibold">Earlier evaluations</h2>
              <ul className="text-sm text-gray-600">
                {data.runs.slice(1).map((run) => (
                  <li key={run.id}>
                    {new Date(run.created_at).toLocaleString()}
                    {run.created_by ? ` by ${run.created_by.name}` : ''}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default Evaluation;
