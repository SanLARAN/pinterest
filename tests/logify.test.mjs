import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLogify } from '../electron/logify.cjs';
import { createGameLogify, wireGameLogify } from '../electron/gameLogify.cjs';
import createHushGrant from '../tools/logify/hush-grant.cjs';

const user = {
  id: '108f63c9-7df7-4869-9194-237384515173', name: 'Пилот', handle: 'pilot',
  photo: 'data:image/jpeg;base64,/9j/2Q==',
};

// Simulate the documented Logify profile envelope without starting any app.
function seal(publicKey, data) {
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return {
    key: crypto.publicEncrypt({ key: publicKey, oaepHash: 'sha256' }, key).toString('base64'),
    body: encrypted.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
  };
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archon-logify-'));
  const local = path.join(root, 'local');
  const wire = path.join(local, 'Logify');
  const cache = path.join(root, 'userData', 'archon-profile.bin');
  const exe = path.join(root, 'documents', 'Justify', 'Logify', 'Logify.exe');
  const appDir = path.join(path.dirname(exe), 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(exe, '');
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'logify', main: 'index.js' }));
  fs.writeFileSync(path.join(appDir, 'index.js'), 'logify-profile');
  const app = { getPath: key => path.join(root, key) };
  const vault = new Map(), events = [];
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const key = crypto.randomUUID();
      vault.set(key, value);
      return Buffer.from(key);
    },
    decryptString(bytes) {
      if (!vault.has(bytes.toString())) throw Error('different user');
      return vault.get(bytes.toString());
    },
  };
  let time = Date.now();
  function instance(overrides = {}) {
    const client = createLogify({
      app, safeStorage, platform: 'win32', localAppData: local, now: () => time,
      launch: async (target, nonce) => {
        const request = JSON.parse(fs.readFileSync(path.join(wire, nonce + '.request')));
        events.push({
          target, nonce, request,
          reply(body) { fs.writeFileSync(path.join(wire, nonce + '.reply'), JSON.stringify(body)); },
          accept(properties = {}) {
            this.reply(seal(request.key, { nonce, user, expiresAt: time + 60000, kind: 'profile', ...properties }));
          },
        });
      },
      ...overrides,
    });
    t.after(() => client.dispose());
    return client;
  }
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  return { instance, events, exe, wire, cache, vault, appDir, app, local, tick: ms => { time += ms; } };
}

test('HUSH has its own consent, sealed reply and renewable in-memory key, isolated from the launcher', async t => {
  const { app, local, wire, appDir, cache, exe } = fixture(t);
  const claims = { sub: user.id, exp: Math.floor(Date.now()/1000)+3600, role: 'authenticated',
    iss: 'https://ppylutuhhmvhgqqqnldm.supabase.co/auth/v1' };
  const access = 'test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fake';
  const provider = createHushGrant({
    wire: {
      read: name => JSON.parse(fs.readFileSync(path.join(wire, name))),
      write: (name, value) => fs.writeFileSync(path.join(wire, name), JSON.stringify(value)),
      fingerprint: key => crypto.createHash('sha256').update(key).digest('hex'),
      seal,
    },
    current: () => ({ user, access, refresh: 'stays-in-logify' }),
    check: async id => assert.equal(id, user.id), token: async () => access,
  });
  let accept = false, prompts = 0, shownCode;
  const bridge = createGameLogify({ app, local, platform: 'win32',
    launch: async (target, nonce, renew) => {
      assert.equal(target, exe);
      try {
        await provider.connect(nonce, renew, async code => { prompts++; shownCode = code; return accept; });
      } catch (e) {
        assert.equal(e.message, 'denied');
        fs.writeFileSync(path.join(wire, nonce + '.reply'), JSON.stringify({ error: 'denied' }));
      }
    },
  });
  t.after(() => bridge.reset());
  assert.equal((await bridge.action('login')).error, 'missing', 'profile-only provider is unsupported');
  fs.writeFileSync(path.join(appDir, 'index.js'), 'logify-profile|hush-connect');
  assert.equal((await bridge.action('login')).code, shownCode);
  assert.equal(bridge.action('poll').error, 'denied');
  assert.equal((await bridge.action('renew')).error, 'denied');
  accept = true;
  const login = await bridge.action('login');
  assert.equal(login.code, shownCode);
  const expected = { owner: user.id, access, expiresAt: claims.exp*1000 };
  assert.deepEqual(bridge.action('poll'), expected);
  assert.equal(bridge.action('poll').access, undefined, 'cannot consume a reply twice');
  assert.equal((await bridge.action('renew')).code, login.code);
  assert.deepEqual(bridge.action('poll'), expected);
  assert.equal(prompts, 2);
  provider.revoke();
  await bridge.action('renew');
  assert.equal(bridge.action('poll').error, 'denied');
  assert.deepEqual(fs.readdirSync(wire), []);
  assert.equal(fs.existsSync(cache), false);
  bridge.action('cancel');
  assert.equal((await bridge.action('renew')).error, 'denied');
});

test('HUSH rejects launcher, remote pages and subframes before opening Logify', () => {
  let call;
  const sender = { mainFrame: { url: 'hush://app/launcher.html' } };
  wireGameLogify({ app: {}, fromGame: e => e.sender === sender,
    ipcMain: { handle: (name, fn) => { assert.equal(name, 'hush:game:logify'); call = fn; } } });
  const event = { sender, senderFrame: sender.mainFrame };
  assert.equal(call(event, 'login'), null);
  event.senderFrame.url = 'https://other.invalid/index.html';
  assert.equal(call(event, 'login'), null);
  event.senderFrame.url = 'hush://app/index.html';
  assert.equal(call({ ...event, senderFrame: { ...sender.mainFrame } }, 'login'), null);
  assert.equal(call({ ...event, sender: {} }, 'login'), null);
});

test('Archon requests a profile once, displays the same code, then restores only public fields', async t => {
  const { instance, events, wire, cache, vault, exe } = fixture(t);
  const client = instance();
  assert.deepEqual(await client.action(), { available: true, user: null, pending: false, code: '', error: '' });
  const login = await client.action('login');
  assert.ok(login.pending && !login.user);
  const event = events[0];
  assert.equal(event.target, exe);
  assert.match(event.nonce, /^[0-9a-f]{32}$/);
  assert.equal(event.request.app, 'Archon');
  assert.deepEqual(Object.keys(event.request).sort(), ['app', 'key', 'time']);
  assert.equal(login.code, crypto.createHash('sha256').update(event.request.key).digest('hex').slice(0, 6).toUpperCase());
  assert.equal((await client.action('login')).code, login.code);
  assert.equal(events.length, 1);
  event.accept({ user: { ...user, email: 'not-for-ui', access: 'not-for-ui' }, refresh: 'not-for-ui' });
  const expected = { available: true, user, pending: false, code: '', error: '' };
  assert.deepEqual(await client.action('state'), expected);
  assert.deepEqual(fs.readdirSync(wire), []);
  assert.doesNotMatch(fs.readFileSync(cache, 'utf8'), /pilot|not-for-ui/);
  assert.doesNotMatch([...vault.values()][0], /not-for-ui/);
  client.dispose();
  assert.equal(await client.action(), null);
  const restored = instance();
  assert.deepEqual(await restored.action('state'), expected);
  assert.equal((await restored.action('logout')).user, null);
  assert.ok(!fs.existsSync(cache));
  assert.equal((await instance().action('state')).user, null);
});

test('foreign, expired, malformed and tampered replies cannot switch the local profile', async t => {
  const { instance, events, wire, cache } = fixture(t);
  const client = instance();
  for (const bad of [
    { kind: 'session' }, { nonce: '0'.repeat(32) }, { expiresAt: 0 },
    { expiresAt: Number.MAX_SAFE_INTEGER }, { user: { ...user, id: 'not-an-id' } },
  ]) {
    await client.action('login');
    events.at(-1).accept(bad);
    assert.equal((await client.action()).error, 'invalid');
  }
  await client.action('login');
  const last = events.at(-1);
  const bad = seal(last.request.key, { nonce: last.nonce, kind: 'profile', user, expiresAt: Date.now() + 20000 });
  last.reply({ ...bad, tag: Buffer.alloc(16).toString('base64') });
  assert.equal((await client.action()).error, 'invalid');
  await client.action('login');
  events.at(-1).reply({ key: {} });
  assert.equal((await client.action()).error, 'invalid');
  assert.equal((await client.action()).user, null);
  assert.deepEqual(fs.readdirSync(wire), []);
  assert.ok(!fs.existsSync(cache));
});

test('timeout, interrupted login, denial and logout clean up only the Archon exchange', async t => {
  const { instance, events, tick, wire, cache } = fixture(t);
  const client = instance();
  const started = client.action('login');
  await client.action('cancel');
  assert.ok(!(await started).pending);
  assert.ok(!events.length);
  await client.action('login');
  fs.writeFileSync(path.join(wire, 'unrelated.request'), 'unrelated');
  events.at(-1).reply({ error: 'denied' });
  assert.equal((await client.action('state')).error, 'denied');
  await client.action('login');
  tick(180001);
  assert.equal((await client.action('state')).error, 'timeout');
  await client.action('login');
  events.at(-1).accept();
  await client.action('logout');
  assert.equal((await client.action()).user, null);
  await client.action('login');
  client.dispose();
  assert.deepEqual(fs.readdirSync(wire), ['unrelated.request']);
  assert.ok(!fs.existsSync(cache));
});

test('no executable or cleartext fallback, and no caller-provided command or external avatar', async t => {
  const { instance, events, wire, cache, appDir } = fixture(t);
  assert.equal((await instance({ platform: 'linux' }).action('login')).error, 'missing');
  assert.equal((await instance({ safeStorage: { isEncryptionAvailable: () => false } }).action('login')).error, 'storage');
  assert.equal(await instance().action({ launch: 'another-program' }), null);
  assert.equal(events.length, 0);
  const failed = instance({ launch: async () => { throw Error('internal detail'); } });
  assert.equal((await failed.action('login')).error, 'unavailable');
  assert.deepEqual(fs.readdirSync(wire), []);
  const client = instance();
  await client.action('login');
  events.at(-1).accept({ user: { ...user, name: ' \u202eПилот\u0000 ', photo: 'https://example.test/a.jpg' } });
  assert.deepEqual((await client.action('state')).user, { ...user, photo: '' });
  fs.writeFileSync(cache, 'corrupt');
  assert.equal((await instance().action()).error, 'storage');
  fs.writeFileSync(path.join(appDir, 'index.js'), 'unsupported version');
  assert.equal((await instance().action('login')).error, 'missing');
});
