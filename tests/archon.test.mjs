import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path, { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { createLibrary } from '../electron/library.cjs';
import { mimeType, isLauncherPage } from '../electron/serve.cjs';
import { Updater } from '../electron/updater.cjs';
import content from '../electron/content.cjs';
import pak from '../electron/pak.cjs';

function scratch(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'archon-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixture(t) {
  const dir = scratch(t);
  const file = join(dir, 'Night Shift.exe');
  fs.writeFileSync(file, 'MZ fake test header');
  const launches = [];
  const owner = { isDestroyed: () => false };
  const options = {
    platform: 'win32',
    app: {
      getPath: key => { assert.equal(key, 'userData'); return dir; },
      getFileIcon: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,eA==' }),
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from(s).reverse(),
      decryptString: b => Buffer.from(b).reverse().toString(),
    },
    dialog: { showOpenDialog: async (w, args) => {
      assert.equal(w, owner);
      assert.deepEqual(args.filters[0].extensions, ['exe']);
      return { filePaths: [file] };
    } },
    launch: async (...args) => { launches.push(args); },
  };
  return { dir, file, launches, options, owner };
}

test('Archon exposes only ids, names and icons; only the picker can authorize an executable', async t => {
  const { dir, file, launches, options, owner } = fixture(t);
  const lib = createLibrary(options);
  const first = await lib.action('add', 'ignored.exe', owner);
  assert.equal(first.games.length, 1);
  const { id } = first.games[0];
  assert.deepEqual(first.games[0], { id, name: 'Night Shift', icon: 'data:image/png;base64,eA==' });
  assert.deepEqual(await lib.action('add', null, owner), first);
  const restored = createLibrary(options);
  assert.deepEqual(await restored.action('list'), first);
  assert.equal((await restored.action('play', file)).error, 'missing');
  assert.deepEqual(await restored.action('play', id), first);
  assert.deepEqual(await restored.action('remove', id), { games: [] });
  assert.equal(fs.existsSync(file), true);
  assert.deepEqual(await createLibrary(options).action('list'), { games: [] });
  assert.equal((await restored.action('play', id)).error, 'missing');
  assert.deepEqual(launches, [[fs.realpathSync.native(file)]]);
  const store = join(dir, 'archon-library.bin');
  fs.writeFileSync(store, 'broken data');
  assert.equal((await createLibrary(options).action('add', null, owner)).error, 'storage');
  assert.equal(fs.readFileSync(store, 'utf8'), 'broken data');
});

test('Archon handles cancellation, missing games and invalid selections without starting anything', async t => {
  const { file, launches, options, owner } = fixture(t);
  const lib = createLibrary(options);
  const add = () => lib.action('add', null, owner);
  const { games: [game] } = await add();
  fs.writeFileSync(file, 'not a program');
  assert.equal((await lib.action('play', game.id)).error, 'invalid');
  assert.equal((await add()).error, 'invalid');
  fs.unlinkSync(file);
  assert.equal((await lib.action('play', game.id)).error, 'missing');
  options.dialog.showOpenDialog = async () => ({ filePaths: [file + '.cmd'] });
  assert.equal((await add()).error, 'invalid');
  options.dialog.showOpenDialog = async () => ({ canceled: true });
  assert.deepEqual(await add(), { games: [game] });
  assert.deepEqual(launches, []);
});

test('only the launcher page may use the bridge, and its film is served as video', () => {
  assert.equal(mimeType('clip.MP4'), 'video/mp4');
  assert.ok(isLauncherPage('hush://app/launcher.html#settings'));
  for (const page of ['hush://app/index.html', 'hush://app:123/launcher.html', 'https://app/launcher.html',
    'hush://app@other/launcher.html', 'hush://app/launcher.html/other', 'invalid']) {
    assert.equal(isLauncherPage(page), false, page);
  }
  assert.ok(isLauncherPage('http://localhost:5173/launcher.html', 'http://localhost:5173/'));
});

test('Archon restricts native store calls and keeps the Friends destination through updates and Play Now', async () => {
  const source = name => fs.readFileSync(new URL('../electron/' + name, import.meta.url), 'utf8');
  for (const dev of ['', 'http://localhost:5173']) {
    const handlers = {}, windows = [], external = [], noop = () => {};
    let api, event, update;
    const electron = {
      app: {
        isPackaged: !dev, commandLine: { getSwitchValue: () => '', appendSwitch: noop },
        getPath: () => 'test', setPath: noop, requestSingleInstanceLock: () => true,
        on: noop, whenReady: () => ({ then: fn => fn() }), setAppUserModelId: noop, getVersion: () => '1.0.0',
      },
      Menu: { setApplicationMenu: noop },
      shell: { openExternal: async url => external.push(url) },
      session: { defaultSession: { setPermissionRequestHandler: noop, setPermissionCheckHandler: noop } },
      protocol: { registerSchemesAsPrivileged: noop, handle: noop },
      BrowserWindow: class {
        constructor() {
          this.webContents = { mainFrame: {}, on: noop, send: noop, setWindowOpenHandler: noop };
          windows.push(this);
        }
        on(name, fn) { if (name === 'closed') this.close = fn; }
        once() {}
        loadURL(url) { this.webContents.mainFrame.url = url; }
        isDestroyed() { return false; }
        show() {}
        focus() {}
        hide() {}
      },
      ipcMain: { handle: (name, handler) => { handlers[name] = handler; } },
      ipcRenderer: { invoke: (name, ...args) => handlers[name](event, ...args) },
      contextBridge: { exposeInMainWorld: (_, bridge) => { api = bridge; } },
    };
    const modules = {
      electron, 'node:path': path, 'node:fs': { mkdirSync: noop, existsSync: () => true, readFileSync: () => '{}' },
      './serve.cjs': { isLauncherPage }, './content.cjs': { shellId: noop },
      './logify.cjs': { createLogify: noop }, './library.cjs': { createLibrary: noop },
      './store.cjs': { createStore: () => ({ action: (cmd, id) => [cmd, id] }) },
      './gameLogify.cjs': { wireGameLogify: noop },
      './updater.cjs': { Updater: class {
        constructor({ emit }) { update = this; this.emit = emit; this.state = { phase: 'downloading' }; }
        check() {}
        current() { return { dir: 'dist', version: '1.0.0' }; }
      } },
    };
    const require = name => modules[name] || {};
    runInNewContext(source('main.cjs'), {
      require, __dirname: 'electron', setInterval: () => ({}),
      process: { argv: [], env: { HUSH_DEV_URL: dev }, versions: {}, execPath: 'test/Archon.exe' },
    });
    runInNewContext(source('preload-launcher.cjs'), { require });
    const sender = windows[0].webContents;
    event = { sender, senderFrame: { ...sender.mainFrame } };
    assert.equal(api.friends(), null, 'reject a subframe even with the launcher URL');
    assert.equal(api.store('download', 'webify'), null);
    assert.equal(await api.open('webify'), false);
    event.senderFrame = sender.mainFrame;
    for (const invalid of ['https://invalid.example', 'justify/../Webify', ['webify'], 'Webify']) {
      assert.equal(await api.open(invalid), false);
    }
    assert.equal(await api.open('webify'), false);
    assert.equal(await api.open('justify'), false);
    assert.deepEqual(external, []);
    assert.deepEqual(await api.store('download', 'justify', 'ignore'), ['download', 'justify']);
    assert.equal(api.friends('https://invalid.example').waiting, true);
    assert.equal(windows.length, 1);
    if (dev) api.play(true);
    update.state.phase = 'ready';
    update.emit(update.state);
    assert.equal(windows.length, 2);
    assert.equal(windows[1].webContents.mainFrame.url, (dev || 'hush://app') + '/index.html#friends');
    windows[1].close();
    api.play(false);
    assert.equal(windows[2].webContents.mainFrame.url, dev || 'hush://app/index.html');
  }
});

test('a newer HUSH-only copy, remote manifest or mislabeled package cannot retire Archon', async t => {
  const userData = scratch(t), bundledDir = scratch(t);
  fs.writeFileSync(join(bundledDir, 'index.html'), 'test');
  fs.writeFileSync(join(bundledDir, 'launcher.html'), 'old launcher');
  const old = pak.pack(bundledDir);
  content.install({ userData, buf: old, version: '2.0.0' });
  const options = { userData, bundledDir, bundledVersion: '1.0.0' };
  assert.equal(content.resolve(options).source, 'update');
  fs.writeFileSync(join(bundledDir, 'launcher.html'), '<meta name="archon" content="1">');
  assert.throws(() => content.install({ userData, buf: old, version: '3.0.0', archon: true }), /incompatible_launcher/);
  const current = pak.pack(bundledDir);
  const raw = {
    v: 1, version: '3.0.0',
    pak: { name: 'Game.pak', size: current.length, sha256: pak.sha256(current) },
    shell: { id: 'a'.repeat(16), version: '0.1.0', setup: { name: 'Setup.exe', size: 12, sha256: 'a'.repeat(64) } },
  };
  const downloads = [];
  const net = {
    getJson: async () => raw,
    download: async (url, file) => {
      downloads.push(url);
      fs.mkdirSync(dirname(file), { recursive: true });
      fs.writeFileSync(file, current);
      return { file, sha256: pak.sha256(current) };
    },
  };
  const updater = new Updater({ ...options, net, mode: 'nsis', archon: true, shellId: 'b'.repeat(16) });
  assert.equal(updater.current().source, 'bundled');
  assert.equal((await updater.check()).phase, 'incompatible');
  assert.deepEqual(downloads, []);
  raw.archon = 1;
  assert.equal((await updater.check()).phase, 'ready');
  assert.equal(updater.current().version, '3.0.0');
  assert.equal(downloads.length, 1);
  assert.ok(downloads[0].endsWith('Game.pak'));
});
