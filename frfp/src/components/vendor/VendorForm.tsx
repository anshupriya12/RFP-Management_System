import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/errorMessage';
import { vendorApi, type Vendor, type VendorFields } from '../../api/vendors';
import { isValidEmail } from '../../utils/EmailValid';

const EMPTY: VendorFields = { vendor_name: '', vendor_email: '', description: '' };
const FIELDS: { key: keyof VendorFields; label: string; max: number }[] = [
  { key: 'vendor_name', label: 'Name', max: 200 },
  { key: 'vendor_email', label: 'Email', max: 254 },
  { key: 'description', label: 'Description', max: 2000 },
];
type FieldErrors = Partial<Record<keyof VendorFields, string>>;

function check(values: VendorFields): FieldErrors {
  const errors: FieldErrors = {};
  for (const { key, label } of FIELDS)
    if (!values[key].trim()) errors[key] = `${label} is required`;
  if (!errors.vendor_email && !isValidEmail(values.vendor_email.trim())) {
    errors.vendor_email = 'Please enter a valid email address';
  }
  return errors;
}

// The problems the server found, by field.
function fieldErrorsOf(err: unknown): FieldErrors {
  const list =
    (err as { response?: { data?: { errors?: { field: string; message: string }[] } } })?.response
      ?.data?.errors ?? [];
  return Object.fromEntries(
    list.filter((e) => FIELDS.some((f) => f.key === e.field)).map((e) => [e.field, e.message])
  );
}

// Adding a vendor, or editing `vendor` (P1.11). A failed save keeps what was typed.
function VendorForm({
  vendor,
  onSaved,
  onClose,
}: {
  vendor: Vendor | null;
  onSaved: (saved: Vendor) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<VendorFields>(vendor ?? EMPTY);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const title = vendor ? `Edit ${vendor.vendor_name}` : 'Add vendor';
  const emailChanged = vendor !== null && values.vendor_email.trim() !== vendor.vendor_email;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const problems = check(values);
    setFieldErrors(problems);
    setError('');
    if (Object.keys(problems).length) return;
    const fields: VendorFields = {
      vendor_name: values.vendor_name.trim(),
      vendor_email: values.vendor_email.trim(),
      description: values.description.trim(),
    };
    setSaving(true);
    try {
      onSaved(await (vendor ? vendorApi.update(vendor, fields) : vendorApi.create(fields)));
    } catch (err) {
      const byField = fieldErrorsOf(err);
      setFieldErrors(byField);
      if (!Object.keys(byField).length) {
        setError(errorMessage(err, 'The vendor could not be saved.'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-[60]" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed top-0 right-0 h-full w-full sm:w-[420px] bg-white z-[70] shadow-xl flex flex-col"
      >
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={saving}
            className="text-gray-500 hover:text-gray-700"
          >
            ✕
          </button>
        </div>
        <form onSubmit={submit} noValidate className="flex-1 p-4 overflow-y-auto space-y-4">
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          {FIELDS.map(({ key, label, max }) => {
            const props = {
              id: `vendor-${key}`,
              value: values[key],
              maxLength: max,
              disabled: saving,
              'aria-invalid': Boolean(fieldErrors[key]),
              'aria-describedby': fieldErrors[key] ? `vendor-${key}-error` : undefined,
              onChange: (e: { target: { value: string } }) =>
                setValues((v) => ({ ...v, [key]: e.target.value })),
              className: 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm',
            };
            return (
              <div key={key} className="space-y-1">
                <label htmlFor={props.id} className="text-sm font-medium">
                  {label}
                </label>
                {key === 'description' ? (
                  <textarea rows={4} {...props} />
                ) : (
                  <input type={key === 'vendor_email' ? 'email' : 'text'} {...props} />
                )}
                {fieldErrors[key] && (
                  <p id={`vendor-${key}-error`} className="text-sm text-red-600">
                    {fieldErrors[key]}
                  </p>
                )}
              </div>
            );
          })}
          {emailChanged && (
            <p className="rounded bg-amber-50 text-amber-800 p-3 text-sm">
              New RFPs will go to this address. Check it with the vendor through a contact you
              already know. Replies from the old address to RFPs already sent are still accepted.
            </p>
          )}
          <button
            type="submit"
            disabled={saving}
            className="bg-green-600 text-white px-4 py-2 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </form>
      </div>
    </>
  );
}

export default VendorForm;
