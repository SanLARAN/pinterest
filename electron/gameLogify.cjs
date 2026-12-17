'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { spawn } = require('node:child_process');
const { installed, openEnvelope, readFile } = require('./logify.cjs');
const keyPair = promisify(crypto.generateKeyPair);

function start(exe, nonce, renew) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [(renew ? '--hush-renew=' : '--hush-connect=') + nonce],
      { cwd: path.dirname(exe), detached: true, shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// Separate from Archon's public profile. Only this game window holds the
// private key, never persisted. Every request (also renewal) has a fresh nonce.
function createGameLogify({ app, local = process.env.LOCALAPPDATA,
  platform = process.platform, launch = start, now = Date.now }) {
  let grant, pending, error;
  const dir = local && path.isAbsolute(local) && path.join(local, 'Logify');
  function finish(reason) {
    error = reason;
    if (!pending) return;
    clearTimeout(pending.timer);
    if (pending.written) for (const f of [pending.request, pending.reply]) {
      try { fs.unlinkSync(f); } catch { /* already consumed or no reply */ }
    }
    pending = null;
  }
  function reset() { grant = null; finish('cancelled'); }
  function state() {
    return pending ? { pending: true, code: pending.code } : { error: error || 'cancelled' };
  }
  async function begin(renew) {
    if (pending) return state();
    if (renew && !grant) return { error: 'denied' };
    if (!renew) grant = null;
    const exe = platform === 'win32' && dir && installed(app, local, 'hush-connect');
    if (!exe) return { error: 'missing' };
    const q = pending = {};
    try {
      const pair = renew ? grant : await keyPair('rsa', { modulusLength: 2048 });
      if (pending !== q) return { error: 'cancelled' };
      const key = pair.publicKey.export({ type: 'spki', format: 'pem' });
      const nonce = crypto.randomBytes(16).toString('hex');
      Object.assign(q, pair, { nonce, request: path.join(dir, nonce + '.request'),
        reply: path.join(dir, nonce + '.reply'), deadline: now() + (renew ? 30000 : 180000),
        code: crypto.createHash('sha256').update(key).digest('hex').slice(0, 6).toUpperCase() });
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.lstatSync(dir).isDirectory()) throw Error();
      fs.writeFileSync(q.request, JSON.stringify({ key, kind: 'hush', time: now() }), { flag: 'wx', mode: 0o600 });
      q.written = true;
      q.timer = setTimeout(() => { if (pending === q) finish('timeout'); }, q.deadline - now());
      q.timer.unref();
      await launch(exe, nonce, renew);
    } catch { if (pending === q) finish('unavailable'); }
    return pending && pending !== q ? { error: 'cancelled' } : state();
  }
  function poll() {
    const q = pending;
    if (!q?.written) return state();
    if (now() >= q.deadline) finish('timeout');
    else try {
      const envelope = JSON.parse(readFile(q.reply, 64 * 1024));
      if (envelope.error) finish(envelope.error === 'denied' ? 'denied' : 'unavailable');
      else {
        const { owner, access } = openEnvelope(q, envelope, now(), 'hush');
        if (typeof owner !== 'string' || (q.owner && owner !== q.owner) ||
            typeof access !== 'string' || access.length > 32768 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(access)) throw Error();
        const { sub, exp, iss, role } = JSON.parse(Buffer.from(access.split('.')[1], 'base64url'));
        if (sub !== owner || role !== 'authenticated' || iss !== 'https://ppylutuhhmvhgqqqnldm.supabase.co/auth/v1' ||
            !Number.isSafeInteger(exp) || exp * 1000 <= now() + 10000) throw Error();
        // Claims are format checks only. The game verifies the token via
        // Supabase auth.getUser before accepting the user or loading any save.
        grant = { publicKey: q.publicKey, privateKey: q.privateKey, owner };
        finish();
        return { owner, access, expiresAt: exp * 1000 };
      }
    } catch (e) { if (e.code !== 'ENOENT') finish('invalid'); }
    return state();
  }
  function action(cmd) {
    if (cmd === 'login' || cmd === 'renew') return begin(cmd === 'renew');
    if (cmd === 'poll') return poll();
    if (cmd === 'cancel') reset();
    return null;
  }
  return { action, reset };
}

function wireGameLogify({ app, ipcMain, fromGame, devUrl = '' }) {
  let owner, bridge;
  const base = devUrl.replace(/\/$/, '') || 'hush://app';
  ipcMain.handle('hush:game:logify', (event, cmd) => {
    const sender = event.sender;
    if (!fromGame(event) || event.senderFrame !== sender.mainFrame) return null;
    const url = event.senderFrame?.url?.split(/[?#]/)[0];
    if (url !== base + '/index.html' && !(devUrl && url === base + '/')) return null;
    if (owner !== sender) {
      bridge?.reset();
      owner = sender;
      bridge = createGameLogify({ app });
      const bound = bridge;
      sender.on('did-start-navigation', (_event, details) => { if (!details.isSameDocument) bound.reset(); });
      sender.once('destroyed', () => { bound.reset(); if (owner === sender) { owner = bridge = null; } });
    }
    return bridge.action(cmd);
  });
}
module.exports = { createGameLogify, wireGameLogify };
