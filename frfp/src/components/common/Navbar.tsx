import React, { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';

function Navbar() {
  const navigate = useNavigate();
  const [selectedItem, setSelectedItem] = useState<string>('Dashboard');

  const navItems = [
    { item: 'Add Vendor', path: '/' },
    { item: 'Create Request', path: '/create-request' },
    { item: 'Analysis', path: '/analysis' },
  ];

  return (
    <div className="flex flex-col min-h-screen">
      <div className="w-full h-16 shadow-lg flex items-center justify-between px-4 md:px-10 bg-white z-50 fixed top-0">
        <p className="text-2xl md:text-3xl font-bold text-gray-900" onClick={() => navigate('/')}>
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
        </div>
      </div>

      <div className="flex-1 bg-gray-100 mt-16">
        <Outlet />
      </div>
    </div>
  );
}

export default Navbar;
