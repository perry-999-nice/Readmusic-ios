const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Sync = require('../web/sync.js');
const App = require('../web/app.js');

// A real, complete 1 × 1 PNG; expectations do not use the validator under test.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLp8AAAAASUVORK5CYII=';
const source = () => ({ mime: 'image/png', width: 1, height: 1, dataUrl: 'data:image/png;base64,' + png });
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyuiiivYOI/9k=';
function storageFixture() { const rows = new Map(); return { getItem: key => rows.get(key) || null, setItem: (key, value) => rows.set(key, String(value)) }; }
async function editor(storage = storageFixture(), options = {}) {
  const app = App.createApp({ core: Core, notation: Notation, audio: Audio, sync: Sync, storage, ...options });
  await app.initialize(); return { app, storage };
}

test('attaching, replacing and removing a source image are immutable single undo steps', () => {
  const score = Core.createScore('piano'), history = new Core.History(score), first = source();
  const attached = history.execute({ type: 'source-image', sourceImage: first });
  assert.deepEqual(attached.sourceImage, first); assert.equal(score.sourceImage, undefined);
  first.width = 99; assert.equal(history.score.sourceImage.width, 1, 'command input cannot mutate history');
  assert.equal(history.undo().sourceImage, undefined); assert.equal(history.canUndo, false);
  assert.deepEqual(history.redo().sourceImage, source());
  const replacement = { mime:'image/jpeg', width:2, height:3, dataUrl:'data:image/jpeg;base64,'+jpeg };
  history.execute({ type:'source-image', sourceImage:replacement });
  assert.deepEqual(history.score.sourceImage,replacement); assert.deepEqual(history.undo().sourceImage,source());
  assert.deepEqual(history.redo().sourceImage,replacement);
  history.execute({ type: 'source-image', sourceImage: null });
  assert.equal(history.score.sourceImage, undefined); assert.deepEqual(history.undo().sourceImage, replacement);
});

test('source images survive JSON, persisted library reopening, backup import and NAS sync', async () => {
  const { app, storage } = await editor(); app.createDocument('piano'); app.attachSourceImage(source());
  const id = app.getScore().id; await app.save();
  assert.deepEqual(Core.deserialize(app.exportFile('json').data).sourceImage, source());
  const reopened = (await editor(storage)).app; assert.equal(reopened.getScore().id, id);
  assert.deepEqual(reopened.getScore().sourceImage, source());
  const backup = reopened.exportSyncSnapshot().data, imported = (await editor()).app;
  imported.mergeSyncSnapshot(backup); imported.openDocument(id);
  assert.deepEqual(imported.getScore().sourceImage, source());
  let remoteText = null;
  await reopened.syncNow({ load: async () => ({ snapshot: remoteText, etag: null }), save: async text => { remoteText = text; return { saved: true }; } });
  assert.deepEqual(Sync.parseSnapshot(remoteText).library.documents[0].sourceImage, source());
});

test('a real JPEG attachment roundtrips and an unbounded or truncated JPEG cannot masquerade as one', () => {
  const image = { mime: 'image/jpeg', width: 2, height: 3, dataUrl: 'data:image/jpeg;base64,' + jpeg };
  const score = Core.applyCommand(Core.createScore('piano'), { type: 'source-image', sourceImage: image });
  assert.deepEqual(Core.deserialize(Core.serialize(score)).sourceImage, image);
  for (const dataUrl of [image.dataUrl.slice(0, -4), 'data:image/jpeg;base64,' + Buffer.from([255,216,255,217]).toString('base64')]) {
    assert.throws(() => Core.applyCommand(score, { type: 'source-image', sourceImage: { ...image, dataUrl } }), /source image/i);
  }
});

test('image file input rejects SVG, MIME-spoofing and overlarge files before image decoding', async () => {
  const { app } = await editor();
  for (const file of [
    { type:'image/svg+xml',size:30,arrayBuffer:async()=>Buffer.from('<svg onload="alert(1)"/>') },
    { type:'image/png',size:30,arrayBuffer:async()=>Buffer.from('<svg onload="alert(1)"/>') },
    { type:'image/jpeg',size:Buffer.from(png,'base64').length,arrayBuffer:async()=>Buffer.from(png,'base64') },
    { type:'image/png',size:16*1024*1024+1,arrayBuffer:async()=>Buffer.from(png,'base64') }
  ]) await assert.rejects(app.readImageFile(file), /PNG|JPEG|格式|超过/);
  assert.equal(app.getLibrary().documents.length,0);
});

test('image recognition automatically attaches its sanitized preview and audio does not inherit one', async () => {
  const recognition = { recognizeImage: () => ({ ok: true, events: [Core.makeNote(69)] }), recognizeAudioWav: () => ({ ok: true, events: [Core.makeNote(60)] }) };
  const { app } = await editor(undefined, { recognition });
  const result = await app.recognizeImage({ width: 1, height: 1, data: new Uint8Array([255]), sourceImage: source() });
  assert.deepEqual(result.score.sourceImage, source()); assert.deepEqual(app.getLibrary().documents[0].sourceImage, source());
  await app.recognizeAudioWav(new Uint8Array([1])); assert.equal(app.getScore().sourceImage, undefined);
});

test('invalid recognition previews fail before creating a library document', async () => {
  const { app } = await editor(undefined, { recognition: { recognizeImage: () => ({ ok: true, events: [Core.makeNote(60)] }) } });
  await assert.rejects(app.recognizeImage({ sourceImage: { ...source(), dataUrl: 'javascript:alert(1)' } }), /source|image|原谱|图片/i);
  assert.equal(app.getLibrary().documents.length, 0);
});

test('attachments reject remote, SVG, script, malformed base64, MIME confusion and dishonest dimensions', () => {
  const invalid = [
    { ...source(), dataUrl: 'https://invalid.example/score.png' },
    { mime: 'image/svg+xml', width: 1, height: 1, dataUrl: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64') },
    { ...source(), dataUrl: 'javascript:alert(1)' },
    { ...source(), dataUrl: source().dataUrl + '\n' },
    { ...source(), dataUrl: 'data:image/png;base64,!!!!' },
    { ...source(), dataUrl: 'data:image/png;base64,AAAA' },
    { ...source(), dataUrl: 'data:image/png;base64,' + png.slice(0,-2) + 'J=' },
    { ...source(), dataUrl: 'data:image/png;base64,' + Buffer.concat([Buffer.from(png,'base64'), Buffer.from('<script>alert(1)</script>')]).toString('base64') },
    { ...source(), mime: 'image/jpeg' },
    { ...source(), dataUrl: 'data:image/jpeg;base64,' + png, mime: 'image/jpeg' },
    { ...source(), width: 2 }, { ...source(), height: 0 },
    { ...source(), onload: 'alert(1)' },
    { ...source(), dataUrl: 'data:image/png;base64,' + Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }
  ];
  for (const attachment of invalid) {
    const score = Core.createScore('piano'); score.sourceImage = attachment;
    assert.ok(Core.validateScore(score).length > 0, 'unsafe attachment rejected');
    assert.throws(() => Core.deserialize(JSON.stringify(score)), /source|image/i);
    const history = new Core.History(Core.createScore('piano'));
    assert.throws(() => history.execute({ type: 'source-image', sourceImage: attachment }), /source|image/i);
    assert.equal(history.canUndo, false, 'invalid attachment cannot create a partial undo step');
  }
});

test('valid-looking PNG headers exceeding the attachment dimensions or pixel budget are rejected', () => {
  for (const [width, height] of [[4097,1], [2049,2048]]) {
    const bytes = Buffer.from(png, 'base64'); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
    const score = Core.createScore('piano'); score.sourceImage = { mime: 'image/png', width, height, dataUrl: 'data:image/png;base64,' + bytes.toString('base64') };
    assert.throws(() => Core.serialize(score), /source|image/i);
  }
});

test('attaching a source does not change editable SVG export layout or insert an image into SVG', async () => {
  const { app } = await editor(); app.createDocument('piano'); const before = app.exportFile('svg').data;
  app.attachSourceImage(source());
  assert.equal(app.exportFile('svg').data, before); assert.doesNotMatch(app.render().svg, /<image|data:image/);
});
