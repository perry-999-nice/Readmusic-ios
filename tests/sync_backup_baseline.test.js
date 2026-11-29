const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Sync = require('../web/sync.js');
const WebDav = require('../web/webdav.js');
const App = require('../web/app.js');

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, String(value)),
    syncState: () => JSON.stringify([...values].filter(([key]) => key.startsWith('scorelab.sync'))) };
}

async function editor(storage = memoryStorage(), native) {
  const app = App.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage, native });
  await app.initialize();
  return { app, storage };
}

function remoteProvider(initial = null) {
  let text = initial, revision = 0;
  return {
    load: async () => ({ snapshot: text, etag: text === null ? null : '"v' + revision + '"' }),
    save: async value => { text = value; revision++; return { saved: true }; },
    read: () => text === null ? null : Sync.parseSnapshot(text),
    replace: value => { text = value; revision++; }
  };
}

function titles(library) { return library.documents.map(row => row.title).sort(); }
function addScore(app, title) { app.createDocument('piano'); app.updateMetadata({ title }); }
const firstAccount = { endpoint: 'https://one.invalid/dav/library.json', username: 'fixture-one', password: 'test-only' };

function nativeFixture() {
  let config = null;
  const remotes = new Map(), loads = [], saves = [];
  const key = value => JSON.stringify([new URL(value.endpoint).href, value.username]);
  const native = {
    load: () => null, save: () => true,
    'sync-config-get': () => config ? { endpoint: config.endpoint, username: config.username, hasPassword: true } : { endpoint: '', username: '', hasPassword: false },
    'sync-config-save': value => { config = { endpoint: value.endpoint, username: value.username }; return true; },
    'sync-config-clear': () => { config = null; return true; },
    'webdav-load': () => {
      const target = key(config); loads.push(target);
      return { snapshot: remotes.get(target) || null, etag: remotes.has(target) ? '"version"' : null };
    },
    'webdav-save': value => { const target = key(config); saves.push(target); remotes.set(target, value.snapshot); return { saved: true }; }
  };
  return { native, remotes, loads, saves, key };
}

test('exporting a backup cannot mark an unsent score as remotely deleted on the next NAS sync', async () => {
  const { app } = await editor(); const remote = remoteProvider();
  addScore(app, 'Already synced'); await app.syncNow(remote);
  addScore(app, 'New unsent score');
  assert.equal(Sync.parseSnapshot(app.exportSyncSnapshot().data).library.documents.length, 2);
  const result = await app.syncNow(remote);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(titles(app.getLibrary()), ['Already synced', 'New unsent score']);
  assert.deepEqual(titles(remote.read().library), ['Already synced', 'New unsent score']);
});

test('importing a backup cannot replace the last confirmed NAS merge baseline', async () => {
  const { app } = await editor(); const remote = remoteProvider();
  addScore(app, 'NAS score'); await app.syncNow(remote);
  const backup = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  const imported = Core.createScore('piano'); imported.title = 'Imported unsent score';
  backup.library.documents.push(imported);
  app.mergeSyncSnapshot(Sync.createSnapshot(backup.library, { revision: backup.revision + 1 }));
  const result = await app.syncNow(remote);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(titles(app.getLibrary()), ['Imported unsent score', 'NAS score']);
  assert.deepEqual(titles(remote.read().library), ['Imported unsent score', 'NAS score']);
});

for (const change of ['endpoint', 'account']) test('switching the NAS ' + change + ' uses an isolated baseline and preserves independent scores', async () => {
  const fixture = nativeFixture(); const { app } = await editor(memoryStorage(), fixture.native);
  addScore(app, 'First target score'); await app.saveNativeSyncSettings(firstAccount);
  const next = { ...firstAccount, ...(change === 'endpoint' ? { endpoint: 'https://two.invalid/dav/library.json' } : { username: 'fixture-two' }) };
  const score = Core.createScore('piano'); score.title = 'Second target score';
  fixture.remotes.set(fixture.key(next), Sync.createSnapshot({ version: 1, folders: [], documents: [score], activeId: null }));
  const result = await app.saveNativeSyncSettings(next);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(titles(app.getLibrary()), ['First target score', 'Second target score']);
  assert.deepEqual(titles(Sync.parseSnapshot(fixture.remotes.get(fixture.key(next))).library), ['First target score', 'Second target score']);
});

test('direct WebDAV providers isolate confirmed baselines by their destination', async () => {
  const remotes = new Map();
  const provider = endpoint => WebDav.createWebDavProvider({ endpoint, username: 'fixture', password: 'test-only', fetch: async (url, init) => {
    if (init.method === 'PUT') { remotes.set(url, init.body); return new Response(null, { status: 204, headers: { ETag: '"next"' } }); }
    const text = remotes.get(url);
    return text ? new Response(text, { status: 200, headers: { ETag: '"current"' } }) : new Response(null, { status: 404 });
  } });
  const { app } = await editor(); addScore(app, 'First target score');
  await app.syncNow(provider('https://one.invalid/library.json'));
  const second = Core.createScore('piano'); second.title = 'Second target score';
  remotes.set('https://two.invalid/library.json', Sync.createSnapshot({ version: 1, folders: [], documents: [second], activeId: null }));
  await app.syncNow(provider('https://two.invalid/library.json'));
  assert.deepEqual(titles(app.getLibrary()), ['First target score', 'Second target score']);
});

test('per-target confirmed baselines survive restart and still recognize a real remote deletion', async () => {
  const fixture = nativeFixture(), storage = memoryStorage();
  let { app } = await editor(storage, fixture.native);
  addScore(app, 'First target score'); await app.saveNativeSyncSettings(firstAccount);
  const next = { ...firstAccount, endpoint: 'https://two.invalid/dav/library.json' };
  await app.saveNativeSyncSettings(next); addScore(app, 'Second target score'); await app.saveNativeSyncSettings(next);
  fixture.remotes.set(fixture.key(firstAccount), Sync.createSnapshot({ version: 1, folders: [], documents: [], activeId: null }, { revision: 3 }));
  ({ app } = await editor(storage, fixture.native));
  const result = await app.saveNativeSyncSettings(firstAccount);
  assert.equal(result.conflicts.filter(row => row.kind === 'document').length, 0);
  assert.deepEqual(titles(app.getLibrary()), ['Second target score']);
});

test('failed NAS uploads leave the confirmed baseline unchanged and the unsent score survives retry', async () => {
  const { app, storage } = await editor(); const remote = remoteProvider();
  addScore(app, 'Already synced'); await app.syncNow(remote); addScore(app, 'Unsent after failure');
  const before = storage.syncState();
  await assert.rejects(app.syncNow({ ...remote, save: async () => { throw new Error('fixture upload failed'); } }), /fixture upload failed/);
  assert.equal(storage.syncState(), before);
  await app.syncNow(remote);
  assert.deepEqual(titles(remote.read().library), ['Already synced', 'Unsent after failure']);
});

test('a provider must confirm saved true before NAS baseline advancement', async () => {
  const { app, storage } = await editor(); addScore(app, 'Unconfirmed score');
  const before = storage.syncState();
  await assert.rejects(app.syncNow({ load: async () => ({ snapshot: null, etag: null }), save: async () => ({ saved: false }) }), /confirm|saved|确认|未完成/i);
  assert.equal(storage.syncState(), before);
  assert.deepEqual(titles(app.getLibrary()), ['Unconfirmed score']);
});

test('NAS settings cannot redirect an in-flight download into a write to another target', async () => {
  const fixture = nativeFixture(); const { app } = await editor(memoryStorage(), fixture.native);
  addScore(app, 'Local score'); await app.saveNativeSyncSettings(firstAccount);
  const releases = [];
  fixture.native['webdav-load'] = () => new Promise(resolve => { releases.push(() => resolve({ snapshot: null, etag: null })); });
  const pending = app.saveNativeSyncSettings(firstAccount);
  while (!releases.length) await new Promise(resolve => setImmediate(resolve));
  const writes = fixture.saves.length;
  const changed = app.saveNativeSyncSettings({ ...firstAccount, endpoint: 'https://two.invalid/dav/library.json' });
  const outcome = await Promise.race([changed.then(() => 'resolved', error => error.code), new Promise(resolve => setTimeout(() => resolve('not rejected'), 20))]);
  releases.forEach(release => release()); await pending;
  assert.equal(outcome, 'SYNC_BUSY');
  assert.equal(fixture.saves.length, writes + 1);
  assert.equal(fixture.saves.at(-1), fixture.key(firstAccount));
});

test('a sync cannot start while native NAS configuration is still being saved', async () => {
  const fixture = nativeFixture(); const { app } = await editor(memoryStorage(), fixture.native);
  addScore(app, 'Local score');
  let release;
  const saveConfig = fixture.native['sync-config-save'];
  fixture.native['sync-config-save'] = value => new Promise(resolve => { release = () => { saveConfig(value); resolve(true); }; });
  const setting = app.saveNativeSyncSettings(firstAccount);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const outcome = await app.syncNow(remoteProvider()).then(() => 'resolved', error => error.code);
  release(); await setting;
  assert.equal(outcome, 'SYNC_BUSY');
});
