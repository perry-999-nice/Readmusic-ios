const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Recognition = require('../web/recognition.js');
const Sync = require('../web/sync.js');
const ScoreApp = require('../web/app.js');

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

function recognizedEvent(midi, id) {
  return Object.assign(Core.makeNote(midi), { id: id || 'recognized-' + midi });
}

function staffImage() {
  const width = 160, height = 64, data = new Uint8Array(width * height).fill(255);
  const ink = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) data[y * width + x] = 0; };
  for (const y of [20, 25, 30, 35, 40]) for (let x = 5; x < width - 5; x++) ink(x, y);
  for (const [cx, cy] of [[40, 30], [90, 35]]) {
    for (let y = -2; y <= 2; y++) for (let x = -4; x <= 4; x++) if (x * x / 16 + y * y / 4 <= 1) ink(cx + x, cy + y);
  }
  return { width, height, data };
}

function toneWav(midi, seconds = 0.5, sampleRate = 8000) {
  const frames = Math.floor(seconds * sampleRate), out = new Uint8Array(44 + frames * 2), view = new DataView(out.buffer);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) out[offset + i] = value.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, out.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, frames * 2, true);
  const hz = 440 * Math.pow(2, (midi - 69) / 12);
  for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * hz * i / sampleRate) * 10000), true);
  return out;
}

test('image recognition imports editable notes and reports confidence for correction', async () => {
  const recognition = {
    recognizeImage(image) {
      assert.equal(image.fixture, 'staff');
      return { ok: true, confidence: 0.84, events: [recognizedEvent(71), Object.assign(recognizedEvent(67), { staff: 2 })], notes: [{ midi: 71, staff: 1 }, { midi: 67, staff: 2 }], diagnostics: { staffCount: 2 } };
    }
  };
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, recognition, storage: memoryStorage() });
  await app.initialize();
  const result = await app.recognizeImage({ fixture: 'staff' });
  assert.equal(result.score.parts[0].measures[0].events.length, 2);
  assert.deepEqual(result.score.parts[0].measures[0].events.map(event => event.pitches[0].midi), [71, 67]);
  assert.deepEqual(result.score.parts[0].measures[0].events.map(event => event.staff), [1, 2]);
  assert.deepEqual(Core.validateScore(result.score), []);
  assert.match(app.status, /84%|校对/);
});

test('audio WAV recognition imports score events into the normal editable library', async () => {
  const recognition = {
    recognizeAudioWav(bytes) {
      assert.equal(bytes[0], 82);
      return { ok: true, confidence: 0.91, events: [recognizedEvent(69)], notes: [{ midi: 69, start: 0, end: 0.5, confidence: 0.91 }], diagnostics: { method: 'test' } };
    }
  };
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, recognition, storage: memoryStorage() });
  await app.initialize();
  const result = await app.recognizeAudioWav(new Uint8Array([82, 73, 70, 70]));
  assert.equal(result.score.parts[0].measures[0].events[0].pitches[0].midi, 69);
  assert.match(app.getScore().title, /音频/);
});

test('real image recognition is wired through the app into an editable score', async () => {
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, recognition: Recognition, storage: memoryStorage() });
  await app.initialize();
  const result = await app.recognizeImage(staffImage());
  assert.deepEqual(result.score.parts[0].measures[0].events.map(event => event.pitches[0].midi), [71, 67]);
  assert.deepEqual(result.score.parts[0].measures[0].events.map(event => event.staff), [1, 1]);
  assert.deepEqual(Core.validateScore(result.score), []);
  assert.match(app.getScore().title, /图片/);
});

test('real audio recognition is wired through the app into an editable score', async () => {
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, recognition: Recognition, storage: memoryStorage() });
  await app.initialize();
  const result = await app.recognizeAudioWav(toneWav(69), { bpm: 120 });
  assert.equal(result.score.parts[0].measures[0].events[0].pitches[0].midi, 69);
  assert.deepEqual(Core.validateScore(result.score), []);
  assert.match(app.getScore().title, /音频/);
});

test('sync snapshot import merges local and remote copies and preserves both sides of conflicts', async () => {
  const storage = memoryStorage();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage });
  await app.initialize();
  const score = app.createDocument('piano');
  app.updateMetadata({ title: '基准曲谱' });
  const base = app.exportSyncSnapshot();
  app.updateMetadata({ title: '本机修改' });
  const remote = Sync.parseSnapshot(base.data);
  remote.revision += 1;
  remote.library.documents[0].subtitle = '另一台设备修改';
  const remoteText = Sync.createSnapshot(remote.library, { revision: remote.revision });
  const result = app.mergeSyncSnapshot(remoteText);
  assert.equal(result.conflicts.length, 1);
  const copies = app.getLibrary().documents.filter(item => item.id === score.id || /冲突副本/.test(item.title));
  assert.ok(copies.some(item => item.title === '本机修改'));
  assert.ok(copies.some(item => item.subtitle === '另一台设备修改'));
  assert.match(app.status, /冲突|同步/);
});

test('cloud snapshot import rejects malformed data without replacing the local library', async () => {
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage: memoryStorage() });
  await app.initialize();
  const score = app.createDocument('guitar');
  assert.throws(() => app.mergeSyncSnapshot('{bad json'), /snapshot|JSON|invalid/i);
  assert.equal(app.getLibrary().documents[0].id, score.id);
});

test('native sharing converts video Blob bytes before base64 transfer', async () => {
  let shared = null;
  const app = ScoreApp.createApp({
    core: Core, notation: Notation, audio: Audio, storage: memoryStorage(),
    native: { share(payload) { shared = payload; return true; } }
  });
  await app.initialize();
  const bytes = new Uint8Array([0, 1, 2, 255]);
  await app.download({ name: 'Score.webm', mime: 'video/webm', data: new Blob([bytes]) });
  assert.equal(shared.name, 'Score.webm');
  assert.equal(shared.mime, 'video/webm');
  assert.deepEqual([...Buffer.from(shared.base64, 'base64')], [...bytes]);
});
