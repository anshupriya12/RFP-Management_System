import { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import { canOpen, homeFor } from '../../auth/roles';

const ALL_ITEMS = [
  { item: 'Vendors', path: '/' },
  { item: 'RFPs', path: '/create-request' },
  { item: 'Analysis', path: '/analysis' },
];

function Navbar() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [selectedItem, setSelectedItem] = useState<string>('Dashboard');
  const [loggingOut, setLoggingOut] = useState(false);

  // Only the pages this user's role may open (the API enforces the same rules).
  const navItems = user ? ALL_ITEMS.filter((nav) => canOpen(user, nav.path)) : [];

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout(); // RequireAuth then shows the login page
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen">
      <div className="w-full h-16 shadow-lg flex items-center justify-between px-4 md:px-10 bg-white z-50 fixed top-0 print:hidden">
        <p className="text-2xl md:text-3xl font-bold text-gray-900" onClick={() => user && navigate(homeFor(user))}>
          Procurement Service
        </p>

        <div className="hidden md:flex items-center gap-10">
          {navItems.map((nav, idx) => (
            <div
              key={idx}
              className={`cursor-pointer text-base font-medium ${
                selectedItem === nav.item
                  ? 'text-gray-500 border-b-2 border-blue-500'
                  : 'text-gray-500 hover:text-gray-900'
              }`}
              onClick={() => {
                navigate(nav.path);
                setSelectedItem(nav.item);
              }}
            >
              {nav.item}
            </div>
          ))}

          {user && (
            <div className="flex items-center gap-3 border-l border-gray-200 pl-6">
              <span className="text-sm text-gray-700">
                {user.name} <span className="text-gray-400">({user.role})</span>
              </span>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="text-sm font-medium text-blue-600 hover:text-blue-800 disabled:opacity-60"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 bg-gray-100 mt-16 print:mt-0 print:bg-white">
        <Outlet />
      </div>
    </div>
  );
}

export default Navbar;
