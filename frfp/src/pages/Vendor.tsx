import { useEffect, useState } from 'react';
import { errorMessage } from '../api/errorMessage';
import { vendorApi, type Vendor } from '../api/vendors';
import VendorForm from '../components/vendor/VendorForm';

const secondary = 'border border-gray-300 px-3 py-1.5 rounded text-sm disabled:opacity-50';

// The vendors RFPs can be sent to (P1.11): add, edit, deactivate. A vendor is never deleted,
// because its RFPs and proposals refer to it.
export default function VendorPage() {
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState<{ vendor: Vendor | null } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    vendorApi
      .list()
      .then((next) => active && (setVendors(next), setLoadError('')))
      .catch(
        (err) => active && setLoadError(errorMessage(err, 'The vendor list could not be loaded.'))
      );
    return () => {
      active = false;
    };
  }, [reload]);

  const refresh = () => setReload((n) => n + 1);

  const openForm = (vendor: Vendor | null) => {
    setNotice('');
    setError('');
    setForm({ vendor });
  };

  const saved = (vendor: Vendor) => {
    setNotice(`${vendor.vendor_name} was ${form?.vendor ? 'saved' : 'added'}.`);
    setForm(null);
    refresh();
  };

  const setActive = async (vendor: Vendor, is_active: boolean) => {
    setBusyId(vendor.id);
    setNotice('');
    setError('');
    try {
      await vendorApi.update(vendor, { is_active });
      setNotice(
        is_active
          ? `${vendor.vendor_name} is active again.`
          : `${vendor.vendor_name} was deactivated: it can no longer be sent RFPs.`
      );
    } catch (err) {
      setError(errorMessage(err, 'The vendor could not be changed.'));
    } finally {
      setBusyId(null);
      refresh(); // after a conflict too, so the next try uses the current version
    }
  };

  const text = search.trim().toLowerCase();
  const shown = (vendors ?? []).filter(
    (v) =>
      (showInactive || v.is_active) &&
      (v.vendor_name.toLowerCase().includes(text) || v.vendor_email.toLowerCase().includes(text))
  );

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">Vendors</h1>
        <button
          type="button"
          className="bg-[#C72B32] text-white px-4 py-2 rounded text-sm"
          onClick={() => openForm(null)}
        >
          + Add vendor
        </button>
      </div>

      {notice && (
        <p role="status" className="rounded-lg bg-green-100 text-green-800 px-4 py-2 text-sm">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {loadError && (
        <p role="alert" className="text-red-600">
          {loadError}{' '}
          <button type="button" onClick={refresh} className="underline">
            Try again
          </button>
        </p>
      )}
      {!vendors && !loadError && <p className="text-gray-500">Loading vendors...</p>}
      {vendors?.length === 0 && (
        <p className="text-gray-500">No vendors yet. Use “+ Add vendor” to add one.</p>
      )}

      {vendors && vendors.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-4">
            <input
              type="search"
              aria-label="Search vendors"
              placeholder="Search by name or email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border border-gray-300 bg-white rounded-lg px-3 py-2 text-sm w-72"
            />
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
              />
              Show inactive ({vendors.filter((v) => !v.is_active).length})
            </label>
          </div>
          {shown.length === 0 && <p className="text-gray-500">No vendor matches.</p>}
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {shown.map((v) => (
              <li key={v.id} className="bg-white rounded-xl shadow p-4 flex flex-col gap-1">
                <h2 className="font-semibold text-gray-900 break-words">
                  {v.vendor_name}
                  {!v.is_active && (
                    <span className="ml-2 text-xs font-normal bg-gray-200 text-gray-700 rounded px-2 py-0.5">
                      Inactive
                    </span>
                  )}
                </h2>
                <p className="text-sm text-gray-500 break-all">{v.vendor_email}</p>
                <p className="text-sm text-gray-600 mt-1 flex-1 break-words">{v.description}</p>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    className={secondary}
                    aria-label={`Edit ${v.vendor_name}`}
                    disabled={busyId !== null}
                    onClick={() => openForm(v)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={secondary}
                    aria-label={`${v.is_active ? 'Deactivate' : 'Reactivate'} ${v.vendor_name}`}
                    disabled={busyId !== null}
                    onClick={() => setActive(v, !v.is_active)}
                  >
                    {v.is_active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {form && <VendorForm vendor={form.vendor} onSaved={saved} onClose={() => setForm(null)} />}
    </div>
  );
}
