// Renders one value of the AI-generated RFP. The AI usually returns text, but may return
// lists or nested objects; all are shown as plain text (React escapes it), never as HTML.
const NOT_CLARIFIED = 'Not clarified by requester';

const label = (key: string) => key.replace(/_/g, ' ');

export default function RfpValue({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') {
    return <p className="text-gray-400 italic">Not provided</p>;
  }

  if (Array.isArray(value)) {
    return (
      <ul className="list-disc pl-5 space-y-1 text-gray-700">
        {value.map((item, i) => (
          <li key={i}>
            <RfpValue value={item} />
          </li>
        ))}
      </ul>
    );
  }

  if (typeof value === 'object') {
    return (
      <dl className="space-y-2">
        {Object.entries(value as Record<string, unknown>).map(([key, item]) => (
          <div key={key}>
            <dt className="text-sm font-medium text-gray-600 capitalize">{label(key)}</dt>
            <dd className="pl-3">
              <RfpValue value={item} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }

  const text = String(value);
  return (
    <p
      className={`leading-relaxed ${text === NOT_CLARIFIED ? 'text-amber-600 italic' : 'text-gray-700'}`}
    >
      {text}
    </p>
  );
}
