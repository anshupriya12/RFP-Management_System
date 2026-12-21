import { useEffect, useState } from 'react';
import { errorMessage } from '../../api/errorMessage';
import { documentDownloadUrl, rfpApi, type Proposal, type ProposalDocument } from '../../api/rfps';

const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';

// Why an attachment was not kept (reasons from Brfp/src/services/ingest/attachmentRules.js).
const REJECT_REASONS: Record<string, string> = {
  type_not_allowed: 'this file type is not accepted (PDF, Word, Excel, CSV, PNG or JPEG only)',
  type_mismatch: 'the file is not what its name says',
  macros_not_allowed: 'Office files with macros are not accepted',
  too_large: 'the file is too large',
  empty: 'the file is empty',
  too_many_files: 'the email had too many attachments',
};

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DocumentRow({ doc }: { doc: ProposalDocument }) {
  if (doc.source === 'email_body') {
    return (
      <li className="text-gray-500">Email text ({new Date(doc.received_at).toLocaleString()})</li>
    );
  }
  const name = doc.filename || `Attachment ${doc.id}`;
  if (doc.status === 'rejected') {
    return (
      <li className="text-red-600">
        {name}: not kept, {REJECT_REASONS[doc.reject_reason ?? ''] ?? 'it was rejected'}.
      </li>
    );
  }
  return (
    <li>
      {doc.downloadable ? (
        <a href={documentDownloadUrl(doc.id)} className="text-blue-700 underline">
          {name}
        </a>
      ) : (
        name
      )}{' '}
      <span className="text-gray-500">({size(doc.size_bytes)})</span>
    </li>
  );
}

// Proposals received by email (P1.5): one per vendor, with every document they sent.
// Read-only; reviewing proposals comes later.
function ProposalsPanel({ rfpId }: { rfpId: number }) {
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    rfpApi
      .proposals(rfpId)
      .then((next) => active && (setProposals(next), setError('')))
      .catch((err) => active && setError(errorMessage(err, 'The proposals could not be loaded.')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [rfpId, reload]);

  return (
    <section className={card} aria-labelledby="proposals-heading">
      <div className="flex items-center justify-between">
        <h2 id="proposals-heading" className="text-lg font-semibold">
          Proposals received
        </h2>
        <button
          className={secondary}
          disabled={loading}
          onClick={() => {
            setLoading(true);
            setReload((n) => n + 1);
          }}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {proposals === null && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {proposals?.length === 0 && (
        <p className="text-sm text-gray-500">
          No proposals yet. Vendor replies appear here once the mail process has read them.
        </p>
      )}
      {proposals?.map((p) => (
        <div key={p.id} className="border-t border-gray-100 pt-2">
          <h3 className="text-sm font-medium">
            {p.vendor ? `${p.vendor.name} (${p.vendor.email})` : 'Unknown vendor'}
            {p.last_received_at && (
              <span className="font-normal text-gray-500">
                {' '}
                · last email {new Date(p.last_received_at).toLocaleString()}
              </span>
            )}
          </h3>
          <ul className="text-sm space-y-0.5 mt-1">
            {p.documents.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

export default ProposalsPanel;
