import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decisionApi, type DecisionResponse, type Outcome } from '../api/decisions';
import { errorMessage } from '../api/errorMessage';
import { evaluationApi, type EvaluationsResponse } from '../api/evaluations';
import { CRITERIA_LABELS, rfpApi, type Rfp } from '../api/rfps';
import ReasonList from '../components/evaluation/ReasonList';
import { RESULT, nameOf, pts } from '../components/evaluation/format';

// A printable evaluation report (P2.6): the latest stored evaluation of an RFP with every
// calculation written out (nothing collapsed, so all of it is on paper), and the decision if
// one was made. The browser's "Print → Save as PDF" makes the PDF: no server-side renderer.

const OUTCOME: Record<Outcome, string> = {
  award: 'Awarded',
  reject_all: 'All proposals rejected',
  rebid: 'Sent for a new round of bids (rebid)',
};

const th = 'p-2 border text-left';
const td = 'p-2 border align-top';

function EvaluationReport() {
  const id = Number(useParams().id);
  const [rfp, setRfp] = useState<Rfp | null>(null);
  const [data, setData] = useState<EvaluationsResponse | null>(null);
  const [decision, setDecision] = useState<DecisionResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([rfpApi.get(id), evaluationApi.list(id), decisionApi.get(id)])
      .then(([r, e, d]) => {
        if (!active) return;
        setRfp(r);
        setData(e);
        setDecision(d);
      })
      .catch((err) => active && setError(errorMessage(err, 'The report could not be loaded.')));
    return () => {
      active = false;
    };
  }, [id]);

  if (error)
    return (
      <p role="alert" className="p-6 text-red-600">
        {error}
      </p>
    );
  if (!rfp || !data || !decision) return <p className="p-6 text-gray-500">Loading…</p>;

  const evaluation = data.current;
  const back = (
    <Link to={`/rfps/${id}/evaluation`} className="text-blue-600 hover:underline">
      Back to the evaluation
    </Link>
  );
  if (!evaluation)
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-3">
        {back}
        <p className="text-gray-600">This RFP has not been evaluated yet: there is no report.</p>
      </div>
    );

  const ranked = evaluation.results.filter((r) => r.status === 'ranked');
  const disqualified = evaluation.results.filter((r) => r.status === 'disqualified');
  const excluded = evaluation.results.filter((r) => r.status === 'excluded');
  const shown = evaluation.results.filter((r) => r.status !== 'excluded');
  const requirements = shown[0]?.requirements ?? [];
  const rec = evaluation.recommendation;
  const recommended = rec && ranked.find((r) => r.proposal_id === rec.proposal_id);
  const d = decision.decision;
  const label = (key: string) => CRITERIA_LABELS[key] ?? key;

  return (
    <article className="max-w-4xl mx-auto bg-white p-10 my-6 shadow print:shadow-none print:my-0 print:p-0 space-y-6 text-gray-800">
      <div className="flex justify-between print:hidden text-sm">
        {back}
        <button onClick={() => window.print()} className="text-blue-600 hover:underline">
          Print / save as PDF
        </button>
      </div>

      <header className="border-b pb-4">
        <p className="text-sm text-gray-500">Evaluation report · {rfp.reference}</p>
        <h1 className="text-3xl font-bold text-gray-900">{rfp.title}</h1>
        <p className="text-sm text-gray-600 mt-1">
          Evaluated {new Date(evaluation.created_at).toLocaleString()}
          {evaluation.created_by ? ` by ${evaluation.created_by.name}` : ''} · engine{' '}
          {evaluation.engine_version}
          {evaluation.context.currency
            ? ` · prices compared in ${evaluation.context.currency}`
            : ''}{' '}
          · printed {new Date().toLocaleString()}
        </p>
      </header>

      {data.stale && !d && (
        <p
          className="border border-amber-400 bg-amber-50 text-amber-800 p-3 text-sm"
          data-testid="report-stale"
        >
          Out of date: something changed since this evaluation (a reviewed value, a weight, a
          requirement or which proposals are reviewed). Run it again before relying on it.
        </p>
      )}

      <section data-testid="report-decision">
        <h2 className="text-lg font-semibold">Decision</h2>
        {d ? (
          <div className="text-sm space-y-1">
            <p>
              <strong>{OUTCOME[d.outcome]}</strong>
              {d.selected ? `: ${nameOf(d.selected)}` : ''}, by {d.decided_by.name} on{' '}
              {new Date(d.decided_at).toLocaleString()}.
            </p>
            {d.is_override && d.recommended && (
              <p>This overrides the recommendation of {nameOf(d.recommended)}.</p>
            )}
            {d.reason && <p>Reason: {d.reason}</p>}
          </div>
        ) : (
          <p className="text-sm">No decision has been made yet: this is a recommendation only.</p>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold">Recommendation</h2>
        {rec && recommended ? (
          <p className="text-sm">
            <strong>{nameOf(recommended)}</strong> with {pts(rec.total)} points
            {rec.gap !== null && `, ${pts(rec.gap)} ahead of the next proposal`}.
            {rec.tie && ' It is a tie: a person has to decide.'}
            {!rec.tie && rec.close && ' A close result: a person should decide.'}
          </p>
        ) : (
          <p className="text-sm">
            No proposal meets every mandatory requirement: there is nothing to recommend.
          </p>
        )}
      </section>

      {ranked.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold mb-2">Ranking</h2>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-sm border-collapse border" data-testid="report-ranking">
              <thead>
                <tr className="bg-gray-50">
                  <th className={th}>Rank</th>
                  <th className={th}>Proposal</th>
                  {evaluation.criteria.map((c) => (
                    <th key={c.key} className={th}>
                      {label(c.key)} ({c.weight}%)
                    </th>
                  ))}
                  <th className={th}>Total</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((r) => (
                  <tr key={r.proposal_id}>
                    <td className={td}>{r.rank}</td>
                    <td className={td}>{nameOf(r)}</td>
                    {evaluation.criteria.map((c) => {
                      const s = r.scores.find((x) => x.criterion_key === c.key);
                      return (
                        <td key={c.key} className={td}>
                          {s ? pts(s.weighted) : '–'}
                        </td>
                      );
                    })}
                    <td className={`${td} font-semibold`}>{pts(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Points per criterion = score (0–100) × weight. Details below.
          </p>
        </section>
      )}

      {ranked.map((r) => (
        <section key={r.proposal_id} className="break-inside-avoid">
          <h3 className="font-semibold">
            #{r.rank} {nameOf(r)}: how the {pts(r.total)} points were calculated
          </h3>
          <table className="w-full text-sm border-collapse border mt-1">
            <thead>
              <tr className="bg-gray-50">
                <th className={th}>Criterion</th>
                <th className={th}>Score</th>
                <th className={th}>Points</th>
                <th className={th}>Calculation</th>
              </tr>
            </thead>
            <tbody>
              {r.scores.map((s) => (
                <tr key={s.criterion_key}>
                  <td className={td}>
                    {label(s.criterion_key)} ({s.weight}%)
                  </td>
                  <td className={td}>{pts(s.score)}</td>
                  <td className={td}>{pts(s.weighted)}</td>
                  <td className={td}>
                    {s.explanation}
                    {s.flags.map((f) => (
                      <span key={f} className="block text-amber-700">
                        ⚠ {f}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.reasons.length > 0 && (
            <div className="mt-1 text-amber-800">
              <p className="text-sm font-medium">Check by hand:</p>
              <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
            </div>
          )}
        </section>
      ))}

      {disqualified.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">Disqualified</h2>
          {disqualified.map((r) => (
            <div key={r.proposal_id} className="mt-1">
              <p className="text-sm font-medium">{nameOf(r)}</p>
              <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
            </div>
          ))}
        </section>
      )}

      {requirements.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold mb-2">Requirements</h2>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-sm border-collapse border">
              <thead>
                <tr className="bg-gray-50">
                  <th className={th}>Requirement</th>
                  {shown.map((r) => (
                    <th key={r.proposal_id} className={th}>
                      {nameOf(r)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {requirements.map((req, i) => (
                  <tr key={req.requirement_id}>
                    <td className={td}>
                      {req.description}
                      {req.is_mandatory && <span className="text-gray-500"> (mandatory)</span>}
                    </td>
                    {shown.map((r) => {
                      const j = r.requirements[i];
                      return (
                        <td key={r.proposal_id} className={td}>
                          <span className={RESULT[j.result].className}>
                            {RESULT[j.result].text}
                          </span>
                          <span className="block text-xs text-gray-600">{j.explanation}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {excluded.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">Not evaluated</h2>
          {excluded.map((r) => (
            <div key={r.proposal_id} className="mt-1">
              <p className="text-sm font-medium">{nameOf(r)}</p>
              <ReasonList reasons={r.reasons} proposalId={r.proposal_id} />
            </div>
          ))}
        </section>
      )}

      <footer className="border-t pt-3 text-xs text-gray-500">
        Scores are calculated by code (engine {evaluation.engine_version}) from values a person
        reviewed against the vendors' documents. The AI only read the documents; it did not score or
        rank. The recommendation is not a decision.
      </footer>
    </article>
  );
}

export default EvaluationReport;
