import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axiosInstance from '../api/axiosInstance';

function Analysis() {
  const [procurements, setProcurements] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    const fetchProcurements = async () => {
      try {
        const res = await axiosInstance.get('/api/v1/get-procurements');
        setProcurements(res.data.data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchProcurements();
  }, []);

  if (loading) return <div className="p-6">Loading...</div>;

  return (
    <div className="p-6">
      <h2 className="text-2xl font-semibold mb-6">Procurement Analysis</h2>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-collapse">
          <thead className="bg-gray-100">
            <tr>
              <th className="px-4 py-3 text-left text-sm font-medium">ID</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Request</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Vendors Contacted</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Selected</th>
              <th className="px-4 py-3 text-center text-sm font-medium">Score</th>
            </tr>
          </thead>

          <tbody>
            {procurements.map((item: any) => {
              const bestReply = item.replies?.[0];

              return (
                <tr key={item.id} className="border-t hover:bg-gray-50 transition">
                  <td className="px-4 py-3">{item.id}</td>

                  <td className="px-4 py-3 font-medium max-w-md truncate">{item.user_prompt}</td>

                  <td className="px-4 py-3">{item.sent_vendors.length}</td>

                  <td className="px-4 py-3">
                    {bestReply ? (
                      <span className="text-green-700 font-medium">{bestReply.vendor_email}</span>
                    ) : (
                      <span className="text-gray-400 italic">No reply</span>
                    )}
                  </td>

                  <td className="px-4 py-3 text-center">
                    {bestReply ? (
                      <span className="inline-flex items-center px-2 py-1 text-sm font-semibold rounded bg-blue-100 text-blue-800">
                        {bestReply.ai_score}
                      </span>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3">{new Date(item.createdAt).toLocaleDateString()}</td>

                  <td className="px-4 py-3 text-center">
                    <button
                      onClick={() => navigate(`/analysis/${item.id}`)}
                      className="text-blue-600 hover:text-blue-800 font-medium"
                    >
                      View Full Analysis →
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default Analysis;
