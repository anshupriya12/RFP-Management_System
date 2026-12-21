import { useEffect, useState } from 'react';

import axiosInstance from '../api/axiosInstance';
import { isValidEmail } from '../utils/EmailValid';
import { errorMessage } from '../api/errorMessage';

type Vendor = {
  id: number;
  vendor_name: string;
  vendor_email: string;
  description?: string;
};

// The chat's opening questions. Messages with id 1 are the system's, id 0 the user's.
const GREETING = [
  { id: 1, ques: 'Create a vendor by answering the questions below.' },
  { id: 1, ques: 'Enter the vendor name' },
];

type ChatMessage = { id: number; ques: string; error?: boolean };

export default function Vendor() {
  const [cards, setCards] = useState<Vendor[]>([]);
  const [cardsLoading, setCardsLoading] = useState(true);
  const [cardsError, setCardsError] = useState('');
  const [notice, setNotice] = useState('');

  const [showChat, setShowChat] = useState<boolean>(false);

  const [username, setUsername] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [currStep, setCurrStep] = useState<number>();

  const [chat, setChat] = useState<ChatMessage[]>(GREETING);

  const addMessage = (id: number, text: string, error = false) => {
    setChat((prev) => [...prev, { id, ques: text, error }]);
  };

  const startSession = async () => {
    setChat(GREETING);
    setSessionId(null);
    setCurrStep(undefined);
    setUsername('');
    setEmail('');
    setDescription('');
    setSubmitting(true);
    try {
      const res = await axiosInstance.get('/api/v1/start-chat-session');
      setSessionId(res.data.data.conversation_id);
      setCurrStep(res.data.data.step);
    } catch (err) {
      addMessage(
        1,
        errorMessage(err, 'The chat could not be started. Close it and try again.'),
        true
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleClick = () => {
    setNotice('');
    setShowChat(true);
    startSession();
  };

  // A failed answer leaves the chat open on the same step, with the server's message.
  // An expired session (410) starts a new one.
  const handleError = (err: unknown, fallback: string) => {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 410) {
      startSession().then(() => addMessage(1, errorMessage(err, fallback), true));
      return;
    }
    addMessage(1, errorMessage(err, fallback), true);
  };

  const handleInput = async () => {
    if (submitting || !sessionId || currStep === undefined) return;

    if (currStep === 0) {
      if (!username.trim()) return;
      setSubmitting(true);
      try {
        const res = await axiosInstance.post('/api/v1/create-vendor', {
          conversation_id: sessionId,
          username: username.trim(),
        });
        setCurrStep(res.data.data.step);
        addMessage(0, res.data.data.vendor_name);
        addMessage(1, 'Enter the vendor email');
        setUsername('');
      } catch (err) {
        handleError(err, 'The name could not be saved.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (currStep === 1) {
      if (!isValidEmail(email)) {
        addMessage(1, 'Please enter a valid email address', true);
        return;
      }
      setSubmitting(true);
      try {
        const res = await axiosInstance.post('/api/v1/create-vendor', {
          conversation_id: sessionId,
          email: email.trim(),
        });
        setCurrStep(res.data.data.step);
        addMessage(0, res.data.data.vendor_email);
        addMessage(1, 'Enter a short description of the vendor');
        setEmail('');
      } catch (err) {
        // e.g. 409: a vendor with this email exists; the next answer is another email.
        handleError(err, 'The email could not be saved.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (currStep === 2) {
      if (!description.trim()) return;
      setSubmitting(true);
      try {
        const res = await axiosInstance.post('/api/v1/enter-vendor', {
          conversation_id: sessionId,
          description: description.trim(),
        });
        // Saved: close the chat and show the new vendor in the list.
        setShowChat(false);
        setSessionId(null);
        setNotice(`${res.data.data.vendor_name} was added.`);
        reloadVendors();
      } catch (err) {
        handleError(err, 'The vendor could not be saved.');
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (currStep === 0) {
      setUsername(e.target.value);
    }
    if (currStep === 1) {
      setEmail(e.target.value);
    }
    if (currStep === 2) {
      setDescription(e.target.value);
    }
  };

  // reloadVendors increments this, which runs the effect below again.
  const [vendorsVersion, setVendorsVersion] = useState(0);

  useEffect(() => {
    const getVendors = async () => {
      try {
        const res = await axiosInstance.get('/api/v1/get-all-vendors');
        setCards(res.data.data || []);
      } catch (err) {
        setCardsError(errorMessage(err, 'The vendor list could not be loaded.'));
      } finally {
        setCardsLoading(false);
      }
    };

    getVendors();
  }, [vendorsVersion]);

  const reloadVendors = () => {
    setCardsLoading(true);
    setCardsError('');
    setVendorsVersion((n) => n + 1);
  };

  const canSend = !submitting && !!sessionId && currStep !== undefined;

  return (
    <div className="relative min-h-screen bg-[#F4F4F4] p-6">
      {notice && (
        <p role="status" className="mb-4 rounded-lg bg-green-100 text-green-800 px-4 py-2 text-sm">
          {notice}
        </p>
      )}
      {cardsLoading && cards.length === 0 && <p className="text-gray-500">Loading vendors...</p>}
      {cardsError && (
        <p role="alert" className="mb-4 text-red-600">
          {cardsError}{' '}
          <button onClick={reloadVendors} className="underline">
            Try again
          </button>
        </p>
      )}
      {!cardsLoading && !cardsError && cards.length === 0 && (
        <p className="text-gray-500">No vendors yet. Use “+ Create Vendor” to add one.</p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {cards.map((card) => (
          <div
            key={card.id}
            className="bg-white rounded-xl shadow-sm overflow-hidden flex flex-col"
          >
            <div className="h-40 bg-gray-300 flex items-center justify-center">
              <div className="w-16 h-16 bg-gray-400 rounded-full" />
            </div>

            <div className="p-4 flex flex-col gap-1 flex-1">
              <h3 className="text-base font-semibold text-gray-900">{card.vendor_name}</h3>
              <span className="text-sm text-gray-500">{card.vendor_email}</span>
              <p className="text-sm text-gray-600 mt-2 flex-1">{card.description}</p>
            </div>
          </div>
        ))}
      </div>

      <button
        className="fixed bottom-6 right-6 bg-[#C72B32] text-white px-5 py-3 rounded-full shadow-lg  cursor-pointer"
        onClick={handleClick}
      >
        + Create Vendor
      </button>

      {showChat && (
        <>
          <div className="fixed inset-0 bg-black/30 z-40" onClick={() => setShowChat(false)} />
          <div className="fixed top-0 right-0 h-full w-full sm:w-[420px] bg-white z-50 shadow-xl flex flex-col">
            <div className="flex items-center justify-between p-4 border-b">
              <h2 className="text-lg font-semibold">Create Vendor</h2>
              <button
                onClick={() => setShowChat(false)}
                className="text-gray-500 hover:text-gray-700"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-gray-50">
              {chat.map((item, index) => (
                <div
                  key={index}
                  className={`flex ${item.id === 0 ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    role={item.error ? 'alert' : undefined}
                    className={`max-w-[75%] px-4 py-2 rounded-xl text-sm ${
                      item.id === 0
                        ? '  rounded-tr-none bg-[#205A28] text-white'
                        : item.error
                          ? 'bg-red-100 text-red-800 rounded-tl-none'
                          : 'bg-gray-200 rounded-tl-none  text-gray-900'
                    }`}
                  >
                    {item.ques}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 border-t flex items-center gap-5">
              <input
                value={
                  currStep === 0
                    ? username
                    : currStep === 1
                      ? email
                      : currStep === 2
                        ? description
                        : ''
                }
                onChange={handleChange}
                disabled={!canSend}
                placeholder="Type here..."
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[#205A28]"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleInput();
                  }
                }}
              />
              <button
                className="hover:bg-red-600 bg-red-900 text-white cursor-pointer p-2 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={handleInput}
                disabled={!canSend}
              >
                Send
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
