import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessage } from '../api/errorMessage';
import { rfpApi, type Rfp } from '../api/rfps';

const COMPARATOR_TEXT: Record<string, string> = {
  '>=': 'at least',
  '<=': 'at most',
  '=': 'exactly',
  includes: 'includes',
};

// A read-only, printable RFP: the same content vendors receive by email (no budget).
function RfpPrint() {
  const id = Number(useParams().id);
  const [rfp, setRfp] = useState<Rfp | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    rfpApi
      .get(id)
      .then((r) => active && setRfp(r))
      .catch((err) => active && setError(errorMessage(err, 'The RFP could not be loaded.')));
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
  if (!rfp) return <p className="p-6 text-gray-500">Loading…</p>;

  return (
    <article className="max-w-3xl mx-auto bg-white p-10 my-6 shadow print:shadow-none print:my-0 space-y-6">
      <div className="flex justify-between print:hidden text-sm">
        <Link to={`/rfps/${id}`} className="text-blue-600 hover:underline">
          Back to editor
        </Link>
        <button onClick={() => window.print()} className="text-blue-600 hover:underline">
          Print
        </button>
      </div>
      {rfp.status === 'draft' && (
        <p className="text-amber-700 text-sm">Draft — not yet approved.</p>
      )}
      <header className="border-b pb-4">
        <p className="text-sm text-gray-500">Request for Proposal · {rfp.reference}</p>
        <h1 className="text-3xl font-bold text-gray-900">{rfp.title}</h1>
        {rfp.submission_deadline && (
          <p className="text-gray-700 mt-1">Submission deadline: {rfp.submission_deadline}</p>
        )}
      </header>
      {rfp.sections
        .filter((s) => s.content)
        .map((s) => (
          <section key={s.key}>
            <h2 className="text-lg font-semibold text-gray-800">{s.title}</h2>
            <p className="text-gray-700 whitespace-pre-line">{s.content}</p>
          </section>
        ))}
      {rfp.requirements.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-gray-800 mb-2">Requirements</h2>
          <table className="w-full text-sm border">
            <thead>
              <tr className="bg-gray-50 text-left">
                <th className="p-2 border">Requirement</th>
                <th className="p-2 border">Target</th>
                <th className="p-2 border">Type</th>
              </tr>
            </thead>
            <tbody>
              {rfp.requirements.map((r, i) => (
                <tr key={r.id ?? i}>
                  <td className="p-2 border">{r.description}</td>
                  <td className="p-2 border">
                    {r.comparator && r.target_value !== null
                      ? [COMPARATOR_TEXT[r.comparator], String(r.target_value), r.unit]
                          .filter(Boolean)
                          .join(' ')
                      : ''}
                  </td>
                  <td className="p-2 border">{r.is_mandatory ? 'Mandatory' : 'Optional'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </article>
  );
}

export default RfpPrint;
