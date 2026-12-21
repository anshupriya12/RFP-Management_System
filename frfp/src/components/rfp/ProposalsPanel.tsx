import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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

// Why a document's text could not be read (codes from Brfp/src/services/documents/pages.js).
const TEXT_ERRORS: Record<string, string> = {
  encrypted: 'the file is password-protected',
  unreadable: 'the file is damaged or not readable',
  too_many_pages: 'it has more than 500 pages',
  too_large_unpacked: 'it is too large once unpacked',
  timeout: 'reading it took too long',
  parser_crashed: 'reading it failed',
  checksum_mismatch: 'the stored file has changed',
  file_missing: 'the stored file is missing',
  processing_failed: 'reading it failed repeatedly',
};

// How often the list is checked again while a document is still being read.
const TEXT_POLL_MS = 5000;

const pages = (n: number | null) => (n === 1 ? '1 page' : `${n ?? 0} pages`);

function TextStatus({ doc }: { doc: ProposalDocument }) {
  switch (doc.text_status) {
    case 'pending':
      return <span className="text-gray-500"> · Reading text…</span>;
    case 'ok':
      return <span className="text-green-700"> · Text read ({pages(doc.page_count)})</span>;
    case 'low_text':
      return (
        <span className="text-amber-700">
          {' '}
          · Looks scanned: some pages have no text and need OCR ({pages(doc.page_count)})
        </span>
      );
    case 'failed':
      return (
        <span className="text-red-600">
          {' '}
          · Text could not be read: {TEXT_ERRORS[doc.text_error ?? ''] ?? 'reading it failed'}
        </span>
      );
    default:
      return null;
  }
}

// Where the proposal is in the pipeline (P1.7), and what its extraction found.
function ExtractionLine({ proposal }: { proposal: Proposal }) {
  const s = proposal.extraction;
  if (proposal.status === 'processing') {
    return <p className="text-sm text-gray-500">Extracting prices and terms…</p>;
  }
  if (proposal.status === 'failed') {
    return (
      <p className="text-sm text-red-600">
        The prices and terms could not be extracted
        {s ? '; the last successful extraction is shown' : ''}.
      </p>
    );
  }
  if (!s) return null;
  const toCheck = s.quote_not_found + s.inconsistent + s.conflicting;
  const reviewable = proposal.status === 'needs_review' || proposal.status === 'verified';
  return (
    <p className="text-sm">
      Extracted {s.total} values:{' '}
      <span className="text-green-700">
        {s.verified + s.human_verified + s.human_edited} verified
      </span>
      {toCheck > 0 && <span className="text-amber-700">, {toCheck} to check</span>}
      {s.missing > 0 && <span className="text-gray-500">, {s.missing} not stated</span>}.
      {proposal.status === 'verified' && <span className="text-blue-700"> Review complete.</span>}
      {reviewable && (
        <>
          {' '}
          <Link to={`/proposals/${proposal.id}/review`} className="text-blue-700 underline">
            {proposal.status === 'verified' ? 'See the review' : 'Review values'}
          </Link>
        </>
      )}
    </p>
  );
}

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
      <TextStatus doc={doc} />
    </li>
  );
}

// Proposals received by email (P1.5): one per vendor, with every document they sent, and
// whether each file's text was read (P1.6). Read-only; reviewing proposals comes later.
function ProposalsPanel({ rfpId }: { rfpId: number }) {
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    let poll: ReturnType<typeof setTimeout> | undefined;
    rfpApi
      .proposals(rfpId)
      .then((next) => {
        if (!active) return;
        setProposals(next);
        setError('');
        // While a document is being read or a proposal extracted, check again shortly.
        const busy = (p: Proposal) =>
          p.status === 'processing' || p.documents.some((d) => d.text_status === 'pending');
        if (next.some(busy)) {
          poll = setTimeout(() => setReload((n) => n + 1), TEXT_POLL_MS);
        }
      })
      .catch((err) => active && setError(errorMessage(err, 'The proposals could not be loaded.')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
      clearTimeout(poll);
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
          <ExtractionLine proposal={p} />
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
