import { useState } from 'react';
import { decisionApi, type TimelineEntry } from '../../api/decisions';
import { errorMessage } from '../../api/errorMessage';
import { describeEntry } from '../../utils/timelineText';

// Who did what about this RFP, when and why (P1.10), from the append-only audit log. Loaded
// when asked for: most visits to the RFP do not need it.
function AuditTimeline({ rfpId }: { rfpId: number }) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setEntries(await decisionApi.timeline(rfpId));
    } catch (err) {
      setError(errorMessage(err, 'The history could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="bg-white rounded-xl shadow p-6 space-y-3" aria-labelledby="history-heading">
      <div className="flex items-center justify-between">
        <h2 id="history-heading" className="text-lg font-semibold">
          History
        </h2>
        <button
          type="button"
          className="border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50"
          disabled={loading}
          onClick={load}
        >
          {loading ? 'Loading…' : entries ? 'Refresh history' : 'Show history'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {entries?.length === 0 && <p className="text-sm text-gray-500">Nothing recorded yet.</p>}
      {entries && entries.length > 0 && (
        <ol className="text-sm space-y-2">
          {entries.map((e) => (
            <li key={e.id} className="border-l-2 border-gray-200 pl-3">
              <p>{describeEntry(e)}</p>
              {e.reason && <p className="text-gray-700">Reason: {e.reason}</p>}
              <p className="text-xs text-gray-500">
                {e.actor?.name ?? 'System'} · {new Date(e.at).toLocaleString()}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default AuditTimeline;
