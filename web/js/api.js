import { apiUrl } from './config.js';
import * as auth from './auth.js';

/** Calls the server. Throws an Error with a `code` and a message that can be shown to people. */
export async function api(action, data = {}, retried = false) {
  const token = await auth.token(retried);
  let reply;
  try {
    // Plain text avoids a CORS preflight, which Apps Script cannot answer.
    const res = await fetch(apiUrl, { method: 'POST', body: JSON.stringify({ ...data, action, token }) });
    reply = await res.json();
  } catch {
    throw Object.assign(new Error(navigator.onLine ? 'Could not reach the server. Try again.' : 'No internet connection.'),
      { code: 'NETWORK' });
  }
  if (reply.ok) return reply.data;
  if (reply.code === 'AUTH' && !retried) return api(action, data, true);
  throw Object.assign(new Error(reply.error), { code: reply.code });
}
