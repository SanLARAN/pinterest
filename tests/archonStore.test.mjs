import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { createStore } from '../electron/store.cjs';

const products = {
  webify: ['Webify', 'Webify-Setup.exe', Buffer.from('MZmock')],
  justify: ['Justify', 'Justify-win64.zip', Buffer.from('PK\u0003\u0004mock')],
};
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'archon-store-'));
  const dir = join(root, 'Archon'), calls = [], shown = [], states = [];
  const cdn = 'https://release-assets.githubusercontent.com/download/';
  const opt = {
    app: { getPath: () => root }, shell: { showItemInFolder: f => shown.push(f) },
    onState: s => states.push(s),
    async fetch(url, { signal, redirect }) {
      assert.equal(redirect, 'manual');
      calls.push(url);
      for (const [id, [repo, name, data]] of Object.entries(products)) {
        const base = 'SanLARAN/' + repo + '/releases/';
        const asset = {
          name, size: data.length, digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
          browser_download_url: 'https://github.com/' + base + 'download/v1.2.3/' + name,
        };
        if (url === 'https://api.github.com/repos/' + base + 'latest') {
          mock.edit?.(asset);
          return Response.json({ tag_name: 'v1.2.3', assets: [{ name: 'Logify-win64.zip' }, asset] });
        }
        if (url === asset.browser_download_url) return Response.redirect(mock.redirect || cdn + id);
        if (url === cdn + id) {
          if (mock.stream) return mock.stream(data, signal, id);
          return new Response(new ReadableStream({ start(c) {
            c.enqueue(data.subarray(0, 1)); c.enqueue(data.subarray(1)); c.close();
          } }));
        }
      }
      throw Error('unexpected network request');
    },
  };
  const mock = { calls, states, root, dir, shown, start: () => createStore(opt) };
  const store = mock.start();
  t.after(() => { store.dispose(); fs.rmSync(root, { force: true, recursive: true }); });
  mock.action = store.action;
  return mock;
}

async function settled(store, id, action = 'download') {
  let state = await store.action(action, id);
  for (let i = 0; i < 500 && ['checking', 'downloading', 'verifying'].includes(state.phase); i++) {
    await wait(5);
    state = await store.action('state', id);
  }
  return state;
}

test('both products stream the full official asset once, restore and reveal only verified files', async t => {
  const f = fixture(t);
  const results = await Promise.all(['webify', 'justify'].map(id => settled(f, id)));
  assert.equal(f.calls.length, 6);
  assert.deepEqual(f.shown, []);
  for (const s of results) {
    assert.equal(s.phase, 'ready');
    assert.equal(s.progress, 1);
    assert.equal(s.version, '1.2.3');
    assert.ok(f.states.some(x => x.id === s.id && x.progress > 0 && x.progress < 1));
    const file = join(f.dir, s.name);
    assert.deepEqual(fs.readFileSync(file), products[s.id][2]);
    if (process.platform === 'win32') assert.match(fs.readFileSync(file + ':Zone.Identifier', 'utf8'), /ZoneId=3/);
    const restart = f.start();
    assert.equal((await restart.action('state', s.id)).phase, 'ready');
    assert.equal((await settled(restart, s.id, 'reveal')).phase, 'ready');
    assert.equal(f.shown.at(-1), file);
    assert.equal((await settled(restart, s.id)).phase, 'ready');
  }
  assert.equal(f.calls.length, 8, 'already downloaded files only check the release metadata');
  assert.equal(fs.readdirSync(f.dir).length, 2);
});

test('reject paths, arbitrary commands and unapproved source or redirects', async t => {
  const f = fixture(t);
  for (const id of ['../webify', 'constructor', ['webify'], 'https://example.com']) {
    assert.equal(await f.action('download', id), null);
  }
  assert.equal(await f.action('execute', 'webify'), null);
  assert.deepEqual(f.calls, []);
  for (const edit of [{ size: 2 ** 31 }, { digest: undefined }, { name: 'Webify.exe' },
    { browser_download_url: 'https://github.com/other/Webify.exe' }]) {
    f.edit = asset => Object.assign(asset, edit);
    assert.equal((await settled(f, 'webify')).error, 'release');
  }
  f.edit = null;
  for (const url of ['http://release-assets.githubusercontent.com/x', 'https://github.com@other.example/x',
    'https://release-assets.githubusercontent.com.evil.example/a']) {
    f.redirect = url;
    assert.equal((await settled(f, 'justify')).error, 'release');
    assert.ok(!f.calls.includes(url));
  }
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test('cancel aborts a live request, removes partial files and allows retry', async t => {
  const f = fixture(t);
  let started;
  const live = new Promise(resolve => { started = resolve; });
  f.stream = (data, signal) => new Response(new ReadableStream({ start(c) {
    signal.addEventListener('abort', () => c.error(Error('cancelled')));
    c.enqueue(data.subarray(0, 3));
    started();
  } }));
  await f.action('download', 'webify');
  await live;
  assert.equal((await f.action('download', 'webify')).phase, 'downloading');
  assert.equal(f.calls.length, 3);
  assert.equal((await f.action('cancel', 'webify')).phase, 'cancelled');
  assert.deepEqual(fs.readdirSync(f.dir), []);
  f.stream = null;
  assert.equal((await settled(f, 'webify', 'retry')).phase, 'ready');
});

test('truncated, oversized, corrupt or missing transfers leave no executable behind', async t => {
  const f = fixture(t);
  for (const data of ['MZ', 'MZtoolong', 'MZfail']) {
    f.stream = () => new Response(data);
    assert.equal((await settled(f, 'webify')).error, 'integrity');
  }
  f.stream = () => new Response(null, { status: 404 });
  assert.equal((await settled(f, 'webify')).error, 'network');
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test('a replaced file is neither overwritten nor revealed, and a missing file can be retried', async t => {
  const f = fixture(t);
  const { name } = await settled(f, 'webify');
  const file = join(f.dir, name);
  fs.writeFileSync(file, 'MZfake');
  assert.equal((await settled(f, 'webify', 'reveal')).error, 'integrity');
  assert.equal((await settled(f, 'webify')).error, 'integrity');
  assert.deepEqual(f.shown, []);
  assert.equal(fs.readFileSync(file, 'utf8'), 'MZfake');
  fs.unlinkSync(file);
  assert.equal((await settled(f, 'webify', 'retry')).phase, 'ready');
  fs.unlinkSync(file);
  assert.equal((await settled(f, 'webify', 'reveal')).error, 'missing');
});

test('download subdirectory cannot be redirected, and a receipt cannot name an arbitrary path', async t => {
  const f = fixture(t);
  const other = join(f.root, 'outside');
  fs.mkdirSync(other);
  fs.symlinkSync(other, f.dir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await settled(f, 'webify')).error, 'storage');
  assert.deepEqual(fs.readdirSync(other), []);
  fs.unlinkSync(f.dir);
  fs.mkdirSync(f.dir);
  const data = products.webify[2];
  fs.writeFileSync(join(other, 'user.exe'), data);
  fs.writeFileSync(join(f.root, 'archon-webify.json'), JSON.stringify({
    version: '../../outside/user.exe', path: join(other, 'user.exe'),
    size: data.length, sha: createHash('sha256').update(data).digest('hex'),
  }));
  assert.equal((await f.start().action('reveal', 'webify')).phase, 'idle');
  assert.deepEqual(f.shown, []);
});
