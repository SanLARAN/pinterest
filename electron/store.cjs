'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

// Neither the renderer nor a release manifest gets to supply a URL or path.
const products = new Map([
  ['webify', { repo: 'Webify', asset: 'Webify-Setup.exe', magic: '4d5a' }],
  ['justify', { repo: 'Justify', asset: 'Justify-win64.zip', magic: '504b0304' }],
]);
const cdn = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const valid = meta => typeof meta?.version === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(meta.version) &&
  Number.isSafeInteger(meta.size) && meta.size > 0 && meta.size <= 1024 ** 3 &&
  typeof meta.sha === 'string' && /^[a-f0-9]{64}$/.test(meta.sha);
const nameFor = (p, meta) => p.asset.replace(p.repo, p.repo + '-' + meta.version);
const idle = id => ({ id, phase: 'idle', received: 0, total: 0, progress: 0, name: '', version: '', error: '' });
function fail(code) { throw new Error(code); }

// Follow only GitHub's HTTPS release-asset redirect. Both the API and the
// binary are streamed under a byte limit and a resettable inactivity timeout.
async function* bytes(fetch, url, signal, size) {
  const timer = new AbortController();
  const options = { signal: AbortSignal.any([signal, timer.signal]), redirect: 'manual',
    headers: { 'User-Agent': 'Archon', Accept: size ? 'application/octet-stream' : 'application/vnd.github+json' } };
  const timeout = setTimeout(() => timer.abort(), 30000);
  try {
    const get = async u => {
      try { return await fetch(u, options); } catch { fail('network'); }
    };
    let response = await get(url);
    if (size && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const target = URL.parse(response.headers.get('location'));
      if (!target || target.protocol !== 'https:' || target.port || target.username || target.password ||
          !cdn.has(target.hostname)) fail('release');
      response = await get(target.href);
    }
    const length = response.headers.get('content-length');
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      fail('network');
    }
    if (size && length !== null && Number(length) !== size) {
      await response.body.cancel();
      fail('integrity');
    }
    let count = 0;
    for await (const chunk of response.body) {
      timeout.refresh();
      count += chunk.length;
      if (count > (size || 512 * 1024)) fail(size ? 'integrity' : 'release');
      yield chunk;
    }
    if (size && count !== size) fail('integrity');
  } catch (e) {
    if (e.message === 'release' || e.message === 'integrity') throw e;
    fail('network');
  } finally { clearTimeout(timeout); }
}

async function latest(fetch, p, signal) {
  const parts = [];
  for await (const part of bytes(fetch, 'https://api.github.com/repos/SanLARAN/' + p.repo + '/releases/latest', signal)) parts.push(part);
  let release;
  try { release = JSON.parse(Buffer.concat(parts)); } catch { fail('release'); }
  const asset = Array.isArray(release?.assets) && release.assets.find(a => a?.name === p.asset);
  const tag = release?.tag_name;
  const meta = { version: typeof tag === 'string' && tag.startsWith('v') && tag.slice(1),
    size: asset?.size, sha: /^sha256:([a-f0-9]{64})$/.exec(asset?.digest)?.[1] };
  if (!valid(meta) || release.draft || release.prerelease) fail('release');
  const url = 'https://github.com/SanLARAN/' + p.repo + '/releases/download/' + tag + '/' + p.asset;
  if (asset.browser_download_url !== url) fail('release');
  return { meta, url };
}

function regular(file, meta) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size !== meta.size) fail('integrity');
    return true;
  } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

async function verify(file, meta, signal) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk);
  if (hash.digest('hex') !== meta.sha) fail('integrity');
}

function createStore({ app, shell, onState = () => {}, fetch = globalThis.fetch }) {
  const dir = path.join(app.getPath('downloads'), 'Archon');
  const receipt = id => path.join(app.getPath('userData'), 'archon-' + id + '.json');
  const entries = new Map();
  let disposed = false;
  function checkDir() {
    if (!fs.lstatSync(dir).isDirectory()) fail('storage'); // reject junctions and symlinks
  }
  function restore(id, p) {
    const entry = { state: idle(id) };
    try {
      const saved = fs.lstatSync(receipt(id));
      if (!saved.isFile() || saved.size > 1024) return entry;
      const meta = JSON.parse(fs.readFileSync(receipt(id), 'utf8'));
      if (!valid(meta)) return entry;
      checkDir();
      const name = nameFor(p, meta);
      if (regular(path.join(dir, name), meta)) {
        entry.meta = meta;
        Object.assign(entry.state, { phase: 'ready', name, version: meta.version, received: meta.size, total: meta.size, progress: 1 });
      }
    } catch { /* no saved download */ }
    return entry;
  }
  function publish(entry, changes) {
    const s = Object.assign(entry.state, changes);
    s.progress = s.total ? s.received / s.total : 0;
    if (!disposed) {
      try { onState({ ...s }); } catch { /* the renderer can reload during a transfer */ }
    }
  }
  async function run(entry, p, reveal, job) {
    const { id } = entry.state;
    const { signal } = job.controller;
    const { meta, url } = reveal ? { meta: entry.meta } : await latest(fetch, p, signal);
    signal.throwIfAborted();
    const name = nameFor(p, meta), file = path.join(dir, name);
    if (!reveal) fs.mkdirSync(dir, { recursive: true });
    else if (!fs.existsSync(dir)) fail('missing');
    checkDir();
    publish(entry, { name, version: meta.version, total: meta.size });
    if (regular(file, meta)) {
      publish(entry, { phase: 'verifying' });
      await verify(file, meta, signal);
    } else {
      if (reveal) fail('missing');
      publish(entry, { phase: 'downloading' });
      const hash = createHash('sha256');
      const part = path.join(dir, '.' + randomUUID() + '.part');
      const out = await fs.promises.open(part, 'wx', 0o600);
      job.part = part;
      let received = 0, last = 0, prefix = Buffer.alloc(0);
      try {
        signal.throwIfAborted();
        for await (const chunk of bytes(fetch, url, signal, meta.size)) {
          signal.throwIfAborted();
          if (prefix.length < 4) prefix = Buffer.concat([prefix, chunk.subarray(0, 4 - prefix.length)]);
          hash.update(chunk);
          await out.writeFile(chunk);
          received += chunk.length;
          if (Date.now() - last >= 100 || received === meta.size) {
            last = Date.now();
            publish(entry, { received });
          }
        }
      } finally { await out.close(); }
      publish(entry, { phase: 'verifying' });
      if (hash.digest('hex') !== meta.sha || !prefix.toString('hex').startsWith(p.magic)) fail('integrity');
      signal.throwIfAborted();
      checkDir();
      // Unlike a browser, Node's fetch does not add the Internet zone marker.
      // Preserve Windows' normal warning when the user opens a download later.
      if (process.platform === 'win32') {
        fs.writeFileSync(part + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n', { flag: 'wx' });
      }
      // Hard-link atomically, never replace an existing user file.
      try { fs.linkSync(part, file); } catch (e) {
        if (e.code !== 'EEXIST' || !regular(file, meta)) throw e;
        await verify(file, meta, signal);
      }
    }
    signal.throwIfAborted();
    if (reveal) shell.showItemInFolder(file);
    else {
      entry.meta = meta;
      const tmp = receipt(id) + '.' + randomUUID();
      try {
        fs.writeFileSync(tmp, JSON.stringify(meta), { flag: 'wx', mode: 0o600 });
        fs.renameSync(tmp, receipt(id));
      } catch { try { fs.unlinkSync(tmp); } catch { /* optional receipt */ } }
    }
    return { phase: 'ready', received: meta.size };
  }
  async function action(command, id) {
    const p = products.get(id);
    if (disposed || !p || !['state', 'download', 'retry', 'cancel', 'reveal'].includes(command)) return null;
    if (!entries.has(id)) entries.set(id, restore(id, p));
    const entry = entries.get(id);
    if (command === 'cancel' && entry.job) {
      entry.job.controller.abort();
      await entry.job.done;
    } else if (command !== 'state' && command !== 'cancel' && !entry.job) {
      const reveal = command === 'reveal';
      if (reveal && (!entry.meta || entry.state.phase !== 'ready')) return { ...entry.state };
      const job = entry.job = { controller: new AbortController() };
      publish(entry, reveal ? { phase: 'verifying' } : { ...idle(id), phase: 'checking' });
      job.done = run(entry, p, reveal, job).catch(e => job.controller.signal.aborted
        ? { phase: 'cancelled' }
        : { phase: 'error', error: ['integrity', 'network', 'release', 'missing'].includes(e.message) ? e.message : 'storage' }
      ).then(result => {
        if (job.part) { try { fs.unlinkSync(job.part); } catch { /* closing */ } }
        entry.job = null;
        publish(entry, result);
      });
    }
    return { ...entry.state };
  }
  function dispose() {
    disposed = true;
    for (const { job } of entries.values()) {
      job?.controller.abort();
      if (job?.part) { try { fs.unlinkSync(job.part); } catch { /* closing */ } }
    }
  }
  return { action, dispose };
}

module.exports = { createStore };
