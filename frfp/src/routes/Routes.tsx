import { lazy } from 'react';

// import { PATHS } from '../utils/Paths';

import { RequireAuth, RequirePage } from '../auth/RequireAuth';

const Navbar = lazy(() => import('../components/common/Navbar'));
const Login = lazy(() => import('../pages/Login'));
// const Dashboard = lazy(() => import('../pages/Dashboard'));
const Vendors = lazy(() => import('../pages/Vendor'));
const CreateRequest = lazy(() => import('../pages/CreateRequest'));
const RfpEditor = lazy(() => import('../pages/RfpEditor'));
const RfpPrint = lazy(() => import('../pages/RfpPrint'));
const Analysis = lazy(() => import('../pages/Analysis'));
const DetailAnalysis = lazy(() => import('../pages/DetailAnalysis'));
const ProposalReview = lazy(() => import('../pages/ProposalReview'));
const Evaluation = lazy(() => import('../pages/Evaluation'));
const EvaluationReport = lazy(() => import('../pages/EvaluationReport'));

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
        path: 'rfps/:id',
        element: (
          <RequirePage path="/rfps">
            <RfpEditor />
          </RequirePage>
        ),
      },
      {
        path: 'rfps/:id/evaluation',
        element: (
          <RequirePage path="/rfps">
            <Evaluation />
          </RequirePage>
        ),
      },
      {
        path: 'rfps/:id/evaluation/report',
        element: (
          <RequirePage path="/rfps">
            <EvaluationReport />
          </RequirePage>
        ),
      },
      {
        path: 'rfps/:id/print',
        element: (
          <RequirePage path="/rfps">
            <RfpPrint />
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
        path: 'proposals/:id/review',
        element: (
          <RequirePage path="/proposals">
            <ProposalReview />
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
