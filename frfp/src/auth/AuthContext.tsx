import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import axiosInstance, { onUnauthorized } from '../api/axiosInstance';
import type { User } from './roles';
import { AuthContext } from './useAuth';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    axiosInstance
      .get('/api/v1/auth/me')
      .then((res) => active && setUser(res.data.data))
      .catch(() => active && setUser(null))
      .finally(() => active && setLoading(false));

    onUnauthorized(() => setUser(null));
    return () => {
      active = false;
      onUnauthorized(null);
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await axiosInstance.post('/api/v1/auth/login', { email, password });
    setUser(res.data.data);
    return res.data.data as User;
  }, []);

  const logout = useCallback(async () => {
    try {
      await axiosInstance.post('/api/v1/auth/logout');
    } finally {
      setUser(null); // logged out locally even if the request failed
    }
  }, []);

  const value = useMemo(() => ({ user, loading, login, logout }), [user, loading, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
