import { PROJECT_REF, SUPABASE_URL } from './client.js';

// HUSH receives only the short-lived bearer. Password and refresh stay at the
// provider. No setSession, session persistence or Supabase signOut on its behalf.
export async function connectLogify({ desk, auth, makeClient, signal, showCode, expired }) {
  if (!desk?.logify || SUPABASE_URL !== 'https://' + PROJECT_REF + '.supabase.co') throw Error('logify_missing');
  let credential, client, timer, closed = false;
  const active = () => {
    if (closed || signal.aborted) throw Error('logify_cancelled');
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    credential = null;
    signal.removeEventListener('abort', close);
    desk.logify('cancel').catch(() => {});
  };
  async function exchange(renew) {
    active();
    let response = await desk.logify(renew ? 'renew' : 'login');
    active();
    if (!renew && /^[A-F0-9]{6}$/.test(response?.code)) showCode(response.code);
    const deadline = Date.now() + (renew ? 32000 : 182000);
    while (response?.pending && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 400));
      active();
      response = await desk.logify('poll');
      active();
    }
    if (response?.pending) throw Error('logify_timeout');
    if (response?.error) throw Error('logify_' + response.error);
    if (!response?.access || !response.owner || (renew && response.owner !== credential?.owner) ||
        !Number.isSafeInteger(response.expiresAt) || response.expiresAt <= Date.now() + 5000) throw Error('logify_invalid');
    // Supabase must verify the bearer and return this exact owner. Neither
    // the profile nor the unverified JWT claims are sufficient for sign-in.
    const { data, error } = await auth.getUser(response.access);
    active();
    if (error || data?.user?.id !== response.owner) throw Error('logify_invalid');
    credential = response;
    return data.user;
  }
  const accessToken = async () => {
    active();
    if (Date.now() >= credential.expiresAt) throw Error('logify_expired');
    return credential.access;
  };
  function schedule() {
    timer = setTimeout(async () => {
      try {
        await exchange(true);
        await client.realtime?.setAuth(await accessToken());
        if (!closed) schedule();
      } catch {
        if (closed) return;
        // A closed provider or a network interruption must not interrupt a
        // game before the current bearer expires. Never refresh by ourselves.
        timer = setTimeout(() => { close(); expired(); }, Math.max(0, credential.expiresAt - Date.now()));
      }
    }, Math.max(1000, credential.expiresAt - Date.now() - 65000));
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    const user = await exchange(false);
    client = await makeClient(accessToken);
    active();
    schedule();
    return { client, user, close };
  } catch (e) { close(); throw e; }
}
