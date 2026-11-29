const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const ScoreApp = require('../web/app.js');

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}
async function library(storage = memoryStorage()) {
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, storage });
  await app.initialize();
  return { app, storage };
}
function scoreIds(score) {
  return [score.id, ...score.parts.flatMap(part => [part.id, ...part.measures.flatMap(measure => [measure.id, ...measure.events.map(event => event.id)])]), ...score.spanners.map(span => span.id)];
}

test('renaming the active score updates the editor, undo history, search and saved library', async () => {
  const { app, storage } = await library();
  const score = app.createDocument('piano');
  const oldTitle = score.title;
  app.renameDocument(score.id, '  排练曲一  ');
  assert.equal(app.getScore().title, '排练曲一');
  assert.equal(app.searchLibrary('排练曲一')[0].id, score.id);
  app.undo();
  assert.equal(app.getScore().title, oldTitle);
  app.redo();
  await app.save();
  const { app: reopened } = await library(storage);
  assert.equal(reopened.getScore().title, '排练曲一');
  assert.equal(reopened.getLibrary().documents.length, 1);
});

test('renaming an inactive score preserves the current editor and rejects invalid names atomically', async () => {
  const { app, storage } = await library();
  const first = app.createDocument('piano');
  const second = app.createDocument('violin');
  app.renameDocument(first.id, '旧谱新名');
  assert.equal(app.getScore().id, second.id);
  assert.equal(app.getScore().title, second.title);
  const before = app.getLibrary();
  for (const value of ['', '   ', 'broken\u0000name']) assert.throws(() => app.renameDocument(first.id, value));
  assert.throws(() => app.renameDocument('missing-score', '不存在'));
  assert.deepEqual(app.getLibrary(), before);
  await app.save();
  const { app: reopened } = await library(storage);
  assert.equal(reopened.searchLibrary('旧谱新名')[0].id, first.id);
});

test('duplicating a score remaps every identity and span endpoint into an editable independent document', async () => {
  const { app, storage } = await library();
  const source = app.createDocument('piano');
  const folderId = app.createFolder('排练');
  app.moveDocument(source.id, folderId);
  app.setInput({ midi: 60, duration: 4 });
  const first = app.insertNote();
  app.setInput({ midi: 64 });
  const second = app.insertNote();
  app.selectEvent(first.id); app.beginSpan('slur'); app.selectEvent(second.id);
  const original = Core.clone(app.getScore());
  assert.equal(original.spanners.length, 1);

  const duplicate = app.duplicateDocument(source.id);
  assert.equal(app.getScore().id, source.id, 'copying does not replace the active editor');
  assert.equal(duplicate.title, source.title + ' 副本');
  assert.equal(duplicate.folderId, folderId);
  const originals = new Set(scoreIds(original));
  const copied = scoreIds(duplicate);
  assert.equal(new Set(copied).size, copied.length);
  assert.ok(copied.every(id => !originals.has(id)));
  const eventIds = new Set(duplicate.parts.flatMap(part => part.measures.flatMap(measure => measure.events.map(event => event.id))));
  assert.ok(duplicate.spanners.every(span => eventIds.has(span.fromId) && eventIds.has(span.toId)));
  assert.deepEqual(Core.validateScore(duplicate), []);

  app.openDocument(duplicate.id);
  const copiedFirst = app.getScore().parts[0].measures[0].events[0];
  app.selectEvent(copiedFirst.id); app.adjustPitch(1);
  app.renameDocument(duplicate.id, '只修改副本');
  assert.equal(app.getLibrary().documents.find(item => item.id === source.id).parts[0].measures[0].events[0].pitches[0].midi, 60);
  assert.equal(app.getScore().parts[0].measures[0].events[0].pitches[0].midi, 61);
  assert.equal(Core.deserialize(app.exportFile('json').data).id, duplicate.id);
  assert.ok(app.exportFile('midi').data instanceof Uint8Array);
  await app.save();
  const { app: reopened } = await library(storage);
  assert.equal(reopened.getLibrary().documents.length, 2);
  assert.equal(reopened.getScore().title, '只修改副本');
  assert.deepEqual(scoreIds(reopened.getScore()), copied);
});

test('deleting the active score clears its editor before saving and cannot resurrect the deleted score', async () => {
  const { app, storage } = await library();
  const first = app.createDocument('piano');
  const second = app.createDocument('violin');
  app.insertNote();
  app.deleteDocument(second.id);
  assert.equal(app.getScore(), null);
  assert.equal(app.getLibrary().activeId, null);
  assert.deepEqual(app.getLibrary().documents.map(item => item.id), [first.id]);
  await app.save();
  const { app: reopened } = await library(storage);
  assert.equal(reopened.getScore(), null);
  assert.throws(() => reopened.openDocument(second.id));
  reopened.createDocument('guitar');
  assert.equal(reopened.getLibrary().documents.length, 2);
  assert.ok(reopened.getLibrary().documents.every(item => item.id !== second.id));
});

test('deleting another score preserves the active score and selection', async () => {
  const { app } = await library();
  const first = app.createDocument('piano');
  const second = app.createDocument('violin');
  const event = app.insertNote();
  app.selectEvent(event.id);
  app.deleteDocument(first.id);
  assert.equal(app.getScore().id, second.id);
  assert.equal(app.selectedEventId, event.id);
  assert.equal(app.getLibrary().activeId, second.id);
  assert.throws(() => app.deleteDocument('missing-score'));
});

test('renaming and deleting folders preserves their scores and persists them as unfiled', async () => {
  const { app, storage } = await library();
  const folderId = app.createFolder('排练');
  const otherFolder = app.createFolder('演出');
  const first = app.createDocument('piano'); app.insertNote(); app.moveDocument(first.id, folderId);
  const second = app.createDocument('violin'); app.insertRest(); app.moveDocument(second.id, folderId);
  const music = app.getLibrary().documents.map(item => JSON.stringify(item.parts));
  app.renameFolder(folderId, '  每周排练  ');
  assert.equal(app.getLibrary().folders.find(folder => folder.id === folderId).name, '每周排练');
  assert.throws(() => app.renameFolder(folderId, '演出'));
  assert.throws(() => app.renameFolder(folderId, ''));
  assert.throws(() => app.renameFolder('missing-folder', '其他'));
  app.deleteFolder(folderId);
  assert.deepEqual(app.getLibrary().folders.map(folder => folder.id), [otherFolder]);
  assert.ok(app.getLibrary().documents.every(item => item.folderId === null));
  assert.deepEqual(app.getLibrary().documents.map(item => JSON.stringify(item.parts)), music);
  assert.equal(app.getScore().id, second.id);
  assert.throws(() => app.deleteFolder(folderId));
  await app.save();
  const { app: reopened } = await library(storage);
  assert.equal(reopened.getLibrary().documents.length, 2);
  assert.ok(reopened.getLibrary().documents.every(item => item.folderId === null));
});
