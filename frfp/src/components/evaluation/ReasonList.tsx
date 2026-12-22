import { Link } from 'react-router-dom';
import type { Reason } from '../../api/evaluations';

// The reasons behind a result, with the vendor's words and where they are (P1.9).
function ReasonList({ reasons, proposalId }: { reasons: Reason[]; proposalId: number }) {
  return (
    <ul className="text-sm list-disc pl-5 space-y-1">
      {reasons.map((r, i) => (
        <li key={i}>
          {r.text}
          {r.quote && (
            <span className="text-gray-600">
              {' '}
              — <q className="italic">{r.quote}</q>
              {r.locator ? ` (${r.locator})` : ''}
            </span>
          )}{' '}
          <Link
            to={`/proposals/${proposalId}/review`}
            className="text-blue-700 underline print:hidden"
          >
            See the values
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default ReasonList;
