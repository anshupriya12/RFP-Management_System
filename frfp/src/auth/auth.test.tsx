// The whole app (routes, guards, navbar, login page) with only the API mocked.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance, { onUnauthorized } from '../api/axiosInstance';
import { routes } from '../routes/Routes';
import { AuthProvider } from './AuthContext';

vi.mock('../api/axiosInstance', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  onUnauthorized: vi.fn(),
}));

const USERS = {
  buyer: { id: 2, email: 'buyer@test.example', name: 'Bea Buyer', role: 'buyer' },
  evaluator: { id: 3, email: 'eval@test.example', name: 'Eve Evaluator', role: 'evaluator' },
};

const unauthorized = () => Promise.reject({ response: { status: 401, data: { message: 'Please log in' } } });

let session: (typeof USERS)[keyof typeof USERS] | null;

beforeEach(() => {
  session = null;
  vi.mocked(axiosInstance.get).mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/v1/auth/me') return session ? { data: { data: session } } : unauthorized();
    return { data: { data: [] } }; // page data: empty lists
  });
  vi.mocked(axiosInstance.post).mockReset();
  vi.mocked(onUnauthorized).mockReset();
});

function renderApp(path: string) {
  const router = createMemoryRouter(
    routes.map((r) => ({ ...r, element: <Suspense fallback={<p>Loading page</p>}>{r.element}</Suspense> })),
    { initialEntries: [path] }
  );
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
  return router;
}

const fillLogin = async (email: string, password: string) => {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
};
const clickLogin = () => fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

test('without a session every page leads to the login page', async () => {
  const router = renderApp('/analysis');

  expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/login');
  expect(screen.queryByText('Analysis')).not.toBeInTheDocument();
});

test('after logging in, the user returns to the page they asked for', async () => {
  vi.mocked(axiosInstance.post).mockImplementation(async () => {
    session = USERS.buyer;
    return { data: { data: USERS.buyer } };
  });
  const router = renderApp('/create-request');

  await fillLogin('buyer@test.example', 'a long password');
  clickLogin();

  await waitFor(() => expect(router.state.location.pathname).toBe('/create-request'));
  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/auth/login', {
    email: 'buyer@test.example',
    password: 'a long password',
  });
  expect(await screen.findByText('Bea Buyer', { exact: false })).toBeInTheDocument();
});

test('a failed login shows the server message and allows another try', async () => {
  let reject!: (e: unknown) => void;
  vi.mocked(axiosInstance.post).mockReturnValue(new Promise((_, r) => (reject = r)));
  renderApp('/login');

  await fillLogin('buyer@test.example', 'wrong');
  clickLogin();

  expect(await screen.findByRole('button', { name: 'Logging in…' })).toBeDisabled();
  await act(async () => reject({ response: { status: 401, data: { message: 'Email or password is incorrect' } } }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
  expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();
});

test('an evaluator sees only Analysis, and pages for buyers send them there', async () => {
  session = USERS.evaluator;
  const router = renderApp('/create-request');

  await waitFor(() => expect(router.state.location.pathname).toBe('/analysis'));
  expect(await screen.findByText('Eve Evaluator', { exact: false })).toBeInTheDocument();
  expect(screen.getByText('Analysis')).toBeInTheDocument();
  expect(screen.queryByText('Add Vendor')).not.toBeInTheDocument();
  expect(screen.queryByText('Create Request')).not.toBeInTheDocument();
});

test('logging out returns to the login page', async () => {
  session = USERS.buyer;
  vi.mocked(axiosInstance.post).mockResolvedValue({ data: {} });
  const router = renderApp('/analysis');

  fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));

  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/auth/logout');
  await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
});

test('a 401 from any API call (session expired) returns to the login page', async () => {
  session = USERS.buyer;
  const router = renderApp('/analysis');
  await screen.findByText('Bea Buyer', { exact: false });

  const handler = vi.mocked(onUnauthorized).mock.calls.find(([h]) => h)?.[0];
  act(() => handler!());

  await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
});
