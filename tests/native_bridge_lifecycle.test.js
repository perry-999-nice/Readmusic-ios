const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');

function host() {
  let now = 0, sequence = 0;
  const timers = new Map(), requests = [];
  const setTimeout = (callback, delay) => { const id = ++sequence; timers.set(id, { callback, at: now + delay }); return id; };
  const clearTimeout = id => timers.delete(id);
  const window = { addEventListener() {}, webkit: { messageHandlers: { score: { postMessage(message) { requests.push(message); } } } } };
  const sandbox = { module: { exports: {} }, require: require('node:module').createRequire(require.resolve('../web/app.js')), window, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, Buffer };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/app.js'), 'utf8'), sandbox);
  const app = sandbox.module.exports.createApp({ core: Core, notation: Notation, audio: Audio, window });
  app.createDocument('piano');
  const observe = promise => {
    const state = { kind: 'pending' };
    promise.then(value => Object.assign(state, { kind: 'resolved', value }), error => Object.assign(state, { kind: 'rejected', error }));
    return state;
  };
  async function advance(milliseconds) {
    const end = now + milliseconds;
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].at; next[1].callback();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    }
    now = end;
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }
  return { app, window, timers, requests, observe, advance };
}

test('PDF generation and its share window remain pending until native completion beyond 30 seconds', async () => {
  const h = host(), result = h.observe(h.app.exportPDF());
  const request = h.requests.find(row => row.action === 'pdf');
  assert.ok(request.payload.svg.includes('<svg'));
  await h.advance(120000);
  assert.equal(result.kind, 'pending', 'an open native PDF/share flow must not be abandoned by the JS watchdog');
  h.window.ScoreNative.resolve(request.id, true);
  await h.advance(0);
  assert.equal(result.kind, 'resolved');
  assert.equal(h.window.ScoreNative._pending.has(request.id), false);
});

test('file picker selection after a long user pause still imports the selected real document', async () => {
  const h = host(), result = h.observe(h.app.chooseImport({ click() { throw new Error('native picker required'); } }));
  const request = h.requests.find(row => row.action === 'pick');
  await h.advance(300000);
  assert.equal(result.kind, 'pending');
  const source = Core.createScore('violin'); source.title = 'Chosen after a pause';
  h.window.ScoreNative.resolve(request.id, { name: 'selected.json', base64: Buffer.from(Core.serialize(source)).toString('base64') });
  await h.advance(0);
  assert.equal(result.kind, 'resolved');
  assert.equal(h.app.getScore().title, 'Chosen after a pause');
});

test('native share cancellation after a long user pause is delivered and releases the pending request', async () => {
  const h = host(), result = h.observe(h.app.download({ name: 'score.mid', mime: 'audio/midi', data: new Uint8Array([1, 2, 3]) }));
  const request = h.requests.find(row => row.action === 'share');
  await h.advance(180000);
  assert.equal(result.kind, 'pending');
  h.window.ScoreNative.reject(request.id, 'User cancelled sharing');
  await h.advance(0);
  assert.equal(result.kind, 'rejected');
  assert.match(result.error.message, /cancelled/);
  assert.equal(h.window.ScoreNative._pending.has(request.id), false);
});

test('noninteractive native saves retain a bounded watchdog and can retry after timeout', async () => {
  const h = host(), result = h.observe(h.app.save());
  await h.advance(0);
  const request = h.requests.find(row => row.action === 'save');
  assert.ok(request);
  await h.advance(30000);
  assert.equal(result.kind, 'rejected');
  assert.match(result.error.message, /timed out/);
  assert.equal(h.window.ScoreNative._pending.has(request.id), false);
  const retry = h.observe(h.app.save()); await h.advance(0);
  const next = h.requests.filter(row => row.action === 'save').at(-1);
  h.window.ScoreNative.resolve(next.id, true); await h.advance(0);
  assert.equal(retry.kind, 'resolved');
  await h.advance(30000);
  assert.equal(retry.kind, 'resolved');
});
