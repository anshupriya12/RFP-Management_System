import axiosInstance from './axiosInstance';

// The decision about an RFP and its history (P1.10). Shapes from
// Brfp/src/services/decisionService.js and timelineService.js.
export type Outcome = 'award' | 'reject_all' | 'rebid';

export interface AwardOption {
  proposal_id: number;
  vendor: { id: number; name: string } | null;
  rank: number;
  total: number;
  is_override: boolean;
  reason_required: boolean;
  reason_required_because: string[];
}

interface DecidedProposal {
  proposal_id: number;
  vendor: { id: number; name: string } | null;
}

export interface DecisionResponse {
  rfp: { id: number; status: string };
  decision: {
    id: number;
    outcome: Outcome;
    evaluation_id: number | null;
    selected: DecidedProposal | null;
    recommended: DecidedProposal | null;
    is_override: boolean;
    reason: string | null;
    decided_by: { id: number; name: string };
    decided_at: string;
  } | null;
  can_decide: boolean;
  evaluation_id: number | null; // null: no current evaluation, so nothing can be awarded
  options: AwardOption[];
}

export type DecisionBody =
  | { outcome: 'award'; evaluation_id: number; proposal_id: number; reason?: string }
  | { outcome: 'reject_all' | 'rebid'; reason: string };

export interface TimelineEntry {
  id: number;
  at: string;
  actor: { id: number; name: string } | null; // null: the system
  action: string;
  proposal_id: number | null;
  vendor: string | null;
  field_key: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
}

const data = <T>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const decisionApi = {
  get: (rfpId: number) =>
    data<DecisionResponse>(axiosInstance.get(`/api/v1/rfps/${rfpId}/decision`)),
  decide: (rfpId: number, body: DecisionBody) =>
    data<DecisionResponse>(axiosInstance.post(`/api/v1/rfps/${rfpId}/decision`, body)),
  timeline: (rfpId: number) =>
    data<TimelineEntry[]>(axiosInstance.get(`/api/v1/rfps/${rfpId}/audit`)),
};
