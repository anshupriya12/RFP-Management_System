import { createContext, useContext } from 'react';
import type { User } from './roles';

export interface AuthState {
  user: User | null;
  loading: boolean; // true until we know whether a session exists
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
