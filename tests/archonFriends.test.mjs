import assert from 'node:assert/strict';
import test from 'node:test';
import { PROJECT_REF } from '../src/cloud/client.js';

// persistence.js reads the active scope on import. Load it inside the fixture.
const readFriends = async id => (await import('../src/launcher/friends.js')).readFriends(id);

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const active = 'hush.active-account.v1';
const session = `sb-${PROJECT_REF}-auth-token`;
const when = ms => new Date(Date.now() + ms).toISOString();
const empty = state => ({ state, friends: [], requests: 0, invites: 0 });

// Exercise the SDK with a fake transport. No browser storage or live account.
function fixture(t) {
  const saved = new Map([
    [active, owner],
    [session, JSON.stringify({ user: { id: owner }, access_token: 'mock', expires_at: Date.now()/1000 + 300 })],
  ]);
  const calls = [], writes = [];
  const mock = {
    saved, calls,
    user: () => ({ id: owner }),
    social: () => ({ friends: [], requests: [], invites: [] }),
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => saved.get(key) ?? null,
    setItem: key => writes.push(key), removeItem: key => writes.push(key),
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
    assert.deepEqual(writes, []);
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    const auth = new Headers(init.headers).get('authorization');
    calls.push([path, auth]);
    if (path === '/auth/v1/user') return Response.json(await mock.user());
    if (path === '/rest/v1/rpc/hush_social') return Response.json(await mock.social());
    return Response.json({}, { status: 403 });
  });
  return mock;
}

test('no account, missing or expired HUSH session or mismatched scope never contacts Supabase', async t => {
  const { saved, calls } = fixture(t);
  assert.deepEqual(await readFriends(undefined), empty('guest'));
  assert.deepEqual(await readFriends(null), empty('guest'));
  assert.deepEqual(await readFriends(other), empty('mismatch'));
  saved.set(active, other);
  assert.deepEqual(await readFriends(owner), empty('mismatch'));
  saved.set(active, owner);
  saved.set(session, JSON.stringify({ access_token: 'expired', expires_at: 1, user: { id: owner } }));
  assert.deepEqual(await readFriends(owner), empty('guest'));
  saved.delete(session);
  assert.deepEqual(await readFriends(owner), empty('guest'));
  assert.deepEqual(calls, []);
});

test('a different server identity stops the read before the social RPC', async t => {
  const mock = fixture(t);
  mock.user = () => ({ id: other });
  assert.deepEqual(await readFriends(owner), empty('mismatch'));
  assert.deepEqual(mock.calls, [['/auth/v1/user', 'Bearer mock']]);
});

test('read-only social snapshot expires presence, filters requests and omits private room details', async t => {
  const mock = fixture(t);
  mock.social = () => ({
    friends: [
      { id: 'a', display_name: 'A', handle: 'a', seen_at: when(-1000), state: 'lobby', room_code: 'secret' },
      { id: 'b', display_name: 'B', handle: 'b', seen_at: when(-90000), state: 'playing' },
    ],
    requests: [{ recipient_id: owner }, { recipient_id: other }],
    invites: [{ expires_at: when(5000) }, { expires_at: when(-5000) }],
  });
  assert.deepEqual(await readFriends(owner), {
    state: 'online', requests: 1, invites: 1,
    friends: [
      { id: 'a', name: 'A', handle: 'a', state: 'lobby' },
      { id: 'b', name: 'B', handle: 'b', state: 'offline' },
    ],
  });
  assert.deepEqual(mock.calls, [['/auth/v1/user', 'Bearer mock'], ['/rest/v1/rpc/hush_social', 'Bearer mock']]);
});

test('switches during authentication or while reading the list discard the old account', async t => {
  const mock = fixture(t);
  mock.user = () => { mock.saved.set(active, other); return { id: owner }; };
  assert.deepEqual(await readFriends(owner), empty('mismatch'));
  assert.equal(mock.calls.length, 1);
  mock.saved.set(active, owner);
  mock.user = () => ({ id: owner });
  mock.social = () => { mock.saved.delete(session); return { friends: [{}], requests: [], invites: [] }; };
  assert.deepEqual(await readFriends(owner), empty('mismatch'));
  assert.equal(mock.calls.length, 3);
});

test('Logify logout invalidates pending results even when HUSH stays signed in', async t => {
  const mock = fixture(t);
  mock.social = async () => {
    await readFriends(null);
    return { friends: [{}], requests: [], invites: [] };
  };
  assert.deepEqual(await readFriends(owner), empty('mismatch'));
});

test('a failed social read stays offline and does not replay an old snapshot', async t => {
  const mock = fixture(t);
  mock.social = () => null;
  assert.deepEqual(await readFriends(owner), empty('offline'));
});
