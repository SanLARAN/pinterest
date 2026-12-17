'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

// Keep paths in the main process. The renderer can only select an existing
// library id. The native picker is the sole source of new launch targets.
function executable(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) ||
      !/\.exe$/i.test(file) || /[\u0000-\u001f"]/u.test(file)) return false;
  return process.platform !== 'win32' || /^[a-z]:\\[^:]+$/i.test(file);
}
function target(file) {
  if (!executable(file) || !fs.lstatSync(file).isFile()) return null;
  const resolved = fs.realpathSync.native(file);
  if (!executable(resolved)) return null;
  const fd = fs.openSync(resolved, 'r');
  const header = Buffer.alloc(2);
  try { fs.readSync(fd, header, 0, 2, 0); } finally { fs.closeSync(fd); }
  return header.toString('ascii') === 'MZ' ? resolved : null;
}
function start(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [], { cwd: path.dirname(file), detached: true, shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function createLibrary({ app, safeStorage, dialog, platform = process.platform, launch = start }) {
  const store = path.join(app.getPath('userData'), 'archon-library.bin');
  let entries = [], busy = false, fault = '';
  const icons = new Map();
  try {
    if (!fs.lstatSync(store).isFile()) throw Error();
    const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(store)));
    if (saved.source !== 'archon-library-1' || !Array.isArray(saved.games) ||
        !saved.games.every(g => typeof g?.id === 'string' && executable(g.file))) throw Error();
    entries = saved.games;
  } catch (e) { if (e.code !== 'ENOENT') fault = 'storage'; }

  function save(next) {
    const temp = store + '.' + randomUUID();
    try {
      if (!safeStorage.isEncryptionAvailable()) return 'storage';
      const sealed = safeStorage.encryptString(JSON.stringify({ source: 'archon-library-1', games: next }));
      fs.mkdirSync(path.dirname(store), { recursive: true });
      fs.writeFileSync(temp, sealed, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, store);
      entries = next;
    } catch {
      try { fs.unlinkSync(temp); } catch { /* nothing written */ }
      return 'storage';
    }
  }
  async function display({ id, file }) {
    if (!icons.has(id)) {
      try {
        const icon = await app.getFileIcon(file, { size: 'normal' });
        icons.set(id, icon.isEmpty() ? '' : icon.toDataURL());
      } catch { icons.set(id, ''); }
    }
    const name = path.parse(file).name.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 96);
    return { id, name, icon: icons.get(id) };
  }
  async function mutate(command, id, owner) {
    if (command === 'add') {
      const choice = await dialog.showOpenDialog(owner, {
        properties: ['openFile', 'dontAddToRecent'],
        filters: [{ name: 'Windows', extensions: ['exe'] }],
      });
      if (choice.canceled || owner.isDestroyed()) return;
      const file = target(choice.filePaths[0]);
      if (!file || file.toLowerCase() === process.execPath.toLowerCase()) return 'invalid';
      if (entries.some(g => g.file.toLowerCase() === file.toLowerCase())) return;
      return save([...entries, { id: randomUUID(), file }]);
    }
    const entry = entries.find(g => g.id === id);
    if (!entry) return 'missing';
    if (command === 'remove') {
      icons.delete(id);
      return save(entries.filter(g => g !== entry));
    }
    if (command !== 'play') return 'invalid';
    // Reject links or redirected directories substituted after selection.
    const file = target(entry.file);
    if (!file || file.toLowerCase() !== entry.file.toLowerCase()) return 'invalid';
    await launch(file);
  }
  async function action(command, id, owner) {
    let error = fault;
    if (platform !== 'win32') error = 'unavailable';
    if (!error && command !== 'list') {
      if (busy) error = 'busy';
      else {
        busy = true;
        try { error = await mutate(command, id, owner); }
        catch (e) { error = e.code === 'ENOENT' ? 'missing' : 'unavailable'; }
        finally { busy = false; }
      }
    }
    const games = await Promise.all(entries.map(display));
    return error ? { games, error } : { games };
  }
  return { action };
}
module.exports = { createLibrary };
