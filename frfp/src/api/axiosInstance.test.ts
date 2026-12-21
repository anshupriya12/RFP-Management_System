import type { AxiosAdapter } from 'axios';
import { afterEach, expect, test, vi } from 'vitest';
import axiosInstance, { onUnauthorized } from './axiosInstance';

const respond = (status: number): AxiosAdapter => async (config) => {
  if (status < 400) return { data: {}, status, statusText: '', headers: {}, config };
  throw Object.assign(new Error(`Request failed with status code ${status}`), {
    config,
    response: { status, data: {}, statusText: '', headers: {}, config },
  });
};

afterEach(() => onUnauthorized(null));

test('sends the session cookie and the header the API requires on writes', async () => {
  let sent: any;
  axiosInstance.defaults.adapter = async (config) => {
    sent = config;
    return respond(200)(config);
  };

  await axiosInstance.post('/api/v1/send-email', {});

  expect(sent.withCredentials).toBe(true);
  expect(sent.headers['X-Requested-With']).toBe('XMLHttpRequest');
});

test('a 401 from an API call reports the expired session; login and "who am I" do not', async () => {
  const handler = vi.fn();
  onUnauthorized(handler);
  axiosInstance.defaults.adapter = respond(401);

  await expect(axiosInstance.get('/api/v1/get-procurements')).rejects.toThrow();
  expect(handler).toHaveBeenCalledTimes(1);

  await expect(axiosInstance.post('/api/v1/auth/login', {})).rejects.toThrow();
  await expect(axiosInstance.get('/api/v1/auth/me')).rejects.toThrow();
  expect(handler).toHaveBeenCalledTimes(1);
});

test('other errors do not log the user out', async () => {
  const handler = vi.fn();
  onUnauthorized(handler);
  axiosInstance.defaults.adapter = respond(403);

  await expect(axiosInstance.get('/api/v1/users')).rejects.toThrow();
  expect(handler).not.toHaveBeenCalled();
});
