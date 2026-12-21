import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import axiosInstance from '../api/axiosInstance';
import { errorMessage } from '../api/errorMessage';

function DetailAnalysis() {
  const { id } = useParams(); // procurement_request_id
  const [replies, setReplies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const fetchReplies = async () => {
      try {
        const res = await axiosInstance.get(`/api/v1/get-procurements/${id}`);

        setReplies(res.data.data || []);
      } catch (err) {
        setError(errorMessage(err, 'The vendor replies could not be loaded.'));
      } finally {
        setLoading(false);
      }
    };

    fetchReplies();
  }, [id]);

  // Only scored replies can be "best"; with no scores yet (or only unscored replies such as an
  // uninvited sender's), no reply gets the badge.
  const scored: any[] = replies.filter(
    (r: any) => r.ai_status === 'completed' && r.ai_score != null
  );
  const maxScore = scored.length ? Math.max(...scored.map((r: any) => Number(r.ai_score))) : null;

  if (loading) {
    return <div className="p-6">Loading replies...</div>;
  }

  if (error) {
    return (
      <p role="alert" className="p-6 text-red-600">
        {error}
      </p>
    );
  }

  return (
    <div className="p-6 text-black">
      <h2 className="text-2xl font-semibold mb-6">Vendor Replies Analysis</h2>

      {replies.length === 0 ? (
        <div className="text-gray-500 italic">
          No replies received for this procurement request.
        </div>
      ) : (
        <div className="space-y-6">
          {replies.map((reply: any) => {
            const isBest = scored.includes(reply) && Number(reply.ai_score) === maxScore;

            return (
              <div
                key={reply.id}
                className={`border rounded-lg p-5 shadow-sm bg-white transition ${
                  isBest ? 'ring-2 ring-purple-400' : ''
                }`}
              >
                <div className="flex justify-between items-center mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-lg">{reply.vendor_email}</p>

                      {isBest && (
                        <span className="bg-purple-100 text-purple-700 text-xs font-semibold px-2 py-1 rounded-full">
                          🏆 Best Vendor
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-gray-500">{reply.subject || 'No subject'}</p>
                  </div>

                  <div className="text-right">
                    <span
                      className={`inline-block px-3 py-1 text-sm font-medium rounded-full
                        ${
                          reply.ai_status === 'completed'
                            ? 'bg-green-100 text-green-700'
                            : reply.ai_status === 'processing'
                              ? 'bg-yellow-100 text-yellow-700'
                              : reply.ai_status === 'failed'
                                ? 'bg-red-100 text-red-700'
                                : reply.ai_status === 'sender_mismatch'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-gray-100 text-gray-600'
                        }
                      `}
                      title={
                        reply.ai_status === 'sender_mismatch'
                          ? 'This reply came from an address the RFP was not sent to, so it was not scored.'
                          : undefined
                      }
                    >
                      {reply.ai_status === 'sender_mismatch'
                        ? 'Sender not invited'
                        : reply.ai_status || 'pending'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mb-4">
                  <div>
                    <p className="text-sm text-gray-500">AI Score</p>
                    <p className="font-semibold text-lg">{reply.ai_score ?? '—'}</p>
                  </div>

                  <div>
                    <p className="text-sm text-gray-500">Received At</p>
                    <p className="font-medium text-sm">
                      {reply.received_at ? new Date(reply.received_at).toLocaleString() : '—'}
                    </p>
                  </div>
                </div>

                {reply.ai_reason && (
                  <div className="mb-4">
                    <p className="text-sm text-gray-500 mb-1">AI Evaluation Reason</p>
                    <p className="bg-gray-50 p-3 rounded text-sm">{reply.ai_reason}</p>
                  </div>
                )}

                <div>
                  <p className="text-sm text-gray-500 mb-1">Email Body</p>
                  <div className="bg-gray-100 p-4 rounded text-sm whitespace-pre-wrap">
                    {reply.body}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default DetailAnalysis;
