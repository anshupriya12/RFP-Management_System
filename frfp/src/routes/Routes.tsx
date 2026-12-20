import { lazy } from 'react';

// import { PATHS } from '../utils/Paths';

const Navbar = lazy(() => import('../components/common/Navbar'));
// const Dashboard = lazy(() => import('../pages/Dashboard'));
const Vendors = lazy(() => import('../pages/Vendor'));
const CreateRequest = lazy(() => import('../pages/CreateRequest'));
const Analysis = lazy(() => import('../pages/Analysis'));
const DetailAnalysis = lazy(() => import('../pages/DetailAnalysis'));

export const routes = [
  {
    element: <Navbar />,
    children: [
      {
        path: '/',
        element: <Vendors />,
      },
      {
        path: 'create-request',
        element: <CreateRequest />,
      },
      {
        path: 'analysis',
        element: <Analysis />,
      },
      {
        path: `analysis/:id`,
        element: <DetailAnalysis />,
      },
    ],
  },
];
