import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/errorMessage';
import { rfpApi, type RfpSummary } from '../api/rfps';

// Start a new RFP from a plain-language request, or open an existing one. The AI drafts in the
// background; the editor (RfpEditor) shows the draft when it is ready.
const STATUS_TEXT: Record<string, string> = {
  pending: 'AI drafting…',
  processing: 'AI drafting…',
  failed: 'Draft failed',
};

function CreateRequest() {
  const navigate = useNavigate();
  const [request, setRequest] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [rfps, setRfps] = useState<RfpSummary[] | null>(null);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    rfpApi
      .list()
      .then((list) => active && (setRfps(list), setListError('')))
      .catch((err) => active && setListError(errorMessage(err, 'The RFPs could not be loaded.')));
    return () => {
      active = false;
    };
  }, [reload]);

  const create = async () => {
    const text = request.trim();
    if (!text || creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const { id } = await rfpApi.create(text);
      navigate(`/rfps/${id}`);
    } catch (err) {
      setCreateError(errorMessage(err, 'The RFP could not be started.')); // the text stays
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      <section className="bg-white rounded-xl shadow p-6 space-y-3">
        <h1 className="text-2xl font-bold text-gray-900">New RFP</h1>
        <p className="text-sm text-gray-500">
          Describe what you need to buy. The AI drafts the RFP and asks about anything you did not
          say; you review and approve it before it is sent.
        </p>
        <label htmlFor="rfp-request" className="sr-only">
          Procurement request
        </label>
        <textarea
          id="rfp-request"
          value={request}
          onChange={(e) => setRequest(e.target.value)}
          rows={5}
          maxLength={5000}
          placeholder="Describe your procurement requirement, e.g. 50 laptops with 32 GB RAM, delivered to Pune within 30 days…"
          className="w-full border border-gray-300 rounded-lg p-3 text-sm"
        />
        {createError && (
          <p role="alert" className="text-sm text-red-600">
            {createError}
          </p>
        )}
        <button
          onClick={create}
          disabled={creating || !request.trim()}
          className="bg-green-600 text-white px-5 py-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {creating ? 'Starting…' : 'Generate draft'}
        </button>
      </section>

      <section className="bg-white rounded-xl shadow p-6">
        <h2 className="text-lg font-semibold text-gray-800 mb-3">RFPs</h2>
        {listError && (
          <p role="alert" className="text-sm text-red-600">
            {listError}{' '}
            <button onClick={() => setReload((n) => n + 1)} className="underline">
              Retry
            </button>
          </p>
        )}
        {!listError && rfps === null && <p className="text-sm text-gray-500">Loading…</p>}
        {rfps?.length === 0 && <p className="text-sm text-gray-500">No RFPs yet.</p>}
        {rfps && rfps.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b">
                <th className="py-2">Reference</th>
                <th>Title</th>
                <th>Status</th>
                <th>Deadline</th>
              </tr>
            </thead>
            <tbody>
              {rfps.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="py-2">
                    <Link to={`/rfps/${r.id}`} className="text-blue-600 hover:underline">
                      {r.reference}
                    </Link>
                  </td>
                  <td>{r.title}</td>
                  <td className="capitalize">{STATUS_TEXT[r.ai_draft_status] ?? r.status}</td>
                  <td>{r.submission_deadline ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export default CreateRequest;
