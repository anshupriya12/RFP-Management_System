import type { TimelineEntry } from '../api/decisions';
import type { ExtractedField } from '../api/proposals';
import { formatValue } from './reviewText';

const OUTCOMES: Record<string, string> = {
  award: 'Awarded the RFP',
  reject_all: 'Rejected all proposals',
  rebid: 'Closed the RFP to ask for new proposals (rebid)',
};

const shown = (e: TimelineEntry, side: 'before' | 'after') =>
  formatValue({
    field_key: e.field_key ?? '',
    value: e[side]?.value ?? null,
    unit: e[side]?.unit ?? null,
  } as Pick<ExtractedField, 'field_key' | 'value' | 'unit'>);

const count = (value: unknown) => (Array.isArray(value) ? value.length : Number(value ?? 0));

// One audit entry as a sentence. An action this version does not know is shown by its name,
// so nothing in the history is ever hidden.
export function describeEntry(e: TimelineEntry): string {
  const vendor = e.vendor ?? 'a vendor';
  const field = (e.field_key ?? 'a value').replace(/_/g, ' ');
  switch (e.action) {
    case 'rfp.create':
      return 'Created the RFP';
    case 'rfp.approve':
      return 'Approved the RFP';
    case 'rfp.approval_withdrawn':
      return 'The approval was withdrawn';
    case 'rfp.invitations_queued':
      return `Sent the RFP to ${count(e.after?.vendor_ids)} vendor(s)`;
    case 'extracted_field.confirm':
      return `Confirmed ${field} of ${vendor}`;
    case 'extracted_field.edit':
      return `Changed ${field} of ${vendor} from ${shown(e, 'before')} to ${shown(e, 'after')}`;
    case 'extraction.reviews_carried_over':
      return `Kept ${count(e.after?.fields)} earlier review(s) of ${vendor} after a new extraction`;
    case 'proposal.review_complete':
      return `Completed the review of ${vendor}`;
    case 'proposal.review_reopened':
      return `The review of ${vendor} was reopened by a change`;
    case 'evaluation.run':
      return `Ran an evaluation: ${count(e.after?.ranked)} ranked, ${count(e.after?.disqualified)} disqualified, ${count(e.after?.excluded)} not evaluated`;
    case 'rfp.decision':
      return (
        (OUTCOMES[String(e.after?.outcome)] ?? 'Decided about the RFP') +
        (e.after?.is_override ? ', overriding the recommendation' : '')
      );
    default:
      return e.action;
  }
}
