// The message to show for a failed API call: the server's own message when it sent one
// (they are written for users, see Brfp/src/middleware/errorHandler.js), otherwise `fallback`.
export function errorMessage(err: unknown, fallback: string): string {
  const message = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof message === 'string' && message.trim() ? message : fallback;
}
