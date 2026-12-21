import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessage } from '../api/errorMessage';
import {
  isReviewed,
  NEEDS_ACTION,
  proposalApi,
  type DocumentText,
  type Evidence,
  type ExtractedField,
  type FieldValue,
  type LineItem,
  type ProposalExtraction,
  type ReviewBody,
} from '../api/proposals';
import { findQuote, formatValue } from '../utils/reviewText';

// Review of a proposal's extracted values (P1.8): each value next to the vendor's words, and
// the page they come from. A person confirms a value or corrects it; once every value that
// code could not confirm has been checked, they mark the review complete.

const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const primary =
  'bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';
const input = 'border border-gray-300 rounded px-2 py-1 text-sm';

const LABELS: Record<string, string> = {
  currency: 'Currency',
  total_price: 'Total price',
  prices_include_tax: 'Prices include tax',
  tax_rate_percent: 'Tax rate',
  delivery_days: 'Delivery',
  warranty_months: 'Warranty',
  support_terms: 'Support',
  payment_net_days: 'Payment due',
  advance_payment_percent: 'Advance payment',
  validity_days: 'Offer valid for',
};
const NUMBER_FIELDS = new Set([
  'total_price',
  'tax_rate_percent',
  'delivery_days',
  'warranty_months',
  'payment_net_days',
  'advance_payment_percent',
  'validity_days',
]);

const STATUS: Record<string, { text: string; className: string }> = {
  verified: { text: 'Verified by code', className: 'bg-green-100 text-green-800' },
  human_verified: { text: 'Confirmed', className: 'bg-blue-100 text-blue-800' },
  human_edited: { text: 'Corrected', className: 'bg-blue-100 text-blue-800' },
  quote_not_found: { text: 'Quote not found', className: 'bg-amber-100 text-amber-800' },
  inconsistent: { text: 'Numbers do not match', className: 'bg-amber-100 text-amber-800' },
  conflicting: { text: 'Conflicting', className: 'bg-amber-100 text-amber-800' },
  missing: { text: 'Not stated', className: 'bg-gray-100 text-gray-600' },
};

function labelOf(field: ExtractedField): string {
  if (field.field_key === 'line_item') return `Line ${field.item_index + 1}`;
  if (field.field_key === 'requirement')
    return `${field.requirement?.description ?? 'Requirement (deleted)'}${field.requirement?.is_mandatory ? ' (mandatory)' : ''}`;
  return LABELS[field.field_key] ?? field.field_key;
}

// --- Editing one value --------------------------------------------------------------------

type Draft = {
  text: string;
  unit: string;
  item: Record<keyof LineItem, string>;
  notStated: boolean;
};

function draftOf(field: ExtractedField): Draft {
  const v = field.value;
  const item =
    v && typeof v === 'object'
      ? {
          description: v.description,
          quantity: v.quantity === null ? '' : String(v.quantity),
          unit_price: v.unit_price === null ? '' : String(v.unit_price),
          line_total: v.line_total === null ? '' : String(v.line_total),
        }
      : { description: '', quantity: '', unit_price: '', line_total: '' };
  return {
    text: v === null || typeof v === 'object' ? '' : String(v),
    unit: field.unit ?? '',
    item,
    notStated: v === null,
  };
}

const numberOrText = (t: string): number | string => {
  const s = t.trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
};
const numberOrNull = (t: string): number | null => (t.trim() === '' ? null : Number(t));

// The value the API expects for this field. The server checks it again (reviewRules.js).
function valueOf(field: ExtractedField, d: Draft): FieldValue {
  if (d.notStated) return null;
  switch (field.field_key) {
    case 'line_item':
      return {
        description: d.item.description,
        quantity: numberOrNull(d.item.quantity),
        unit_price: numberOrNull(d.item.unit_price),
        line_total: numberOrNull(d.item.line_total),
      };
    case 'prices_include_tax':
      return d.text === 'true';
    case 'requirement':
      return d.text === 'true' || d.text === 'false' ? d.text === 'true' : numberOrText(d.text);
    default:
      return NUMBER_FIELDS.has(field.field_key) ? numberOrNull(d.text) : d.text;
  }
}

function EditForm({
  field,
  busy,
  onSave,
  onCancel,
}: {
  field: ExtractedField;
  busy: boolean;
  onSave: (value: FieldValue, unit: string | null, note: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(field));
  const [note, setNote] = useState('');
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const key = field.field_key;

  let control;
  if (key === 'line_item') {
    control = (
      <div className="grid grid-cols-4 gap-1">
        {(['description', 'quantity', 'unit_price', 'line_total'] as const).map((part) => (
          <input
            key={part}
            aria-label={part.replace('_', ' ')}
            placeholder={part.replace('_', ' ')}
            className={input}
            value={draft.item[part]}
            disabled={draft.notStated}
            onChange={(e) => set({ item: { ...draft.item, [part]: e.target.value } })}
          />
        ))}
      </div>
    );
  } else if (key === 'prices_include_tax') {
    control = (
      <select
        aria-label="New value"
        className={input}
        value={draft.text}
        disabled={draft.notStated}
        onChange={(e) => set({ text: e.target.value })}
      >
        <option value="">Choose…</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  } else {
    control = (
      <span className="flex gap-1">
        <input
          aria-label="New value"
          className={`${input} flex-1`}
          type={NUMBER_FIELDS.has(key) ? 'number' : 'text'}
          value={draft.text}
          disabled={draft.notStated}
          onChange={(e) => set({ text: e.target.value })}
        />
        {key === 'requirement' && (
          <input
            aria-label="Unit"
            placeholder="unit"
            className={`${input} w-20`}
            value={draft.unit}
            disabled={draft.notStated}
            onChange={(e) => set({ unit: e.target.value })}
          />
        )}
      </span>
    );
  }

  return (
    <form
      className="space-y-2 bg-gray-50 rounded p-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(
          valueOf(field, draft),
          key === 'requirement' ? draft.unit.trim() || null : null,
          note
        );
      }}
    >
      {control}
      <label className="flex items-center gap-1 text-sm">
        <input
          type="checkbox"
          checked={draft.notStated}
          onChange={(e) => set({ notStated: e.target.checked })}
        />
        The vendor does not state this
      </label>
      <input
        aria-label="Note"
        placeholder="Note, e.g. where you found it (optional)"
        className={`${input} w-full`}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={busy}>
          {busy ? 'Saving…' : 'Save correction'}
        </button>
        <button type="button" className={secondary} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// --- One value ------------------------------------------------------------------------------

function FieldRow({
  field,
  canReview,
  busy,
  selected,
  onOpen,
  onReview,
}: {
  field: ExtractedField;
  canReview: boolean;
  busy: boolean;
  selected: boolean;
  onOpen: (evidence: Evidence) => void;
  onReview: (body: ReviewBody) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const status = STATUS[field.verification];
  const ev = field.evidence;
  return (
    <li
      className={`border-t border-gray-100 py-2 space-y-1 ${selected ? 'bg-yellow-50' : ''}`}
      data-testid={`field-${field.id}`}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-sm font-medium">{labelOf(field)}</span>
        <span className="text-sm">{formatValue(field)}</span>
        <span className={`text-xs rounded px-1.5 py-0.5 ${status.className}`}>{status.text}</span>
      </div>
      {field.verification_note && !isReviewed(field.verification) && (
        <p className="text-xs text-amber-700">Check: {field.verification_note}</p>
      )}
      {ev && (
        <div className="text-xs text-gray-600 flex flex-wrap items-baseline gap-2">
          <q className="italic">{ev.quote}</q>
          <span>
            ({ev.source === 'email_body' ? 'email text' : (ev.filename ?? 'attachment')}
            {ev.locator ? `, ${ev.locator}` : ''})
          </span>
          {ev.document_id && (
            <button type="button" className="underline text-blue-700" onClick={() => onOpen(ev)}>
              Open page
            </button>
          )}
        </div>
      )}
      {field.ai && (
        <p className="text-xs text-gray-500">
          The AI read: {formatValue({ ...field, value: field.ai.value, unit: field.ai.unit })} (
          {STATUS[field.ai.verification].text.toLowerCase()})
        </p>
      )}
      {field.review && (
        <p className="text-xs text-gray-500">
          {field.verification === 'human_edited' ? 'Corrected' : 'Confirmed'} by{' '}
          {field.review.by?.name ?? 'a former user'} on {new Date(field.review.at).toLocaleString()}
          {field.review.note ? `: ${field.review.note}` : ''}
        </p>
      )}
      {canReview && !editing && (
        <div className="flex gap-2">
          {!isReviewed(field.verification) && (
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => onReview({ action: 'confirm', updated_at: field.updated_at })}
            >
              {field.value === null ? 'Confirm not stated' : 'Confirm'}
            </button>
          )}
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            {field.verification === 'human_edited' ? 'Edit again' : 'Correct'}
          </button>
        </div>
      )}
      {editing && (
        <EditForm
          field={field}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (value, unit, note) => {
            const ok = await onReview({
              action: 'edit',
              value,
              unit,
              note: note.trim() || undefined,
              updated_at: field.updated_at,
            });
            if (ok) setEditing(false);
          }}
        />
      )}
    </li>
  );
}

// --- The cited page -------------------------------------------------------------------------

function PageViewer({ evidence }: { evidence: Evidence | null }) {
  // The last answer, with the document it is for: a different document means "loading".
  const [loaded, setLoaded] = useState<{ id: number; text?: DocumentText; error?: string } | null>(
    null
  );
  const documentId = evidence?.document_id ?? null;

  useEffect(() => {
    if (documentId === null) return;
    let active = true;
    proposalApi
      .documentText(documentId)
      .then((text) => active && setLoaded({ id: documentId, text }))
      .catch(
        (err) =>
          active &&
          setLoaded({ id: documentId, error: errorMessage(err, 'Could not load the page text.') })
      );
    return () => {
      active = false;
    };
  }, [documentId]);

  if (!evidence) {
    return (
      <p className="text-sm text-gray-500">
        Choose “Open page” next to a value to see where it comes from.
      </p>
    );
  }
  if (loaded?.id !== documentId || !loaded) {
    return <p className="text-sm text-gray-500">Loading the page…</p>;
  }
  if (loaded.error) {
    return (
      <p role="alert" className="text-sm text-red-600">
        {loaded.error}
      </p>
    );
  }
  const text = loaded.text!;
  const page = text.pages.find((p) => p.locator === evidence.locator);
  if (!page) return <p className="text-sm text-amber-700">This page is no longer stored.</p>;
  const at = findQuote(page.content, evidence.quote);
  const name = text.document.source === 'email_body' ? 'Email text' : text.document.filename;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {name}, {page.locator}
        {page.low_text && <span className="text-amber-700"> · possibly a scanned page</span>}
      </p>
      {!at && (
        <p className="text-sm text-amber-700">The quoted words were not found on this page.</p>
      )}
      <pre className="whitespace-pre-wrap text-sm bg-gray-50 rounded p-3 max-h-[70vh] overflow-auto font-sans">
        {at ? (
          <>
            {page.content.slice(0, at[0])}
            <mark>{page.content.slice(at[0], at[1])}</mark>
            {page.content.slice(at[1])}
          </>
        ) : (
          page.content
        )}
      </pre>
    </div>
  );
}

// --- The page -------------------------------------------------------------------------------

const GROUPS: { title: string; keys: (key: string) => boolean }[] = [
  { title: 'Commercial terms', keys: (k) => k !== 'line_item' && k !== 'requirement' },
  { title: 'Line items', keys: (k) => k === 'line_item' },
  { title: 'Requirements', keys: (k) => k === 'requirement' },
];

function ProposalReview() {
  const id = Number(useParams().id);
  const [data, setData] = useState<ProposalExtraction | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [onlyToCheck, setOnlyToCheck] = useState(false);
  const [open, setOpen] = useState<{ fieldId: number; evidence: Evidence } | null>(null);

  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    proposalApi
      .extraction(id)
      .then((next) => active && (setData(next), setLoadError('')))
      .catch(
        (err) => active && setLoadError(errorMessage(err, 'Could not load the extracted values.'))
      );
    return () => {
      active = false;
    };
  }, [id, reload]);

  const act = async (run: () => Promise<string>): Promise<boolean> => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await run());
      return true;
    } catch (err) {
      setError(errorMessage(err, 'The change could not be saved.'));
      return false;
    } finally {
      setReload((n) => n + 1); // also after a 409: shows what someone else changed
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

  const { proposal, current } = data;
  const canReview = proposal.status === 'needs_review' || proposal.status === 'verified';
  const fields = current?.fields ?? [];
  const toCheck = fields.filter((f) => NEEDS_ACTION.includes(f.verification)).length;
  const shown = onlyToCheck ? fields.filter((f) => NEEDS_ACTION.includes(f.verification)) : fields;

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/rfps/${proposal.rfp_id}`} className="text-sm text-blue-700 underline">
          ← Back to the RFP
        </Link>
        <h1 className="text-xl font-semibold">Review extracted values</h1>
        {proposal.status === 'verified' && (
          <span className="text-sm rounded px-2 py-0.5 bg-blue-100 text-blue-800">
            Review complete
          </span>
        )}
      </div>

      {!current && (
        <p className="text-gray-600">Nothing has been extracted from this proposal yet.</p>
      )}
      {current && !canReview && (
        <p className="text-amber-700">
          {proposal.status === 'failed'
            ? 'The last extraction failed; ask for a new one from the RFP page before reviewing.'
            : 'New documents are being read and extracted; the review opens again when that has finished.'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && <p className="text-sm text-green-700">{notice}</p>}

      {current && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className={card}>
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm">
                {toCheck > 0 ? (
                  <span className="text-amber-700">{toCheck} value(s) need checking.</span>
                ) : (
                  <span className="text-green-700">
                    Every value code could not confirm has been checked.
                  </span>
                )}
              </p>
              <label className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={onlyToCheck}
                  onChange={(e) => setOnlyToCheck(e.target.checked)}
                />
                Only values that need checking
              </label>
              {canReview && proposal.status !== 'verified' && (
                <button
                  type="button"
                  className={primary}
                  disabled={busy || toCheck > 0}
                  title={toCheck > 0 ? 'Check every flagged value first' : undefined}
                  onClick={() =>
                    act(async () => {
                      await proposalApi.complete(id);
                      return 'Review complete.';
                    })
                  }
                >
                  Mark review complete
                </button>
              )}
            </div>
            {GROUPS.map((group) => {
              const rows = shown.filter((f) => group.keys(f.field_key));
              if (!rows.length) return null;
              return (
                <div key={group.title}>
                  <h2 className="text-sm font-semibold mt-2">{group.title}</h2>
                  <ul>
                    {rows.map((f) => (
                      <FieldRow
                        key={f.id}
                        field={f}
                        canReview={canReview}
                        busy={busy}
                        selected={open?.fieldId === f.id}
                        onOpen={(evidence) => setOpen({ fieldId: f.id, evidence })}
                        onReview={(body) =>
                          act(async () => {
                            await proposalApi.review(f.id, body);
                            return body.action === 'confirm'
                              ? 'Value confirmed.'
                              : 'Value corrected.';
                          })
                        }
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
            {onlyToCheck && !shown.length && (
              <p className="text-sm text-gray-500">No value needs checking.</p>
            )}
          </section>
          <section className={`${card} lg:sticky lg:top-4 self-start`}>
            <h2 className="text-sm font-semibold">Source page</h2>
            <PageViewer evidence={open?.evidence ?? null} />
          </section>
        </div>
      )}
    </div>
  );
}

export default ProposalReview;
