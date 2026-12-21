import { useState } from 'react';
import axiosInstance from '../api/axiosInstance';
import { errorMessage } from '../api/errorMessage';
import AiLoader from '../components/ui/Loader';
import RfpValue from '../components/ui/RfpValue';

const FIELD_OPTIONS = [
  { key: 'audience', label: 'Target Audience' },
  { key: 'industry_domain', label: 'Industry Domain' },
  { key: 'project_objective', label: 'Project Objective' },
  { key: 'scope_of_work', label: 'Scope of Work' },
  { key: 'functional_requirements', label: 'Functional Requirements' },
  { key: 'technical_requirements', label: 'Technical Requirements' },
  { key: 'deliverables', label: 'Deliverables' },
  { key: 'timeline', label: 'Timeline & Milestones' },
  { key: 'budget_model', label: 'Budget & Pricing Model' },
  { key: 'vendor_criteria', label: 'Vendor Qualification Criteria' },
  { key: 'submission_guidelines', label: 'Proposal Submission Guidelines' },
  { key: 'evaluation_criteria', label: 'Evaluation Criteria' },
  { key: 'legal_notes', label: 'Legal / Compliance Notes' },
];

type Message = { role: 'user' | 'assistant'; text: string; error?: boolean };
type VendorOption = { id: number; vendor_name: string; vendor_email: string };

function CreateRequest() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [aiResult, setAiResult] = useState<Record<string, unknown> | null>(null);
  const [rfpId, setRfpId] = useState<number | null>(null);

  // One flag per action, so each button knows whether its own request is running.
  const [generating, setGenerating] = useState(false);
  const [sending, setSending] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [selectedFields, setSelectedFields] = useState<Record<string, boolean>>({});
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateError, setTemplateError] = useState('');

  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [vendorsError, setVendorsError] = useState('');
  const [selectedVendors, setSelectedVendors] = useState<Record<number, boolean>>({});

  const addMessage = (message: Message) => setMessages((prev) => [...prev, message]);

  const openTemplateModal = async () => {
    setTemplateError('');
    setTemplateLoading(true);
    setShowModal(true);
    try {
      const res = await axiosInstance.get('/api/v1/template-items');
      setSelectedFields(res.data.data || {});
    } catch (err) {
      setTemplateError(errorMessage(err, 'The template could not be loaded.'));
    } finally {
      setTemplateLoading(false);
    }
  };

  const toggleField = (key: string) => {
    setSelectedFields((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const submitTemplate = async () => {
    setTemplateError('');
    setTemplateSaving(true);
    try {
      await axiosInstance.post('/api/v1/template-items', { fields: selectedFields });
      setShowModal(false);
    } catch (err) {
      setTemplateError(errorMessage(err, 'The template could not be saved.')); // the modal stays open
    } finally {
      setTemplateSaving(false);
    }
  };

  const getAllVendors = async () => {
    setVendorsError('');
    try {
      const res = await axiosInstance.get('/api/v1/get-all-vendors');
      setVendors(res.data.data || []);
    } catch (err) {
      setVendorsError(errorMessage(err, 'The vendor list could not be loaded.'));
    }
  };

  const sendMessage = async () => {
    const userText = input.trim();
    if (!userText || generating) return;

    addMessage({ role: 'user', text: userText });
    setGenerating(true);
    try {
      const res = await axiosInstance.post('/api/v1/request-proposal', { request: userText });
      setAiResult(res.data.data.rfp);
      setRfpId(res.data.data.id);
      setSelectedVendors({});
      setInput('');
      addMessage({ role: 'assistant', text: 'RFP generated successfully.' });
      await getAllVendors();
    } catch (err) {
      // The text stays in the input so the buyer can try again.
      addMessage({
        role: 'assistant',
        text: errorMessage(err, 'The RFP could not be generated.'),
        error: true,
      });
    } finally {
      setGenerating(false);
    }
  };

  const toggleVendor = (id: number) => {
    setSelectedVendors((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const vendorIds = vendors.filter((v) => selectedVendors[v.id]).map((v) => v.id);

  const sendEmailToVendors = async () => {
    if (!rfpId || !vendorIds.length || sending) return;
    setSending(true);
    try {
      // Only ids are sent: the server builds the email from the stored RFP and vendor records.
      const res = await axiosInstance.post('/api/v1/send-email', {
        rfp_id: rfpId,
        vendor_ids: vendorIds,
      });
      const failed: string[] = res.data.data?.failed ?? [];
      addMessage({
        role: 'assistant',
        text: failed.length ? `${res.data.message}: ${failed.join(', ')}` : res.data.message,
        error: failed.length > 0,
      });
    } catch (err) {
      addMessage({
        role: 'assistant',
        text: errorMessage(err, 'Emails could not be sent'),
        error: true,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="w-full h-screen  flex flex-col">
      {(generating || sending) && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <AiLoader text={sending ? 'Sending emails...' : undefined} />
        </div>
      )}

      <div className="h-14 px-6 flex items-center justify-between border-b border-white/10 text-white sticky top-0 bg-black z-40">
        <h2 className="font-semibold tracking-wide">AI Procurement Studio</h2>
        <button
          onClick={openTemplateModal}
          disabled={generating}
          className="text-sm underline disabled:opacity-50"
        >
          Select Template
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="w-full md:w-1/3 border border-black flex flex-col bg-[#F4F4F4]">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  role={msg.error ? 'alert' : undefined}
                  className={`px-4 py-2 rounded-xl max-w-[80%] text-sm ${
                    msg.role === 'user'
                      ? 'bg-green-600 text-white'
                      : msg.error
                        ? 'bg-red-100 text-red-800'
                        : 'bg-gray-200 text-gray-900'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}

            {rfpId && (
              <div className="bg-white p-4 rounded-xl space-y-3">
                <h3 className="font-semibold text-gray-800">Select Vendors</h3>

                {vendorsError && (
                  <p role="alert" className="text-sm text-red-600">
                    {vendorsError}{' '}
                    <button onClick={getAllVendors} className="underline">
                      Retry
                    </button>
                  </p>
                )}
                {!vendorsError && vendors.length === 0 && (
                  <p className="text-sm text-gray-500">
                    No vendors yet. Add one on the Add Vendor page.
                  </p>
                )}

                {vendors.map((v) => (
                  <label key={v.id} className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={!!selectedVendors[v.id]}
                      onChange={() => toggleVendor(v.id)}
                    />
                    <span>
                      {v.vendor_name} ({v.vendor_email})
                    </span>
                  </label>
                ))}

                <button
                  onClick={sendEmailToVendors}
                  disabled={sending || vendorIds.length === 0}
                  className="mt-3 bg-green-600 text-white px-4 py-2 rounded w-full disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Send Email
                </button>
              </div>
            )}
          </div>

          <div className="p-3 border-t border-white/10 flex gap-3 bg-black">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendMessage();
              }}
              placeholder="Describe your procurement requirement..."
              className="flex-1 bg-transparent border border-white/20 rounded-lg px-4 py-2 text-white outline-none"
            />
            <button
              onClick={sendMessage}
              disabled={generating || !input.trim()}
              className="bg-green-600 px-5 py-2 rounded-lg text-white disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Generate
            </button>
          </div>
        </div>

        {/* DOCUMENT PANEL */}
        <div className="hidden md:flex flex-1 bg-gradient-to-br from-slate-50 to-slate-100 p-6 overflow-hidden">
          {aiResult ? (
            <div className="w-full bg-white rounded-2xl shadow-xl p-10 overflow-y-auto">
              <div className="border-b pb-6 mb-8">
                <h1 className="text-3xl font-bold text-gray-900">Request for Proposal (RFP)</h1>
                <p className="text-gray-500 mt-1">AI Generated Procurement Document</p>
              </div>

              <div className="space-y-8">
                {Object.entries(aiResult).map(([key, value], i) => (
                  <div key={key} className="relative pl-10">
                    <div className="absolute left-0 top-0 w-7 h-7 bg-green-600 text-white rounded-full flex items-center justify-center text-sm font-semibold">
                      {i + 1}
                    </div>
                    <h2 className="text-lg font-semibold text-gray-800 capitalize mb-2">
                      {key.replace(/_/g, ' ')}
                    </h2>
                    <RfpValue value={value} />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="w-full flex items-center justify-center text-gray-500">
              Your generated RFP will appear here
            </div>
          )}
        </div>
      </div>

      {/* TEMPLATE MODAL */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[420px] max-h-[80vh] overflow-y-auto">
            <h2 className="text-lg font-semibold mb-4">Select Procurement Template Fields</h2>

            {templateError && (
              <p role="alert" className="text-sm text-red-600 mb-3">
                {templateError}
              </p>
            )}

            {templateLoading ? (
              <p className="text-sm text-gray-500">Loading template...</p>
            ) : (
              <div className="space-y-2">
                {FIELD_OPTIONS.map((item) => (
                  <label key={item.key} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!!selectedFields[item.key]}
                      onChange={() => toggleField(item.key)}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-3 mt-6">
              <button onClick={() => setShowModal(false)} disabled={templateSaving}>
                Cancel
              </button>
              <button
                className="bg-green-600 text-white px-4 py-2 rounded cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={submitTemplate}
                disabled={templateSaving || templateLoading}
              >
                {templateSaving ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CreateRequest;
