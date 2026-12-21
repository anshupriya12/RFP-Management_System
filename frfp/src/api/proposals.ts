import axiosInstance from './axiosInstance';

// Extracted values of a proposal and their review (P1.7–P1.8). Shapes from
// Brfp/src/services/extraction/extractionService.js.
export type Verification =
  | 'verified'
  | 'quote_not_found'
  | 'inconsistent'
  | 'conflicting'
  | 'missing'
  | 'human_verified'
  | 'human_edited';

export type ProposalStatus = 'received' | 'processing' | 'needs_review' | 'verified' | 'failed';

export interface LineItem {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  line_total: number | null;
}

export type FieldValue = string | number | boolean | LineItem | null;

export interface Evidence {
  document_id: number | null;
  filename: string | null;
  source: 'email_body' | 'attachment' | null;
  locator: string | null;
  quote: string;
}

export interface ExtractedField {
  id: number;
  field_key: string;
  item_index: number;
  requirement: { id: number; description: string; is_mandatory: boolean } | null;
  value: FieldValue;
  unit: string | null;
  verification: Verification;
  verification_note: string | null;
  ai: { value: FieldValue; unit: string | null; verification: Verification } | null;
  review: { by: { id: number; name: string } | null; at: string; note: string | null } | null;
  updated_at: string;
  evidence: Evidence | null;
}

export interface ExtractionRun {
  id: number;
  status: 'succeeded' | 'failed';
  error_code: string | null;
  prompt_version: string;
  model: string;
  page_count: number;
  created_at: string;
}

export interface ProposalExtraction {
  proposal: { id: number; rfp_id: number; status: ProposalStatus };
  current: (ExtractionRun & { fields: ExtractedField[] }) | null;
  runs: ExtractionRun[];
}

export interface DocumentPage {
  position: number;
  locator: string;
  content: string;
  low_text: boolean;
}

export interface DocumentText {
  document: { id: number; filename: string | null; source: 'email_body' | 'attachment' };
  pages: DocumentPage[];
}

export type ReviewBody =
  | { action: 'confirm'; note?: string; updated_at: string }
  | { action: 'edit'; value: FieldValue; unit?: string | null; note?: string; updated_at: string };

// Statuses code could not confirm: they must be checked before the review is complete.
export const NEEDS_ACTION: Verification[] = ['quote_not_found', 'inconsistent', 'conflicting'];
export const isReviewed = (v: Verification) => v === 'human_verified' || v === 'human_edited';

const data = <T>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const proposalApi = {
  extraction: (id: number) =>
    data<ProposalExtraction>(axiosInstance.get(`/api/v1/proposals/${id}/extraction`)),
  review: (fieldId: number, body: ReviewBody) =>
    data<{ field_id: number; proposal_status: ProposalStatus }>(
      axiosInstance.patch(`/api/v1/extracted-fields/${fieldId}`, body)
    ),
  complete: (id: number) =>
    data<{ status: ProposalStatus }>(
      axiosInstance.post(`/api/v1/proposals/${id}/review-complete`, {})
    ),
  documentText: (documentId: number) =>
    data<DocumentText>(axiosInstance.get(`/api/v1/documents/${documentId}/pages`)),
};
