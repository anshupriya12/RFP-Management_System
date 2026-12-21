import axiosInstance from './axiosInstance';

// Deterministic evaluations of an RFP (P1.9). Shapes from Brfp/src/services/evaluationService.js.
export type RequirementResult = 'met' | 'not_met' | 'not_stated' | 'cannot_compare' | 'no_target';

export interface RequirementJudgment {
  requirement_id: number;
  description: string;
  category: string;
  is_mandatory: boolean;
  field_id: number | null;
  quote: string | null;
  locator: string | null;
  result: RequirementResult;
  explanation: string;
  flags: string[];
}

export interface Reason {
  text: string;
  requirement_id?: number;
  quote?: string | null;
  locator?: string | null;
  field_id?: number | null;
}

export interface CriterionScore {
  criterion_key: string;
  weight: number;
  score: number;
  weighted: number;
  explanation: string;
  flags: string[];
}

export interface EvaluationResult {
  proposal_id: number;
  vendor: { id: number; name: string } | null;
  status: 'ranked' | 'disqualified' | 'excluded';
  rank: number | null;
  total: number | null;
  reasons: Reason[];
  requirements: RequirementJudgment[];
  scores: CriterionScore[];
}

export interface Recommendation {
  proposal_id: number;
  total: number;
  gap: number | null;
  close: boolean;
  tie: boolean;
}

export interface Evaluation {
  id: number;
  created_at: string;
  created_by: { id: number; name: string } | null;
  engine_version: string;
  context: {
    currency: string | null;
    required_delivery_days: number | null;
    required_warranty_months: number | null;
    preferred_net_days: number;
  };
  criteria: { key: string; weight: number }[];
  recommendation: Recommendation | null;
  results: EvaluationResult[];
}

export interface EvaluationsResponse {
  rfp: { id: number; status: string; currency: string | null };
  reviewed_proposals: number;
  current: Evaluation | null;
  stale: boolean;
  runs: {
    id: number;
    created_at: string;
    created_by: { id: number; name: string } | null;
    recommended_proposal_id: number | null;
  }[];
}

const data = <T>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const evaluationApi = {
  list: (rfpId: number) =>
    data<EvaluationsResponse>(axiosInstance.get(`/api/v1/rfps/${rfpId}/evaluations`)),
  run: (rfpId: number) =>
    data<EvaluationsResponse>(axiosInstance.post(`/api/v1/rfps/${rfpId}/evaluations`, {})),
};
