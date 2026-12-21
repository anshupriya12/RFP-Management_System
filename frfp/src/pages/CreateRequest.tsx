import { useState } from 'react';
import axiosInstance from '../api/axiosInstance';
import AiLoader from '../components/ui/Loader';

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

function CreateRequest() {
  const [messages, setMessages] = useState<any[]>([]);
  const [input, setInput] = useState('');
  const [aiResult, setAiResult] = useState<any>(null);
  const [loadingAI, setLoadingAI] = useState<boolean>(false);

  const [showModal, setShowModal] = useState(false);
  const [selectedFields, setSelectedFields] = useState<any>({});

  const [vendors, setVendors] = useState<any[]>([]);
  const [selectedVendors, setSelectedVendors] = useState<any>({});
  const [currRecordId, setCurrRecordId] = useState<any>();

  // Never set: template errors are not surfaced yet (P0.10).
  const [templateError] = useState('');

  const openTemplateModal = async () => {
    const res = await axiosInstance.get('/api/v1/template-items');
    setSelectedFields(res.data.data || {});
    setShowModal(true);
  };

  const toggleField = (key: string) => {
    setSelectedFields((prev: any) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const submitTemplate = async () => {
    await axiosInstance.post('/api/v1/template-items', {
      fields: selectedFields,
    });
    setShowModal(false);
  };

  const getAllVendors = async () => {
    const res = await axiosInstance.get('/api/v1/get-all-vendors');
    setVendors(res.data.data || []);
  };

  const sendMessage = async () => {
    if (!input.trim()) return;

    //     const hasSelectedFields = Object.values(selectedFields || {}).some(
    //   (value) => value === true
    // );

    // if (!hasSelectedFields) {
    //   setTemplateError("Please add template fields before generating RFP.");
    //   return;
    // }

    // setTemplateError("");

    const userText = input;

    setMessages((prev) => [...prev, { role: 'user', text: userText }]);

    setLoadingAI(true);

    const res = await axiosInstance.post('/api/v1/request-proposal', {
      request: userText,
    });

    await getAllVendors();

    setMessages((prev) => [...prev, { role: 'assistant', text: 'RFP generated successfully.' }]);

    setAiResult(res.data.data);
    setCurrRecordId(res.data.record_id);
    setLoadingAI(false);
    setInput('');
  };

  const toggleVendor = (id: number) => {
    setSelectedVendors((prev: any) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const sendEmailToVendors = async () => {
    setLoadingAI(true);
    // Only ids are sent: the server builds the email from the stored RFP and vendor records.
    const vendorIds = vendors.filter((v) => selectedVendors[v.id]).map((v) => v.id);

    let text = 'Emails could not be sent';
    try {
      const res = await axiosInstance.post('/api/v1/send-email', {
        rfp_id: currRecordId,
        vendor_ids: vendorIds,
      });
      text = res.data.message;
      if (res.data.failed?.length) {
        text += `: ${res.data.failed.join(', ')}`;
      }
    } catch (err) {
      console.error(err);
    } finally {
      setMessages((prev) => [...prev, { role: 'assistant', text }]);
      setLoadingAI(false);
    }
  };

  // useEffect(()=>{
  //    const hasSelectedFields = Object.values(selectedFields || {}).some(
  //   (value) => value === true
  // );

  // if (!hasSelectedFields) {
  //  openTemplateModal();
  // }

  // },[])

  return (
    <div className="w-full h-screen  flex flex-col">
      {loadingAI && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <AiLoader />
        </div>
      )}

      <div className="h-14 px-6 flex items-center justify-between border-b border-white/10 text-white sticky top-0 bg-black z-40">
        <h2 className="font-semibold tracking-wide">AI Procurement Studio</h2>
        <button onClick={openTemplateModal} className="text-sm underline">
          Select Template
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="w-full md:w-1/3 border border-black flex flex-col bg-[#F4F4F4]">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {templateError && (
              <p className="text-red-400 text-sm mb-2 text-center">{templateError}</p>
            )}
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`px-4 py-2 rounded-xl max-w-[80%] text-sm ${
                    msg.role === 'user' ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-900'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}

            {messages.some((m) => m.text === 'RFP generated successfully.') &&
              vendors.length > 0 && (
                <div className="bg-white p-4 rounded-xl space-y-3">
                  <h3 className="font-semibold text-gray-800">Select Vendors</h3>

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
                    className="mt-3 bg-green-600 text-white px-4 py-2 rounded w-full"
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
              placeholder="Describe your procurement requirement..."
              className="flex-1 bg-transparent border border-white/20 rounded-lg px-4 py-2 text-white outline-none"
            />
            <button onClick={sendMessage} className="bg-green-600 px-5 py-2 rounded-lg text-white">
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
                {Object.entries(aiResult).map(([key, value]: any, i) => (
                  <div key={key} className="relative pl-10">
                    <div className="absolute left-0 top-0 w-7 h-7 bg-green-600 text-white rounded-full flex items-center justify-center text-sm font-semibold">
                      {i + 1}
                    </div>
                    <h2 className="text-lg font-semibold text-gray-800 capitalize mb-2">
                      {key.replace(/_/g, ' ')}
                    </h2>
                    <p
                      className={`leading-relaxed ${
                        value === 'Not clarified by requester'
                          ? 'text-amber-600 italic'
                          : 'text-gray-700'
                      }`}
                    >
                      {value}
                    </p>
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

            <div className="flex justify-end gap-3 mt-6">
              <button onClick={() => setShowModal(false)}>Cancel</button>
              <button
                className="bg-green-600 text-white px-4 py-2 rounded cursor-pointer"
                onClick={submitTemplate}
              >
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CreateRequest;
