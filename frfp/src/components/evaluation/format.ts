import type { EvaluationResult, RequirementResult } from '../../api/evaluations';

// Shared by the evaluation page, its printable report and the what-if panel (P1.9, P2.6).

export const RESULT: Record<RequirementResult, { text: string; className: string }> = {
  met: { text: 'Met', className: 'text-green-700' },
  not_met: { text: 'Not met', className: 'text-red-600' },
  not_stated: { text: 'Not stated', className: 'text-amber-700' },
  cannot_compare: { text: 'Check by hand', className: 'text-amber-700' },
  no_target: { text: 'No target', className: 'text-gray-500' },
};

export const pts = (n: number | null) =>
  n === null
    ? '–'
    : n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const nameOf = (r: Pick<EvaluationResult, 'vendor' | 'proposal_id'>) =>
  r.vendor?.name ?? `Proposal ${r.proposal_id}`;
