// Types and calls for the RFP API (Brfp/src/routes/rfpRoutes.js).
import axiosInstance from './axiosInstance';

export type DraftStatus = 'pending' | 'processing' | 'ready' | 'failed';
export type RfpStatus =
  'draft' | 'approved' | 'sent' | 'closed' | 'evaluated' | 'awarded' | 'cancelled';
export type Category = 'technical' | 'commercial' | 'delivery' | 'warranty' | 'payment';
export type Comparator = '>=' | '<=' | '=' | 'includes';

export interface Section {
  key: string;
  title: string;
  content: string | null;
  source: 'ai' | 'user';
}

export interface Requirement {
  id?: number;
  category: Category;
  description: string;
  is_mandatory: boolean;
  metric_key: string | null;
  comparator: Comparator | null;
  target_value: number | string | null;
  unit: string | null;
  source?: 'ai' | 'user';
}

export interface Criterion {
  key: string;
  weight: number;
  method?: string;
}

export interface Question {
  id: string;
  field: string;
  question: string;
  source: 'ai' | 'system';
  answer: string | null;
  dismissed?: boolean;
}

export interface Rfp {
  id: number;
  reference: string;
  title: string;
  status: RfpStatus;
  ai_draft_status: DraftStatus;
  user_prompt: string;
  currency: string | null;
  budget_amount: number | null;
  submission_deadline: string | null;
  sections: Section[];
  requirements: Requirement[];
  criteria: Criterion[];
  open_questions: Question[];
  approval_problems: string[];
  approved_at: string | null;
}

export interface RfpSummary {
  id: number;
  reference: string;
  title: string;
  status: RfpStatus;
  ai_draft_status: DraftStatus;
  submission_deadline: string | null;
  createdAt: string;
}

export type InvitationStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'responded';

// One vendor's copy of the RFP (Brfp/src/services/invitationService.js).
export interface Invitation {
  id: number;
  vendor: { id: number; name: string; email: string };
  status: InvitationStatus;
  error_code: string | null;
  sent_to_email: string | null; // the vendor's address may have changed since
  sent_at: string | null;
}

export const isSending = (i: Pick<Invitation, 'status'>) =>
  i.status === 'queued' || i.status === 'sending';

// A vendor's proposal and the documents received for it (Brfp/src/services/proposalService.js).
export interface ProposalDocument {
  id: number;
  source: 'email_body' | 'attachment' | 'upload';
  filename: string | null;
  mime_type: string | null;
  size_bytes: number;
  status: 'stored' | 'rejected';
  reject_reason: string | null;
  received_at: string;
  downloadable: boolean;
  // Text extraction (P1.6); null for rejected files.
  text_status: 'pending' | 'ok' | 'low_text' | 'failed' | null;
  text_error: string | null;
  page_count: number | null;
}

export interface Proposal {
  id: number;
  status: 'received' | 'processing' | 'needs_review' | 'verified' | 'failed';
  vendor: { id: number; name: string; email: string } | null;
  last_received_at: string | null;
  documents: ProposalDocument[];
  // Field counts of the current extraction (P1.7); null before the first one.
  extraction: ExtractionSummary | null;
}

export interface ExtractionSummary {
  total: number;
  verified: number;
  quote_not_found: number;
  inconsistent: number;
  conflicting: number;
  missing: number;
  human_verified: number;
  human_edited: number;
}

// A plain link: the browser sends the session cookie and saves the file itself.
export const documentDownloadUrl = (documentId: number) =>
  `${import.meta.env.VITE_BASE_URL ?? ''}/api/v1/documents/${documentId}/download`;

export const CATEGORIES: Category[] = [
  'technical',
  'commercial',
  'delivery',
  'warranty',
  'payment',
];
export const COMPARATORS: Comparator[] = ['>=', '<=', '=', 'includes'];
export const CRITERIA_LABELS: Record<string, string> = {
  technical: 'Technical compliance',
  price: 'Price',
  delivery: 'Delivery',
  warranty: 'Warranty',
  payment_terms: 'Payment terms',
};

export const isOpen = (q: Question) => !q.dismissed && !(q.answer && q.answer.trim());
export const isDrafting = (rfp: Pick<Rfp, 'ai_draft_status'>) =>
  rfp.ai_draft_status === 'pending' || rfp.ai_draft_status === 'processing';

const base = (id: number) => `/api/v1/rfps/${id}`;
const data = <T>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const rfpApi = {
  list: () => data<RfpSummary[]>(axiosInstance.get('/api/v1/rfps')),
  create: (request: string) =>
    data<{ id: number; reference: string }>(axiosInstance.post('/api/v1/rfps', { request })),
  get: (id: number) => data<Rfp>(axiosInstance.get(base(id))),
  update: (
    id: number,
    body: Partial<
      Pick<Rfp, 'title' | 'currency' | 'budget_amount' | 'submission_deadline' | 'sections'>
    >
  ) => data<Rfp>(axiosInstance.patch(base(id), body)),
  requirements: (id: number, requirements: Requirement[]) =>
    data<Rfp>(axiosInstance.put(`${base(id)}/requirements`, { requirements })),
  criteria: (id: number, criteria: Criterion[]) =>
    data<Rfp>(axiosInstance.put(`${base(id)}/criteria`, { criteria })),
  answer: (
    id: number,
    answers: ({ id: string; answer: string } | { id: string; dismissed: true })[],
    redraft: boolean
  ) => data<Rfp>(axiosInstance.post(`${base(id)}/answers`, { answers, redraft })),
  redraft: (id: number) => data<Rfp>(axiosInstance.post(`${base(id)}/redraft`, {})),
  approve: (id: number) => data<Rfp>(axiosInstance.post(`${base(id)}/approve`, {})),
  invitations: (id: number) => data<Invitation[]>(axiosInstance.get(`${base(id)}/invitations`)),
  proposals: (id: number) => data<Proposal[]>(axiosInstance.get(`${base(id)}/proposals`)),
  // Only ids are sent: the server builds each email from the stored RFP and vendor records.
  sendInvitations: (id: number, vendorIds: number[]) =>
    axiosInstance.post(`${base(id)}/invitations`, { vendor_ids: vendorIds }).then((r) => ({
      message: r.data.message as string,
      ...(r.data.data as { queued: Invitation[]; skipped: Invitation[] }),
    })),
};
