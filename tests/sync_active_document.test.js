const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Sync = require('../web/sync.js');
const App = require('../web/app.js');

async function editor() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, String(value)) };
  const app = App.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize(); app.createDocument('piano'); app.updateMetadata({ title: 'Base title' });
  return { app, storage };
}

function remoteProvider(initial) {
  let text = typeof initial === 'string' ? initial : Sync.createSnapshot(initial, { revision: 2 });
  return {
    load: async () => ({ snapshot: text, etag: '"fixture"' }),
    save: async value => { text = value; return { saved: true, etag: '"fixture-next"' }; },
    snapshot: () => Sync.parseSnapshot(text)
  };
}

test('accepted remote active-document edits remain in editor, local storage, and the next NAS upload', async t => {
  const OriginalDate = Date;
  global.Date = class extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-29T12:00:00.000Z'])); }
    static now() { return new OriginalDate('2026-11-29T12:00:00.000Z').getTime(); }
  };
  t.after(() => { global.Date = OriginalDate; });
  const { app, storage } = await editor();
  await app.syncNow(remoteProvider(app.getLibrary()));
  const base = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  base.library.documents[0].title = 'Remote change';
  const provider = remoteProvider(base.library);
  const result = await app.syncNow(provider);
  assert.equal(result.conflicts.length, 0);
  assert.equal(app.getScore().title, 'Remote change');
  assert.equal(app.getLibrary().documents[0].title, 'Remote change');
  assert.equal(JSON.parse(storage.getItem('scorelab.library.v1')).documents[0].title, 'Remote change');
  await app.syncNow(provider);
  assert.equal(provider.snapshot().library.documents[0].title, 'Remote change');
});

test('unchanged saves, exports, and syncs preserve edit timestamps with a real advancing clock', async () => {
  const { app } = await editor();
  await app.syncNow(remoteProvider(app.getLibrary()));
  const initial = app.getLibrary().documents[0].updatedAt;
  app.exportSyncSnapshot();
  await new Promise(resolve => setTimeout(resolve, 8));
  await app.save();
  assert.equal(app.getLibrary().documents[0].updatedAt, initial, 'save without content change must not look like an edit');
  app.exportSyncSnapshot();
  assert.equal(app.getLibrary().documents[0].updatedAt, initial);
  const remote = app.getLibrary();
  remote.documents[0].title = 'Only remote changed';
  remote.documents[0].updatedAt = new Date().toISOString();
  const remoteTime = remote.documents[0].updatedAt;
  const result = await app.syncNow(remoteProvider(remote));
  assert.equal(result.conflicts.length, 0, 'a timestamp-only local no-op is not a simultaneous edit');
  assert.equal(app.getScore().title, 'Only remote changed');
  assert.equal(app.getLibrary().documents[0].updatedAt, remoteTime);
  await new Promise(resolve => setTimeout(resolve, 8));
  app.updateMetadata({ subtitle: 'Actual local edit' });
  assert.notEqual(app.getLibrary().documents[0].updatedAt, remoteTime, 'a substantive edit still advances its timestamp');
});

test('sync snapshot import refreshes the open editor and subsequent exports retain accepted changes', async () => {
  const { app } = await editor();
  const remote = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  remote.library.documents[0].title = 'Imported remote edit';
  remote.library.documents[0].parts[0].measures[0].events.push(Core.makeNote(67));
  const result = app.mergeSyncSnapshot(Sync.createSnapshot(remote.library, { revision: 2 }));
  assert.equal(result.conflicts.length, 0);
  assert.equal(app.getScore().title, 'Imported remote edit');
  assert.equal(app.getScore().parts[0].measures[0].events[0].pitches[0].midi, 67);
  const exported = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  assert.equal(exported.library.documents[0].title, 'Imported remote edit');
});

test('accepted remote deletion closes an active editor and saving cannot resurrect its stale history', async () => {
  const { app } = await editor();
  await app.syncNow(remoteProvider(app.getLibrary()));
  app.exportSyncSnapshot();
  const provider = remoteProvider({ version: 1, folders: [], documents: [], activeId: null });
  await app.syncNow(provider);
  assert.equal(app.getScore(), null);
  assert.deepEqual(app.getLibrary().documents, []);
  await app.save();
  assert.deepEqual(Sync.parseSnapshot(app.exportSyncSnapshot().data).library.documents, []);
  await app.syncNow(provider);
  assert.deepEqual(provider.snapshot().library.documents, []);
});

test('snapshot conflict copies retain both edited scores and keep the active local edit as primary', async () => {
  const { app } = await editor();
  const remote = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  app.updateMetadata({ title: 'Local edit' }); app.setInput({ midi: 61 }); app.insertNote();
  remote.library.documents[0].title = 'Remote edit';
  remote.library.documents[0].parts[0].measures[0].events.push(Core.makeNote(69));
  const result = app.mergeSyncSnapshot(Sync.createSnapshot(remote.library, { revision: 2 }));
  assert.equal(result.conflicts.length, 1);
  const documents = Sync.parseSnapshot(app.exportSyncSnapshot().data).library.documents;
  const localCopy = documents.find(row => row.title.startsWith('Local edit'));
  const remoteCopy = documents.find(row => row.title.startsWith('Remote edit'));
  assert.equal(documents.find(row => row.id === remote.library.documents[0].id).title, 'Local edit');
  assert.equal(app.getScore().title, 'Local edit');
  assert.equal(localCopy.parts[0].measures[0].events[0].pitches[0].midi, 61);
  assert.equal(remoteCopy.parts[0].measures[0].events[0].pitches[0].midi, 69);
});

test('local edits during an upload survive reconciliation and remain recoverable on the next merge', async () => {
  const { app, storage } = await editor();
  await app.syncNow(remoteProvider(app.getLibrary()));
  const remote = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  remote.library.documents[0].title = 'Remote edit';
  let release, uploaded;
  const operation = app.syncNow({
    load: async () => ({ snapshot: Sync.createSnapshot(remote.library, { revision: 2 }), etag: '"v2"' }),
    save: text => { uploaded = text; return new Promise(resolve => { release = () => resolve({ saved: true }); }); }
  });
  while (!release) await new Promise(resolve => setImmediate(resolve));
  app.updateMetadata({ title: 'Local edit during upload' }); app.setInput({ midi: 66 }); app.insertNote();
  release(); const committed = await operation;
  assert.equal(app.getScore().title, 'Local edit during upload');
  assert.equal(storage.getItem('scorelab.syncbase.v1'), uploaded, 'only the acknowledged remote snapshot becomes the base; concurrent local edits stay dirty');
  assert.ok(committed.conflicts.some(row => row.kind === 'document'), 'replay retains the concurrent conflict immediately');
  const result = await app.syncNow(remoteProvider(uploaded));
  assert.equal(result.conflicts.length, 0, 'the retained conflict copies do not manufacture another conflict on retry');
  const localCopy = app.getLibrary().documents.find(row => row.title.startsWith('Local edit during upload'));
  assert.equal(localCopy.parts[0].measures[0].events[0].pitches[0].midi, 66);
  assert.ok(app.getLibrary().documents.some(row => row.title.startsWith('Remote edit')));
});

test('sync preserves editor undo when the accepted active score content is unchanged', async () => {
  const { app } = await editor();
  const first = app.getScore().id;
  const second = app.createDocument('piano').id;
  app.updateMetadata({ title: 'Other score' }); app.openDocument(first);
  await app.syncNow(remoteProvider(app.getLibrary()));
  const remote = Sync.parseSnapshot(app.exportSyncSnapshot().data);
  app.updateMetadata({ title: 'Current local title' });
  remote.library.documents.find(row => row.id === second).title = 'Other remote title';
  const result = await app.syncNow(remoteProvider(remote.library));
  assert.equal(result.conflicts.length, 0);
  assert.equal(app.getScore().title, 'Current local title');
  app.undo();
  assert.equal(app.getScore().title, 'Base title');
  assert.equal(app.getLibrary().documents.find(row => row.id === second).title, 'Other remote title');
});
