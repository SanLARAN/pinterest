import { PROJECT_REF, SUPABASE_KEY, SUPABASE_URL, deadlineFetch } from '../cloud/client.js';
import { isAccountScope } from '../core/persistence.js';

const empty = state => ({ state, friends: [], requests: 0, invites: 0 });
const presence = new Set(['online', 'lobby', 'playing']);
let client;
let revision = 0;

// HUSH runs in a different window. Its active account can change while Archon
// is hidden, so read the scope directly instead of using the in-memory scope.
function currentSession(owner) {
  if (!owner || !isAccountScope(owner)) return { state: 'guest' };
  try {
    const raw = JSON.parse(localStorage.getItem(`sb-${PROJECT_REF}-auth-token`));
    const session = raw?.currentSession ?? raw;
    if (typeof session?.access_token !== 'string' || !session.access_token || !(session.expires_at * 1000 > Date.now())) {
      return { state: 'guest' };
    }
    if (session.user?.id !== owner || localStorage.getItem('hush.active-account.v1') !== owner) {
      return { state: 'mismatch' };
    }
    return { token: session.access_token };
  } catch {
    return { state: 'guest' };
  }
}

async function reader() {
  if (!client) {
    const { createClient } = await import('@supabase/supabase-js');
    // Never let the launcher rotate the game's refresh token or touch its save.
    client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false, skipAutoInitialize: true },
      global: { fetch: deadlineFetch },
    });
  }
  return client;
}

export async function readFriends(logifyId) {
  const request = ++revision;
  const { token, state } = currentSession(logifyId);
  if (!token) return empty(state);
  const changed = () => request !== revision || currentSession(logifyId).token !== token;
  try {
    const api = await reader();
    if (changed()) return empty('mismatch');
    const auth = await api.auth.getUser(token);
    if (changed()) return empty('mismatch');
    if (auth.error) return empty(auth.error.status === 401 || auth.error.status === 403 ? 'guest' : 'offline');
    if (auth.data?.user?.id !== logifyId) return empty('mismatch');
    const { data, error } = await api.rpc('hush_social').setHeader('Authorization', `Bearer ${token}`);
    if (changed()) return empty('mismatch');
    if (error || !Array.isArray(data?.friends)) return empty('offline');
    const now = Date.now();
    const friends = data.friends.map(f => ({
      id: f.id, name: f.display_name, handle: f.handle,
      state: presence.has(f.state) && now - Date.parse(f.seen_at) < 90000 ? f.state : 'offline',
    }));
    return {
      state: 'online', friends,
      requests: data.requests.filter(r => r.recipient_id === logifyId).length,
      invites: data.invites.filter(i => Date.parse(i.expires_at) > now).length,
    };
  } catch {
    return empty(changed() ? 'mismatch' : 'offline');
  }
}
