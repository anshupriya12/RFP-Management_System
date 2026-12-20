import React, { useEffect, useState } from 'react';

import axiosInstance from '../api/axiosInstance';
import { isValidEmail } from '../utils/EmailValid';
import AiLoader from '../components/ui/Loader';

type Vendor = {
  id: number;
  name?: string;
  email?: string;
  description?: string;
};

export default function Vendor() {
  const [cards, setCards] = useState<any[]>([]);

  const [showChat, setShowChat] = useState<boolean>(false);

  const [username, setUsername] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  const [sessionId, setSessionId] = useState<any>();

  const [currStep, setCurrStep] = useState<number>();

  const [chat, setChat] = useState<any[]>([
    {
      id: 1,
      ques: 'This is the second best platform for procurement, first is definitely Aerchain.',
    },
    { id: 1, ques: 'Want to create a vendor, follow the steps below' },
    { id: 1, ques: 'Enter your name' },
  ]);

  const addMessage = (id: number, text: string) => {
    setChat((prev) => [...prev, { id, ques: text }]);
  };

  const handleClick = async () => {
    setShowChat(true);

    const res = await axiosInstance.get('/api/v1/start-chat-session');
    setSessionId(res?.data?.data?.conversation_id);
    setCurrStep(res?.data?.data?.step);
  };

  const handleInput = async () => {
    if (currStep === 0) {
      const payload = {
        conversation_id: sessionId,
        username: username,
      };
      try {
        const res = await axiosInstance.post('/api/v1/create-vendor', payload);

        setCurrStep(res.data.data.step);
        addMessage(0, res.data.data.vendor_name);
        addMessage(1, 'Enter Email');
        setUsername('');
      } catch (error) {
        console.error('the error is', error);
      }
    }

    if (currStep === 1) {
      if (!isValidEmail(email)) {
        addMessage(1, 'Please enter a valid email address');
        return;
      }
      const payload = {
        conversation_id: sessionId,
        email: email,
      };
      try {
        const res = await axiosInstance.post('/api/v1/create-vendor', payload);

        if (!res.data.success) {
          setCurrStep(res.data.step);
          addMessage(1, res.data.message);
        } else {
          setCurrStep(res.data.data.step);
          addMessage(0, res.data.data.vendor_email);
          addMessage(1, 'Enter Description');
          setEmail('');
        }
      } catch (error) {
        console.error('Request failed', error);
      }
    }

    if (currStep === 2) {
      const payload = {
        conversation_id: sessionId,
        description: description,
      };
      try {
        setLoading(true);
        const res = await axiosInstance.post('/api/v1/enter-vendor', payload);

        setCurrStep(0);
        addMessage(0, res.data.data.vendor_email);
        setDescription('');
        addMessage(1, res.data.message);
      } catch (error) {
        console.error('Request failed', error);
      }

      setTimeout(() => {
        setChat([
          {
            id: 1,
            ques: 'This is the second best platform for procurement, first is definitely Aerchain.',
          },
          { id: 1, ques: 'Want to create a vendor, follow the steps below' },
          { id: 1, ques: 'Enter your name' },
        ]);

        setShowChat(false);
        setSessionId(null);
        setLoading(false);
        getVendors();
      }, 3000);
    }
  };

  const handleChange = async (e: any) => {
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

  const getVendors = async () => {
    try {
      const res = await axiosInstance.get('/api/v1/get-all-vendors');
      setCards(res.data.data);
    } catch (error) {
      console.error('Request failed', error);
    }
  };

  useEffect(() => {
    getVendors();
  }, []);

  return (
    <div className="relative min-h-screen bg-[#F4F4F4] p-6">
      {loading && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <AiLoader />
        </div>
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
                    className={`max-w-[75%] px-4 py-2 rounded-xl text-sm ${
                      item.id === 0
                        ? '  rounded-tr-none bg-[#205A28] text-white'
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
                placeholder="Type here..."
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[#205A28]"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleInput();
                  }
                }}
              />
              <button
                className="hover:bg-red-600 bg-red-900 text-white cursor-pointer p-2 rounded-xl"
                onClick={handleInput}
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
