import { lazy } from 'react';

// import { PATHS } from '../utils/Paths';

import { RequireAuth, RequirePage } from '../auth/RequireAuth';

const Navbar = lazy(() => import('../components/common/Navbar'));
const Login = lazy(() => import('../pages/Login'));
// const Dashboard = lazy(() => import('../pages/Dashboard'));
const Vendors = lazy(() => import('../pages/Vendor'));
const CreateRequest = lazy(() => import('../pages/CreateRequest'));
const Analysis = lazy(() => import('../pages/Analysis'));
const DetailAnalysis = lazy(() => import('../pages/DetailAnalysis'));

export const routes = [
  {
    path: '/login',
    element: <Login />,
  },
  {
    // Everything else needs a logged-in user; each page also checks the user's role.
    element: (
      <RequireAuth>
        <Navbar />
      </RequireAuth>
    ),
    children: [
      {
        path: '/',
        element: (
          <RequirePage path="/">
            <Vendors />
          </RequirePage>
        ),
      },
      {
        path: 'create-request',
        element: (
          <RequirePage path="/create-request">
            <CreateRequest />
          </RequirePage>
        ),
      },
      {
        path: 'analysis',
        element: (
          <RequirePage path="/analysis">
            <Analysis />
          </RequirePage>
        ),
      },
      {
        path: `analysis/:id`,
        element: (
          <RequirePage path="/analysis">
            <DetailAnalysis />
          </RequirePage>
        ),
      },
    ],
  },
];
