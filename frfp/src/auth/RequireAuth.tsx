import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import { useAuth } from './useAuth';
import { canOpen, homeFor } from './roles';

// Shows its children only to a logged-in user; everyone else goes to /login, which brings
// them back here afterwards.
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

// Shows a page only to roles allowed to open it; others are sent to their own start page.
export function RequirePage({ path, children }: { path: string; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  if (!canOpen(user, path)) return <Navigate to={homeFor(user)} replace />;
  return <>{children}</>;
}
