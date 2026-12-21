import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import axiosInstance from '../api/axiosInstance';
import { errorMessage } from '../api/errorMessage';
import {
  CATEGORIES,
  COMPARATORS,
  CRITERIA_LABELS,
  isDrafting,
  isOpen,
  rfpApi,
  type Criterion,
  type Requirement,
  type Rfp,
  type Section,
} from '../api/rfps';
import AiLoader from '../components/ui/Loader';
import { useAuth } from '../auth/useAuth';

// Polling interval while the AI drafts in the background.
export const POLL_MS = 2000;

type VendorOption = { id: number; vendor_name: string; vendor_email: string };

const input = 'border border-gray-300 rounded px-2 py-1 text-sm';
const card = 'bg-white rounded-xl shadow p-6 space-y-3';
const primary =
  'bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';

const emptyRequirement = (): Requirement => ({
  category: 'technical',
  description: '',
  is_mandatory: false,
  metric_key: null,
  comparator: null,
  target_value: null,
  unit: null,
});

// "32" → 32, "" → null, "Windows 11" stays text.
const parseTarget = (text: string): number | string | null => {
  const t = text.trim();
  if (!t) return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
};

function RfpEditor() {
  const id = Number(useParams().id);
  const { user } = useAuth();
  const canEdit = user?.role === 'buyer' || user?.role === 'admin';

  const [rfp, setRfp] = useState<Rfp | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  // One action at a time; its name says which button shows progress.
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Local copies being edited; reset whenever a new version arrives from the server.
  const [details, setDetails] = useState({ title: '', currency: '', budget: '', deadline: '' });
  const [sections, setSections] = useState<Section[]>([]);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [criteria, setCriteria] = useState<Criterion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const accept = useCallback((next: Rfp) => {
    setRfp(next);
    setDetails({
      title: next.title ?? '',
      currency: next.currency ?? '',
      budget: next.budget_amount === null ? '' : String(next.budget_amount),
      deadline: next.submission_deadline ?? '',
    });
    setSections(next.sections);
    setRequirements(next.requirements);
    setCriteria(next.criteria);
    setAnswers({});
  }, []);

  useEffect(() => {
    let active = true;
    rfpApi
      .get(id)
      .then((next) => active && (accept(next), setLoadError('')))
      .catch((err) => active && setLoadError(errorMessage(err, 'The RFP could not be loaded.')));
    return () => {
      active = false;
    };
  }, [id, reload, accept]);

  // While the AI drafts, check again every few seconds.
  const drafting = rfp ? isDrafting(rfp) : false;
  useEffect(() => {
    if (!drafting) return;
    const timer = setTimeout(() => setReload((n) => n + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [drafting, rfp]);

  const run = async (
    name: string,
    action: () => Promise<Rfp | void>,
    done: string,
    fallback: string
  ) => {
    setBusy(name);
    setError('');
    setNotice('');
    try {
      const next = await action();
      if (next) accept(next);
      setNotice(done);
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setBusy('');
    }
  };

  if (loadError) {
    return (
      <div className="max-w-5xl mx-auto p-6">
        <p role="alert" className="text-red-600">
          {loadError}{' '}
          <button onClick={() => setReload((n) => n + 1)} className="underline">
            Retry
          </button>
        </p>
      </div>
    );
  }
  if (!rfp) return <AiLoader text="Loading RFP..." />;

  const locked = !canEdit || !['draft', 'approved'].includes(rfp.status) || drafting || busy !== '';
  const openQuestions = rfp.open_questions.filter(isOpen);
  const weightTotal = criteria.reduce(
    (sum, c) => sum + (Number.isFinite(c.weight) ? c.weight : 0),
    0
  );

  const saveDetails = () =>
    run(
      'details',
      () =>
        rfpApi.update(id, {
          title: details.title,
          currency: details.currency.trim() || null,
          budget_amount: details.budget.trim() ? Number(details.budget) : null,
          submission_deadline: details.deadline || null,
        }),
      'Details saved.',
      'The details could not be saved.'
    );

  const setRequirement = (i: number, change: Partial<Requirement>) =>
    setRequirements((list) => list.map((r, j) => (j === i ? { ...r, ...change } : r)));

  const answerList = Object.entries(answers)
    .filter(([, text]) => text.trim())
    .map(([qid, answer]) => ({ id: qid, answer: answer.trim() }));

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-gray-500">{rfp.reference}</p>
          <h1 className="text-2xl font-bold text-gray-900">{rfp.title}</h1>
          <p className="text-sm text-gray-600 capitalize">Status: {rfp.status}</p>
        </div>
        <div className="flex gap-3 text-sm">
          <Link to="/create-request" className="text-blue-600 hover:underline">
            All RFPs
          </Link>
          <Link to={`/rfps/${id}/print`} className="text-blue-600 hover:underline">
            Printable view
          </Link>
        </div>
      </div>

      {error && (
        <p role="alert" className="bg-red-50 text-red-700 rounded p-3 text-sm">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="bg-green-50 text-green-800 rounded p-3 text-sm">
          {notice}
        </p>
      )}

      {drafting && <AiLoader text="The AI is drafting this RFP. This page updates by itself." />}

      {rfp.ai_draft_status === 'failed' && (
        <div className={card}>
          <p role="alert" className="text-red-700 text-sm">
            The AI could not draft this RFP. You can try again, or fill it in yourself.
          </p>
          {canEdit && (
            <button
              className={primary}
              disabled={busy !== ''}
              onClick={() =>
                run(
                  'redraft',
                  () => rfpApi.redraft(id),
                  'Drafting again.',
                  'Drafting could not be started.'
                )
              }
            >
              {busy === 'redraft' ? 'Starting…' : 'Try again'}
            </button>
          )}
        </div>
      )}

      {!drafting && (
        <>
          {rfp.open_questions.length > 0 && (
            <section className={card} aria-labelledby="questions-heading">
              <h2 id="questions-heading" className="text-lg font-semibold">
                Questions ({openQuestions.length} open)
              </h2>
              <p className="text-sm text-gray-500">
                The AI does not guess missing facts. Answer, or dismiss a question that does not
                apply.
              </p>
              {rfp.open_questions.map((q) => (
                <div key={q.id} className="border-b last:border-0 pb-3 space-y-1">
                  <label
                    htmlFor={`answer-${q.id}`}
                    className="text-sm font-medium text-gray-800 block"
                  >
                    {q.question}
                  </label>
                  {isOpen(q) ? (
                    <div className="flex gap-2">
                      <input
                        id={`answer-${q.id}`}
                        className={`${input} flex-1`}
                        value={answers[q.id] ?? ''}
                        disabled={locked}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                      />
                      <button
                        className={secondary}
                        disabled={locked}
                        onClick={() =>
                          run(
                            'dismiss',
                            () => rfpApi.answer(id, [{ id: q.id, dismissed: true }], false),
                            'Question dismissed.',
                            'The question could not be dismissed.'
                          )
                        }
                      >
                        Dismiss
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">
                      {q.dismissed ? 'Dismissed' : `Answer: ${q.answer}`}
                    </p>
                  )}
                </div>
              ))}
              {openQuestions.length > 0 && (
                <div className="flex gap-3">
                  <button
                    className={primary}
                    disabled={locked || answerList.length === 0}
                    onClick={() =>
                      run(
                        'answers',
                        () => rfpApi.answer(id, answerList, true),
                        'Answers saved. The AI is updating the draft.',
                        'The answers could not be saved.'
                      )
                    }
                  >
                    {busy === 'answers' ? 'Saving…' : 'Apply answers'}
                  </button>
                  <button
                    className={secondary}
                    disabled={locked || answerList.length === 0}
                    onClick={() =>
                      run(
                        'answers-only',
                        () => rfpApi.answer(id, answerList, false),
                        'Answers saved.',
                        'The answers could not be saved.'
                      )
                    }
                  >
                    Save without redrafting
                  </button>
                </div>
              )}
            </section>
          )}

          <section className={card} aria-labelledby="details-heading">
            <h2 id="details-heading" className="text-lg font-semibold">
              Details
            </h2>
            <div className="grid md:grid-cols-2 gap-3 text-sm">
              <label className="flex flex-col gap-1">
                Title
                <input
                  className={input}
                  value={details.title}
                  disabled={locked}
                  onChange={(e) => setDetails({ ...details, title: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                Submission deadline
                <input
                  type="date"
                  className={input}
                  value={details.deadline}
                  disabled={locked}
                  onChange={(e) => setDetails({ ...details, deadline: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                Budget (internal, not sent to vendors)
                <input
                  inputMode="decimal"
                  className={input}
                  value={details.budget}
                  disabled={locked}
                  onChange={(e) => setDetails({ ...details, budget: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                Currency
                <input
                  maxLength={3}
                  className={input}
                  value={details.currency}
                  disabled={locked}
                  placeholder="INR"
                  onChange={(e) =>
                    setDetails({ ...details, currency: e.target.value.toUpperCase() })
                  }
                />
              </label>
            </div>
            {canEdit && (
              <button className={primary} disabled={locked} onClick={saveDetails}>
                {busy === 'details' ? 'Saving…' : 'Save details'}
              </button>
            )}
          </section>

          <section className={card} aria-labelledby="sections-heading">
            <h2 id="sections-heading" className="text-lg font-semibold">
              Sections
            </h2>
            {sections.map((s, i) => (
              <label key={s.key} className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-gray-800">
                  {s.title}{' '}
                  {s.source === 'user' && (
                    <span className="text-xs text-gray-400">(edited by you)</span>
                  )}
                </span>
                <textarea
                  className={`${input} min-h-20`}
                  value={s.content ?? ''}
                  disabled={locked}
                  placeholder="Not provided"
                  onChange={(e) =>
                    setSections((list) =>
                      list.map((x, j) => (j === i ? { ...x, content: e.target.value } : x))
                    )
                  }
                />
              </label>
            ))}
            {canEdit && (
              <button
                className={primary}
                disabled={locked}
                onClick={() =>
                  run(
                    'sections',
                    () =>
                      rfpApi.update(id, {
                        sections: sections.map(({ key, title, content }) => ({
                          key,
                          title,
                          content,
                          source: 'user',
                        })),
                      }),
                    'Sections saved.',
                    'The sections could not be saved.'
                  )
                }
              >
                {busy === 'sections' ? 'Saving…' : 'Save sections'}
              </button>
            )}
          </section>

          <section className={card} aria-labelledby="requirements-heading">
            <h2 id="requirements-heading" className="text-lg font-semibold">
              Requirements
            </h2>
            <p className="text-sm text-gray-500">
              Mandatory requirements disqualify a proposal that does not meet them. A target value
              makes a requirement checkable.
            </p>
            {requirements.length === 0 && (
              <p className="text-sm text-gray-500">No requirements yet.</p>
            )}
            {requirements.map((r, i) => (
              <div
                key={r.id ?? `new-${i}`}
                className="grid grid-cols-12 gap-2 items-center text-sm"
                aria-label={`Requirement ${i + 1}`}
              >
                <input
                  aria-label="Description"
                  className={`${input} col-span-4`}
                  value={r.description}
                  disabled={locked}
                  onChange={(e) => setRequirement(i, { description: e.target.value })}
                />
                <select
                  aria-label="Category"
                  className={`${input} col-span-2`}
                  value={r.category}
                  disabled={locked}
                  onChange={(e) =>
                    setRequirement(i, { category: e.target.value as Requirement['category'] })
                  }
                >
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="Comparator"
                  className={`${input} col-span-1`}
                  value={r.comparator ?? ''}
                  disabled={locked}
                  onChange={(e) =>
                    setRequirement(i, {
                      comparator: (e.target.value || null) as Requirement['comparator'],
                    })
                  }
                >
                  <option value="">—</option>
                  {COMPARATORS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <input
                  aria-label="Target value"
                  className={`${input} col-span-2 ${r.comparator && r.target_value === null ? 'border-amber-500' : ''}`}
                  value={r.target_value === null ? '' : String(r.target_value)}
                  disabled={locked}
                  onChange={(e) => setRequirement(i, { target_value: parseTarget(e.target.value) })}
                />
                <input
                  aria-label="Unit"
                  className={`${input} col-span-1`}
                  value={r.unit ?? ''}
                  disabled={locked}
                  onChange={(e) => setRequirement(i, { unit: e.target.value || null })}
                />
                <label className="col-span-1 flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={r.is_mandatory}
                    disabled={locked}
                    onChange={(e) => setRequirement(i, { is_mandatory: e.target.checked })}
                  />
                  Must
                </label>
                <button
                  aria-label={`Remove requirement ${i + 1}`}
                  className="col-span-1 text-red-600 disabled:opacity-50"
                  disabled={locked}
                  onClick={() => setRequirements((list) => list.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </div>
            ))}
            {canEdit && (
              <div className="flex gap-3">
                <button
                  className={secondary}
                  disabled={locked}
                  onClick={() => setRequirements((list) => [...list, emptyRequirement()])}
                >
                  Add requirement
                </button>
                <button
                  className={primary}
                  disabled={locked}
                  onClick={() =>
                    run(
                      'requirements',
                      () =>
                        rfpApi.requirements(
                          id,
                          requirements.map((r) => ({ ...r, metric_key: r.metric_key || null }))
                        ),
                      'Requirements saved.',
                      'The requirements could not be saved.'
                    )
                  }
                >
                  {busy === 'requirements' ? 'Saving…' : 'Save requirements'}
                </button>
              </div>
            )}
          </section>

          <section className={card} aria-labelledby="weights-heading">
            <h2 id="weights-heading" className="text-lg font-semibold">
              Evaluation weights
            </h2>
            <div className="grid md:grid-cols-5 gap-3 text-sm">
              {criteria.map((c, i) => (
                <label key={c.key} className="flex flex-col gap-1">
                  {CRITERIA_LABELS[c.key] ?? c.key} (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className={input}
                    value={Number.isFinite(c.weight) ? c.weight : ''}
                    disabled={locked}
                    onChange={(e) =>
                      setCriteria((list) =>
                        list.map((x, j) => (j === i ? { ...x, weight: e.target.valueAsNumber } : x))
                      )
                    }
                  />
                </label>
              ))}
            </div>
            <p
              className={`text-sm ${Math.abs(weightTotal - 100) < 0.001 ? 'text-gray-600' : 'text-amber-700'}`}
            >
              Total: {weightTotal}% (must be 100%)
            </p>
            {canEdit && (
              <button
                className={primary}
                disabled={locked || criteria.some((c) => !Number.isFinite(c.weight))}
                onClick={() =>
                  run(
                    'criteria',
                    () =>
                      rfpApi.criteria(
                        id,
                        criteria.map(({ key, weight }) => ({ key, weight }))
                      ),
                    'Weights saved.',
                    'The weights could not be saved.'
                  )
                }
              >
                {busy === 'criteria' ? 'Saving…' : 'Save weights'}
              </button>
            )}
          </section>

          {rfp.status === 'draft' && (
            <section className={card} aria-labelledby="approve-heading">
              <h2 id="approve-heading" className="text-lg font-semibold">
                Approval
              </h2>
              {rfp.approval_problems.length > 0 ? (
                <ul className="list-disc pl-5 text-sm text-amber-800" aria-label="Before approval">
                  {rfp.approval_problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-600">
                  The RFP is complete. Approve it to send it to vendors. Save any unsaved changes
                  first.
                </p>
              )}
              {canEdit && (
                <button
                  className={primary}
                  disabled={locked || rfp.approval_problems.length > 0}
                  onClick={() =>
                    run(
                      'approve',
                      () => rfpApi.approve(id),
                      'RFP approved.',
                      'The RFP could not be approved.'
                    )
                  }
                >
                  {busy === 'approve' ? 'Approving…' : 'Approve RFP'}
                </button>
              )}
            </section>
          )}

          {canEdit && ['approved', 'sent'].includes(rfp.status) && (
            <SendToVendors rfpId={id} onSent={() => setReload((n) => n + 1)} />
          )}
        </>
      )}
    </div>
  );
}

// Vendor selection and sending; only shown once the RFP is approved.
function SendToVendors({ rfpId, onSent }: { rfpId: number; onSent: () => void }) {
  const [vendors, setVendors] = useState<VendorOption[] | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [sending, setSending] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    axiosInstance
      .get('/api/v1/get-all-vendors')
      .then((res) => active && (setVendors(res.data.data || []), setError('')))
      .catch(
        (err) => active && setError(errorMessage(err, 'The vendor list could not be loaded.'))
      );
    return () => {
      active = false;
    };
  }, [reload]);

  const ids = (vendors ?? []).filter((v) => selected[v.id]).map((v) => v.id);

  const send = async () => {
    if (!ids.length || sending) return;
    setSending(true);
    setError('');
    setResult('');
    try {
      // Only ids are sent: the server builds the email from the stored RFP and vendor records.
      const res = await axiosInstance.post('/api/v1/send-email', {
        rfp_id: rfpId,
        vendor_ids: ids,
      });
      const failed: string[] = res.data.data?.failed ?? [];
      setResult(failed.length ? `${res.data.message}: ${failed.join(', ')}` : res.data.message);
      setSelected({});
      onSent();
    } catch (err) {
      setError(errorMessage(err, 'Emails could not be sent'));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className={card} aria-labelledby="send-heading">
      <h2 id="send-heading" className="text-lg font-semibold">
        Send to vendors
      </h2>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}{' '}
          {vendors === null && (
            <button onClick={() => setReload((n) => n + 1)} className="underline">
              Retry
            </button>
          )}
        </p>
      )}
      {result && (
        <p role="status" className="text-sm text-gray-700">
          {result}
        </p>
      )}
      {vendors?.length === 0 && (
        <p className="text-sm text-gray-500">No vendors yet. Add one on the Add Vendor page.</p>
      )}
      {vendors?.map((v) => (
        <label key={v.id} className="flex items-center gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={!!selected[v.id]}
            onChange={() => setSelected((s) => ({ ...s, [v.id]: !s[v.id] }))}
          />
          <span>
            {v.vendor_name} ({v.vendor_email})
          </span>
        </label>
      ))}
      <button onClick={send} disabled={sending || ids.length === 0} className={primary}>
        {sending ? 'Sending…' : 'Send Email'}
      </button>
    </section>
  );
}

export default RfpEditor;
