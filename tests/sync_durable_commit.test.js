const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Sync = require('../web/sync.js');
const { Element } = require('./helpers/dom.js');

const clone = value => JSON.parse(JSON.stringify(value));
const titles = library => Array.from(library.documents, row => row.title).sort();
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

function fixture(options = {}) {
  const values = new Map();
  let baselineFailure = false;
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => {
    if (baselineFailure && key === 'scorelab.syncbases.v2') throw new Error('fixture baseline quota exceeded');
    values.set(key, String(value));
  } };
  let disk = null, remote = null, saveHandler = null, uploadHandler = null, root = null;
  const commit = state => { disk = clone(state); return true; };
  const native = { load: () => disk && clone(disk), 'sync-config-get': () => null,
    save: ({ state }) => saveHandler ? saveHandler(state, commit) : commit(state) };
  const upload = text => { remote = text; return { saved: true }; };
  const provider = { syncKey: 'durable-fixture-target',
    load: async () => ({ snapshot: remote, etag: remote === null ? null : '"fixture"' }),
    save: text => uploadHandler ? uploadHandler(text, upload) : Promise.resolve(upload(text)) };
  return {
    provider, native,
    async boot() {
      // A fresh context discards all unexecuted debounce tasks, as termination
      // would. Native disk and WebKit key/value storage survive independently.
      const timers = new Map(); let timerId = 0;
      const context = { module: { exports: {} }, require: createRequire(require.resolve('../web/app.js')),
        setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; }, clearTimeout(id) { timers.delete(id); } };
      vm.runInNewContext(fs.readFileSync(require.resolve('../web/app.js'), 'utf8'), context, { filename: 'app.js' });
      let document, window;
      if (options.dom) {
        root = new Element('div'); document = { createElement: tag => new Element(tag) };
        window = { document, innerWidth: 390, innerHeight: 844, addEventListener() {}, matchMedia: () => ({ matches: true }) };
      }
      const app = context.module.exports.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage, native: options.browser ? undefined : native, root, document, window });
      await app.initialize(); return app;
    },
    async seed() {
      const app = await this.boot(); app.createDocument('piano'); app.updateMetadata({ title: 'A' });
      await app.save(); await app.syncNow(provider); await app.save(); return app;
    },
    addRemoteScore(title = 'B') {
      const snapshot = Sync.parseSnapshot(remote), score = Core.createScore('piano');
      score.title = title; score.folderId = null; score.updatedAt = '2026-11-29T00:00:00.000Z';
      snapshot.library.documents.push(score); remote = Sync.createSnapshot(snapshot.library, { revision: snapshot.revision + 1 });
    },
    setSave: handler => { saveHandler = handler; }, setUpload: handler => { uploadHandler = handler; },
    updateRemote(change) { const snapshot = Sync.parseSnapshot(remote); change(snapshot.library); remote = Sync.createSnapshot(snapshot.library, { revision: snapshot.revision + 1 }); },
    root: () => root,
    failBaseline: value => { baselineFailure = value; },
    cachedLibrary: () => JSON.parse(storage.getItem('scorelab.library.v1')),
    disk: () => disk && clone(disk), remote: () => remote && Sync.parseSnapshot(remote),
    baseline: () => storage.getItem('scorelab.syncbases.v2')
  };
}

test('an acknowledged sync persists accepted remote scores before its baseline can survive a restart', async () => {
  const f = fixture(); let app = await f.seed(); f.addRemoteScore();
  await app.syncNow(f.provider);
  assert.deepEqual(titles(f.disk()), ['A', 'B'], 'sync completion must already be durable without running a debounce timer');
  app = await f.boot(); assert.deepEqual(titles(app.getLibrary()), ['A', 'B']);
  await app.syncNow(f.provider);
  assert.deepEqual(titles(f.remote().library), ['A', 'B']);
});

test('sync completion and baseline advancement wait for the native file acknowledgment', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore(); const before = f.baseline();
  const writes = []; f.setSave((state, commit) => { const done = deferred(); writes.push({ state, commit, ...done }); return done.promise; });
  let completed = false; const operation = app.syncNow(f.provider).then(value => { completed = true; return value; });
  await settle(); const observed = { writes: writes.length, baseline: f.baseline(), completed };
  for (const write of writes) { write.commit(write.state); write.resolve(true); }
  await operation;
  assert.equal(observed.writes, 1);
  assert.equal(observed.completed, false);
  assert.equal(observed.baseline, before);
  assert.notEqual(f.baseline(), before);
  assert.deepEqual(titles(f.disk()), ['A', 'B']);
});

test('native save failure after a successful PUT rejects sync without advancing its baseline and retry preserves remote scores', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore(); const before = f.baseline();
  f.setSave(async () => { throw new Error('fixture disk full'); });
  await assert.rejects(app.syncNow(f.provider), /disk full/);
  assert.equal(f.baseline(), before);
  assert.deepEqual(titles(f.disk()), ['A']);
  assert.deepEqual(titles(app.getLibrary()), ['A', 'B']);
  assert.deepEqual(titles(f.remote().library), ['A', 'B']);
  f.setSave(null); await app.syncNow(f.provider);
  assert.deepEqual(titles(f.disk()), ['A', 'B']);
  assert.deepEqual(titles(f.remote().library), ['A', 'B']);
});

test('new edits during the native save wait remain dirty without an old merged snapshot overwriting them', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore();
  let write; f.setSave((state, commit) => { const done = deferred(); write = { state, commit, ...done }; return done.promise; });
  const operation = app.syncNow(f.provider); await settle();
  const hadWrite = !!write;
  app.updateMetadata({ subtitle: 'Edited while native save waits' });
  if (write) { write.commit(write.state); write.resolve(true); }
  await operation;
  assert.equal(hadWrite, true);
  assert.equal(app.getScore().subtitle, 'Edited while native save waits');
  assert.deepEqual(titles(app.getLibrary()), ['A', 'B']);
  assert.match(app.status, /再次同步/);
  assert.equal(f.disk().documents.find(row => row.title === 'A').subtitle, '');
  f.setSave(null); await app.save(); await app.syncNow(f.provider);
  assert.equal(f.remote().library.documents.find(row => row.title === 'A').subtitle, 'Edited while native save waits');
});

test('deletion during the first PUT stays deleted on the next sync instead of becoming a remote addition', async () => {
  const f = fixture(), app = await f.boot(); app.createDocument('piano'); app.updateMetadata({ title: 'A' }); await app.save();
  let release; f.setUpload((text, upload) => new Promise(resolve => { release = () => resolve(upload(text)); }));
  const operation = app.syncNow(f.provider); await settle();
  app.deleteDocument(app.getLibrary().documents[0].id); release(); await operation;
  assert.deepEqual(titles(app.getLibrary()), []);
  f.setUpload(null); await app.syncNow(f.provider);
  assert.deepEqual(titles(f.remote().library), [], 'the user deletion must be rebased against the acknowledged upload');
  assert.deepEqual(titles(f.disk()), []);
});

test('replaying a deletion made during PUT retains an independent remote score before advancing the ACK baseline', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore();
  let release; f.setUpload((text, upload) => new Promise(resolve => { release = () => resolve(upload(text)); }));
  const operation = app.syncNow(f.provider); await settle();
  app.deleteDocument(app.getLibrary().documents.find(row => row.title === 'A').id); release(); await operation;
  assert.deepEqual(titles(app.getLibrary()), ['B']);
  assert.deepEqual(titles(f.disk()), ['B']);
  assert.deepEqual(titles(f.remote().library), ['A', 'B'], 'the acknowledged remote is the baseline; the replayed deletion is still dirty');
  f.setUpload(null); await app.syncNow(f.provider);
  assert.deepEqual(titles(f.remote().library), ['B']);
});

test('retrying a failed local commit of an acknowledged first upload cannot resurrect its concurrent deletion', async () => {
  const f = fixture(), app = await f.boot(); app.createDocument('piano'); app.updateMetadata({ title: 'A' }); await app.save();
  let release; f.setUpload((text, upload) => new Promise(resolve => { release = () => resolve(upload(text)); }));
  const operation = app.syncNow(f.provider); await settle();
  app.deleteDocument(app.getLibrary().documents[0].id);
  f.setSave(async () => { throw new Error('fixture local commit failed'); }); release();
  await assert.rejects(operation, /local commit failed/);
  assert.equal(f.baseline(), null);
  f.setSave(null); f.setUpload(null); await app.syncNow(f.provider);
  assert.deepEqual(titles(app.getLibrary()), []);
  assert.deepEqual(titles(f.remote().library), []);
  assert.deepEqual(titles(f.disk()), []);
});

test('failed local persistence redraws an accepted remote edit so the visible editor matches its live model', async () => {
  const f = fixture({ dom: true }), app = await f.seed();
  f.updateRemote(library => { library.documents[0].title = 'Accepted remote'; });
  f.setSave(async () => { throw new Error('fixture disk failure'); });
  await assert.rejects(app.syncNow(f.provider), /disk failure/);
  assert.equal(app.getScore().title, 'Accepted remote');
  assert.equal(f.root().querySelector('.title-input').value, 'Accepted remote');
  assert.match(app.status, /保存失败/);
});

test('failed local persistence redraws an accepted remote deletion as a closed editor', async () => {
  const f = fixture({ dom: true }), app = await f.seed();
  f.updateRemote(library => { library.documents = []; library.activeId = null; });
  f.setSave(async () => { throw new Error('fixture disk failure'); });
  await assert.rejects(app.syncNow(f.provider), /disk failure/);
  assert.equal(app.getScore(), null);
  assert.equal(!!f.root().querySelector('.title-input'), false);
  assert.equal(f.root().className.includes('screen-editor'), false);
  assert.match(app.status, /保存失败/);
});

test('manual save after a failed sync commits its acknowledged ancestry before a cold restart', async () => {
  const f = fixture(), app = await f.boot(); app.createDocument('piano'); app.updateMetadata({ title: 'A' }); await app.save();
  assert.equal(f.baseline(), null, 'ordinary manual saving cannot create a NAS ancestor');
  let release; f.setUpload((text, upload) => new Promise(resolve => { release = () => resolve(upload(text)); }));
  const operation = app.syncNow(f.provider); await settle(); app.deleteDocument(app.getLibrary().documents[0].id);
  f.setSave(async () => { throw new Error('fixture local commit failed'); }); release(); await assert.rejects(operation, /local commit failed/);
  assert.equal(f.baseline(), null);
  f.setSave(null); f.setUpload(null); await app.save();
  assert.deepEqual(titles(f.disk()), []);
  const reopened = await f.boot(); await reopened.syncNow(f.provider);
  assert.deepEqual(titles(reopened.getLibrary()), []);
  assert.deepEqual(titles(f.remote().library), []);
});

test('an older queued native save cannot commit a newer pending NAS acknowledgment', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore(); const before = f.baseline();
  const writes = []; f.setSave((state, commit) => { const done = deferred(); writes.push({ state, commit, ...done }); return done.promise; });
  const older = app.save(); await settle();
  const operation = app.syncNow(f.provider); await settle();
  const first = writes[0]; first.commit(first.state); first.resolve(true); await older; await settle();
  const observedBaseline = f.baseline(), writeCount = writes.length;
  for (const write of writes.slice(1)) { write.commit(write.state); write.resolve(true); }
  await operation;
  assert.equal(writeCount, 2);
  assert.equal(observedBaseline, before, 'the pre-adoption snapshot must not authorize the newer ACK');
  assert.deepEqual(titles(f.disk()), ['A', 'B']);
});

test('baseline storage failure rejects sync and a later confirmed manual save can retry its pending ACK', async () => {
  const f = fixture(), app = await f.seed(); f.addRemoteScore(); const before = f.baseline();
  f.failBaseline(true);
  await assert.rejects(app.syncNow(f.provider), /baseline quota/);
  assert.equal(f.baseline(), before);
  assert.deepEqual(titles(f.disk()), ['A', 'B']);
  f.failBaseline(false); await app.save();
  assert.notEqual(f.baseline(), before, 'a confirmed retry must finish the retained baseline write');
  const reopened = await f.boot(); await reopened.syncNow(f.provider);
  assert.deepEqual(titles(f.remote().library), ['A', 'B']);
});

test('a confirmed browser autosave after baseline quota recovery completes the pending ancestry before restart', async () => {
  const f = fixture({ browser: true }), app = await f.boot(); app.createDocument('piano'); app.updateMetadata({ title: 'A' });
  let release; f.setUpload((text, upload) => new Promise(resolve => { release = () => resolve(upload(text)); }));
  const operation = app.syncNow(f.provider); await settle(); app.deleteDocument(app.getLibrary().documents[0].id);
  f.failBaseline(true); release(); await assert.rejects(operation, error => error.code === 'SYNC_BASE_SAVE_FAILED');
  assert.equal(f.baseline(), null);
  f.failBaseline(false); app.createDocument('piano'); app.updateMetadata({ title: 'B' }); await settle();
  assert.deepEqual(titles(f.cachedLibrary()), ['B']);
  f.setUpload(null); const reopened = await f.boot(); await reopened.syncNow(f.provider);
  assert.deepEqual(titles(reopened.getLibrary()), ['B']);
  assert.deepEqual(titles(f.remote().library), ['B']);
});
