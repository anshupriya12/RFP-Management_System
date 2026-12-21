import axios from 'axios';

const BASE_URL = import.meta.env.VITE_BASE_URL;

const axiosInstance = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // send the session cookie
  headers: {
    'Content-Type': 'application/json',
    // Required by the API on every POST/PATCH (protection against cross-site requests).
    'X-Requested-With': 'XMLHttpRequest',
  },
});

// Called when the API answers 401 (session expired, logged out elsewhere, or deactivated).
// AuthProvider registers a handler that clears the user, which sends them to the login page.
let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

axiosInstance.interceptors.response.use(undefined, (error) => {
  const url: string = error.config?.url ?? '';
  // A failed login or the initial "who am I" check are handled by the login flow itself.
  if (error.response?.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/me')) {
    unauthorizedHandler?.();
  }
  return Promise.reject(error);
});

export default axiosInstance;
