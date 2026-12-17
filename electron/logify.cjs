'use strict';

// Logify 1.0.1 supports a one-shot transfer of a public profile to another
// desktop app. The profile belongs to Archon's local UI. It is never proof
// for a server operation, an in-game account, a purchase or a cloud save.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { spawn } = require('node:child_process');
const generateKeyPair = promisify(crypto.generateKeyPair);
const WAIT_MS = 180000;
const MAX_FILE = 16 * 1024 * 1024;
const UUID = /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function readFile(file, limit = MAX_FILE) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error('invalid');
  return fs.readFileSync(file);
}

function installed(app, local, capability = 'logify-profile') {
  // Only known installations, never a path from the renderer, argv or cwd.
  const documents = app.getPath('documents');
  const sibling = app.isPackaged && path.join(path.dirname(process.env.PORTABLE_EXECUTABLE_FILE || process.execPath), 'Logify');
  for (const dir of [
    sibling,
    path.join(documents, 'ChatGPT', 'Тише — Magnum Opus', 'Archon', 'Logify'),
    path.join(local, 'Programs', 'Logify'),
    path.join(local, 'Programs', 'Justify', 'Logify'),
    path.join(documents, 'Justify', 'Logify'),
  ]) {
    if (!dir) continue;
    try {
      const exe = path.join(dir, 'Logify.exe');
      if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(exe).isFile()) continue;
      const project = path.join(dir, 'resources', 'app');
      const meta = JSON.parse(readFile(path.join(project, 'package.json'), 64 * 1024));
      if (meta.name !== 'logify' || meta.main !== 'index.js') continue;
      if (readFile(path.join(project, 'index.js'), 1024 * 1024).includes(capability)) return exe;
    } catch { /* missing, incompatible, or still installing */ }
  }
  return null;
}

function openLogify(exe, nonce) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['--logify-profile=' + nonce], {
      cwd: path.dirname(exe), detached: true, stdio: 'ignore', shell: false,
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function portrait(photo) {
  // Logify exports a cropped JPEG or a GIF/MP4 of at most 8 MiB.
  if (typeof photo !== 'string' || photo.length > 11184840 ||
      !/^data:(image\/(jpeg|gif)|video\/mp4);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)) return '';
  const start = photo.indexOf(',') + 1;
  const bytes = Buffer.from(photo.slice(start, start + 16), 'base64');
  if (photo.startsWith('data:image/jpeg;')) return bytes.toString('hex', 0, 3) === 'ffd8ff' ? photo : '';
  if (photo.startsWith('data:video/mp4;')) return bytes.toString('ascii', 4, 8) === 'ftyp' ? photo : '';
  return bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) &&
    bytes.readUInt16LE(6) * bytes.readUInt16LE(8) <= 4194304 ? photo : '';
}

function profile(user) {
  if (typeof user?.id !== 'string' || !UUID.test(user.id)) throw Error('invalid');
  const label = s => typeof s === 'string'
    ? s.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 40) : '';
  const handle = label(user.handle);
  return { id: user.id, name: label(user.name) || handle || 'Logify', handle, photo: portrait(user.photo) };
}

function openEnvelope(request, reply, now, kind) {
  const decode = (value, size) => {
    if (typeof value !== 'string') throw Error('invalid');
    const bytes = Buffer.from(value, 'base64');
    if (size && bytes.length !== size) throw Error('invalid');
    return bytes;
  };
  const key = crypto.privateDecrypt({ key: request.privateKey, oaepHash: 'sha256' }, decode(reply.key, 256));
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, decode(reply.iv, 12));
  cipher.setAuthTag(decode(reply.tag, 16));
  const payload = JSON.parse(Buffer.concat([cipher.update(decode(reply.body)), cipher.final()]));
  if (payload.kind !== kind || payload.nonce !== request.nonce ||
      !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= now ||
      payload.expiresAt > now + 60000) throw Error('invalid');
  return payload;
}

function createLogify({ app, safeStorage, platform = process.platform,
  localAppData = process.env.LOCALAPPDATA, launch = openLogify, now = Date.now }) {
  const supported = platform === 'win32' && !!localAppData && path.isAbsolute(localAppData);
  const cache = path.join(app.getPath('userData'), 'archon-profile.bin');
  let user = null, pending = null, error = '', disposed = false;
  if (supported) {
    try {
      const saved = JSON.parse(safeStorage.decryptString(readFile(cache)));
      if (saved.source !== 'archon-logify-1') throw Error('invalid');
      user = profile(saved.user);
    } catch (e) {
      if (e.code !== 'ENOENT') error = 'storage';
    }
  }

  function finish(reason = '') {
    error = reason;
    if (!pending) return;
    clearTimeout(pending.timer);
    if (pending.written) {
      // Remove only this exchange, never Logify's account files.
      for (const file of [pending.request, pending.reply]) {
        try { fs.unlinkSync(file); } catch { /* not written yet or already gone */ }
      }
    }
    pending = null;
  }

  function receive() {
    const req = pending;
    if (!req?.written) return;
    if (now() >= req.deadline) return finish('timeout');
    let reply, next;
    try {
      reply = JSON.parse(readFile(req.reply));
      if (reply.error) return finish(reply.error === 'denied' ? 'denied' : 'unavailable');
      next = profile(openEnvelope(req, reply, now(), 'profile').user);
    } catch (e) {
      if (e.code !== 'ENOENT') finish('invalid');
      return;
    }
    const temp = cache + '.' + req.nonce;
    try {
      const sealed = safeStorage.encryptString(JSON.stringify({ source: 'archon-logify-1', user: next }));
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(temp, sealed, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, cache);
      user = next;
      finish();
    } catch {
      try { fs.unlinkSync(temp); } catch { /* no temporary file */ }
      finish('storage');
    }
  }

  async function begin(exe) {
    if (pending) return;
    if (!exe) return finish('missing');
    if (!safeStorage.isEncryptionAvailable()) return finish('storage');
    const req = pending = { code: '' };
    error = '';
    try {
      const { publicKey, privateKey } = await generateKeyPair('rsa', { modulusLength: 2048 });
      if (pending !== req) return; // closed, cancelled or signed out during key generation
      const dir = path.join(localAppData, 'Logify');
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.lstatSync(dir).isDirectory()) return finish('storage');
      const key = publicKey.export({ type: 'spki', format: 'pem' });
      const nonce = crypto.randomBytes(16).toString('hex');
      Object.assign(req, {
        privateKey, nonce, deadline: now() + WAIT_MS,
        code: crypto.createHash('sha256').update(key).digest('hex').slice(0, 6).toUpperCase(),
        request: path.join(dir, nonce + '.request'), reply: path.join(dir, nonce + '.reply'),
      });
      fs.writeFileSync(req.request, JSON.stringify({ key, app: 'Archon', time: now() }),
        { mode: 0o600, flag: 'wx' });
      req.written = true;
      req.timer = setTimeout(() => { if (pending === req) finish('timeout'); }, WAIT_MS);
      req.timer.unref();
      await launch(exe, nonce);
    } catch {
      if (pending === req) finish(req.written ? 'unavailable' : 'storage');
    }
  }

  // The launcher polls 'state' while the consent dialog is open in Logify.
  // No command accepts a path, URL, token or account identifier.
  async function action(command = 'state') {
    if (disposed) return null;
    const exe = supported && (pending ? true : installed(app, localAppData));
    if (command === 'login') await begin(exe);
    else if (command === 'state') receive();
    else if (command === 'cancel') finish();
    else if (command === 'logout') {
      finish();
      try { fs.unlinkSync(cache); }
      catch (e) { if (e.code !== 'ENOENT') error = 'storage'; }
      if (!error) user = null;
    } else return null;
    if (disposed) return null;
    return { available: !!exe, pending: !!pending, code: pending?.code || '', user, error };
  }
  return { action, dispose() { disposed = true; finish(); user = null; } };
}

module.exports = { createLogify, installed, openEnvelope, readFile };
