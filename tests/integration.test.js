const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Media = require('../web/media.js');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ScoreApp = require('../web/app.js');
const Sync = require('../web/sync.js');

const mp3Context = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/vendor/lamejs/lame.min.js'), 'utf8'), mp3Context);

function memoryStorage(seed) {
  const values = new Map(seed || []);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

test('new piano editor opens with the screenshot reference score state', async () => {
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, storage: memoryStorage(), referenceDemo: true });
  await app.initialize();
  const score = app.createDocument('piano');
  assert.equal(score.title, '');
  assert.equal(score.bpm, 75);
  assert.equal(score.key, 2);
  assert.equal(score.parts[0].staves, 2);
  assert.ok(score.parts[0].measures.length >= 6);
  assert.ok(score.parts[0].measures[0].events.length >= 4);
  assert.ok(score.parts[0].measures[0].events.some(event => event.lyrics.length > 0));
});

test('editor creates a score, edits, undoes, reopens, renders and exports standard files', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, media: Media, mp3Encoder: mp3Context.lamejs, storage });
  await app.initialize();
  const score = app.createDocument('piano');
  app.setInput({ midi: 64, duration: 4, voice: 1, staff: 1 });
  const inserted = app.insertNote();
  assert.equal(inserted.pitches[0].midi, 64);
  assert.equal(app.getScore().parts[0].measures[0].events.length, 1);
  app.undo();
  assert.equal(app.getScore().parts[0].measures[0].events.length, 0);
  app.redo();
  app.selectEvent(inserted.id);
  app.addLyric('Hello');
  app.updateMetadata({ title: 'Offline score' });
  app.setNotation('jianpu');
  await app.save();

  const reopened = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, media: Media, mp3Encoder: mp3Context.lamejs, storage });
  await reopened.initialize();
  reopened.openDocument(score.id);
  assert.equal(reopened.getScore().title, 'Offline score');
  assert.deepEqual(reopened.getScore().parts[0].measures[0].events[0].lyrics, ['Hello']);
  const rendered = reopened.render();
  assert.match(rendered.svg, /data-event=/);
  assert.match(rendered.svg, /class="score-text"/);
  assert.match(reopened.exportFile('musicxml').mime, /musicxml|xml/);
  assert.ok(reopened.exportFile('midi').data instanceof Uint8Array);
  const backup = reopened.exportFile('json');
  assert.match(backup.name, /\.score\.json$/);
  const backupScore = Core.deserialize(backup.data);
  assert.equal(backupScore.title, 'Offline score');
  const mp3 = reopened.exportFile('mp3');
  assert.match(mp3.name, /\.mp3$/);
  assert.equal(mp3.mime, 'audio/mpeg');
  assert.ok(mp3.data.length > 0);
});

test('template library, folders and search remain usable after a local save', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  assert.equal(app.getTemplates().length, 18);
  const folderId = app.createFolder('Rehearsal');
  const score = app.createDocument('guitar');
  app.moveDocument(score.id, folderId);
  await app.save();
  const reopened = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, storage });
  await reopened.initialize();
  assert.equal(reopened.searchLibrary('guitar').length, 1);
  assert.equal(reopened.getLibrary().documents[0].folderId, folderId);
});

test('syncNow saves a new local library against an empty remote and advances the base atomically', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  const score = app.createDocument('piano');
  const calls = [];
  const provider = {
    async load() { calls.push(['load']); return { snapshot: null, etag: null }; },
    async save(snapshot, etag) { calls.push(['save', JSON.parse(snapshot), etag]); return { saved: true, etag: 'v1' }; }
  };
  const result = await app.syncNow(provider);
  assert.equal(result.conflicts.length, 0);
  assert.equal(calls[1][2], null);
  assert.equal(calls[1][1].library.documents[0].id, score.id);
  assert.equal(calls[1][1].revision, 1);
  assert.equal(JSON.parse(storage.getItem('scorelab.syncbase.v1')).library.documents[0].id, score.id);
});

test('syncNow three-way merges remote edits and retains conflict copies', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  const score = app.createDocument('piano');
  const baseLibrary = { version: 1, folders: [], documents: [Object.assign({}, score, { title: '钢琴' })], activeId: score.id };
  const remoteLibrary = { version: 1, folders: [], documents: [Object.assign({}, score, { title: '云端修改' })], activeId: score.id };
  const base = Sync.createSnapshot(baseLibrary, { revision: 1, updatedAt: new Date().toISOString() });
  storage.setItem('scorelab.syncbase.v1', base);
  const syncedApp = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await syncedApp.initialize();
  syncedApp.openDocument(score.id);
  syncedApp.updateMetadata({ title: '本机修改' });
  const remote = Sync.createSnapshot(remoteLibrary, { revision: 1, updatedAt: new Date().toISOString() });
  let saved;
  const provider = {
    async load() { return { snapshot: remote, etag: 'v1' }; },
    async save(snapshot, etag) { saved = { snapshot: JSON.parse(snapshot), etag }; return { saved: true, etag: 'v2' }; }
  };
  const result = await syncedApp.syncNow(provider);
  assert.equal(result.conflicts.length, 1);
  assert.equal(saved.etag, 'v1');
  assert.equal(saved.snapshot.library.documents.length, 3);
  assert.equal(syncedApp.getLibrary().documents.length, 3);
});

test('syncNow leaves library and sync base unchanged after a conditional conflict', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  app.createDocument('piano');
  const before = JSON.stringify(app.getLibrary());
  const provider = {
    async load() { return { snapshot: null, etag: null }; },
    async save() { const error = new Error('changed'); error.code = 'SYNC_CONFLICT'; throw error; }
  };
  await assert.rejects(app.syncNow(provider), error => error.code === 'SYNC_CONFLICT');
  assert.equal(JSON.stringify(app.getLibrary()), before);
  assert.equal(storage.getItem('scorelab.syncbase.v1'), null);
});

test('native NAS settings keep the password out of browser storage and sync through native actions', async () => {
  const storage = memoryStorage();
  const calls = [];
  let config = null;
  let remote = null;
  const native = {
    load() { return null; },
    'sync-config-get'() { return config ? { endpoint: config.endpoint, username: config.username, hasPassword: true } : { endpoint: '', username: '', hasPassword: false }; },
    'sync-config-save'(payload) { calls.push(['config-save', payload]); config = { endpoint: payload.endpoint, username: payload.username, password: payload.password }; return { endpoint: config.endpoint, username: config.username, hasPassword: true }; },
    'webdav-load'() { calls.push(['remote-load']); return { snapshot: remote, etag: null }; },
    'webdav-save'(payload) { calls.push(['remote-save', payload]); remote = JSON.parse(payload.snapshot); return { saved: true, etag: 'native-v1' }; },
    save() { return true; }
  };
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage, native });
  await app.initialize();
  app.createDocument('piano');
  const outcome = await app.saveNativeSyncSettings({ endpoint: 'https://nas.example/dav/score.json', username: 'alice', password: 'private' });
  assert.equal(outcome.conflicts.length, 0);
  assert.equal(config.password, 'private');
  assert.equal(calls.find(call => call[0] === 'remote-save')[1].etag, null);
  assert.equal(storage.getItem('scorelab.library.v1').includes('private'), false);
  assert.equal(storage.getItem('scorelab.syncbases.v2').includes('private'), false);
});

test('native NAS sync validates HTTPS and can clear saved credentials', async () => {
  const storage = memoryStorage();
  const actions = [];
  const native = { load() { return null; }, save() { return true; }, 'sync-config-get'() { return { endpoint: '', username: '', hasPassword: false }; }, 'sync-config-clear'() { actions.push('clear'); return true; } };
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage, native });
  await app.initialize();
  await assert.rejects(app.saveNativeSyncSettings({ endpoint: 'http://nas.example/dav', username: 'alice', password: 'x' }), /HTTPS/i);
  await app.clearNativeSyncSettings();
  assert.deepEqual(actions, ['clear']);
});

test('syncNow refuses to upload a stale snapshot if the library changes during download', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  app.createDocument('piano');
  let releaseLoad;
  let saveCalled = false;
  const provider = {
    load() { return new Promise(resolve => { releaseLoad = () => resolve({ snapshot: null, etag: null }); }); },
    async save() { saveCalled = true; return { saved: true, etag: null }; }
  };
  const operation = app.syncNow(provider);
  app.updateMetadata({ title: '下载期间新修改' });
  releaseLoad();
  await assert.rejects(operation, error => error.code === 'SYNC_LOCAL_CHANGED');
  assert.equal(saveCalled, false);
  assert.equal(app.getScore().title, '下载期间新修改');
});

test('syncNow rebases upload-time edits and records only the acknowledged upload as its base', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  app.createDocument('piano');
  let releaseSave, uploaded;
  const provider = {
    async load() { return { snapshot: null, etag: null }; },
    save(text) { uploaded = text; return new Promise(resolve => { releaseSave = () => resolve({ saved: true, etag: 'v1' }); }); }
  };
  const operation = app.syncNow(provider);
  await new Promise(resolve => setTimeout(resolve, 0));
  app.updateMetadata({ title: '上传期间新修改' });
  releaseSave();
  const result = await operation;
  assert.equal(result.revision, 1);
  assert.equal(JSON.parse(storage.getItem('scorelab.library.v1')).documents[0].title, '上传期间新修改');
  assert.equal(storage.getItem('scorelab.syncbase.v1'), uploaded);
  assert.notEqual(JSON.parse(uploaded).library.documents[0].title, '上传期间新修改', 'the newer edit remains dirty rather than being marked uploaded');
});
