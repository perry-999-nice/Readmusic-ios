const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');

// Test-only DOM and virtual clock: production rendering and persistence run
// unchanged, while disk failure and completion ordering stay deterministic.
class Element {
  constructor(tag) { this.tagName = tag; this.childNodes = []; this.attributes = new Map(); this.dataset = {}; this.style = {}; this.listeners = new Map(); this.className = ''; this.value = ''; }
  get textContent() { return this._text === undefined ? this.childNodes.map(node => node.textContent).join('') : this._text; }
  set textContent(value) { this.childNodes = []; this._text = String(value); }
  set innerHTML(value) { this.childNodes = []; this._text = ''; this._html = value; }
  get innerHTML() { return this._html || ''; }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? { textContent: node } : node); }
  appendChild(node) { if (this._text !== undefined) { if (this._text) this.childNodes.push({ textContent: this._text }); delete this._text; } node.parentNode = this; this.childNodes.push(node); return node; }
  replaceChildren(...nodes) { this.childNodes = []; delete this._text; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return name === 'class' ? this.className : this.attributes.get(name) ?? null; }
  addEventListener(name, listener) { if (!this.listeners.has(name)) this.listeners.set(name, []); this.listeners.get(name).push(listener); }
  async click() { for (const listener of this.listeners.get('click') || []) await listener({ target: this, preventDefault() {} }); }
  get classList() { return { add: name => { if (!this.className.split(/\s+/).includes(name)) this.className += ' ' + name; }, remove: name => { this.className = this.className.split(/\s+/).filter(value => value !== name).join(' '); }, contains: name => this.className.split(/\s+/).includes(name), toggle: (name, on) => { const active = on === undefined ? !this.classList.contains(name) : on; this.classList[active ? 'add' : 'remove'](name); return active; } }; }
  matches(selector) {
    const tag = /^[\w-]+/.exec(selector)?.[0]; if (tag && tag !== this.tagName) return false;
    for (const [, name] of selector.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(name)) return false;
    for (const [, name, value] of selector.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']+)["']?)?\]/g)) if (this.getAttribute(name) === null || (value !== undefined && this.getAttribute(name) !== value)) return false;
    return true;
  }
  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/), last = parts.pop(), found = [];
    const visit = parent => { for (const node of parent.childNodes) if (node instanceof Element) { let matches = node.matches(last), ancestor = node.parentNode; for (let i = parts.length - 1; matches && i >= 0; i--) { while (ancestor && !ancestor.matches(parts[i])) ancestor = ancestor.parentNode; if (!ancestor) matches = false; else ancestor = ancestor.parentNode; } if (matches) found.push(node); visit(node); } };
    visit(this); return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

async function editor(options = {}) {
  const timers = new Map(); let now = 0, nextId = 0;
  const context = { module: { exports: {} }, require: createRequire(require.resolve('../web/app.js')), setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, at: now + delay }); return id; }, clearTimeout(id) { timers.delete(id); } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/app.js'), 'utf8'), context, { filename: 'app.js' });
  const document = { createElement: tag => new Element(tag) }, root = new Element('div');
  const window = { document, innerWidth: 390, innerHeight: 844, addEventListener() {}, matchMedia: () => ({ matches: true }) };
  const values = new Map(); const storage = options.storage === undefined ? { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) } : options.storage;
  const app = context.module.exports.createApp({ core: Core, notation: Notation, audio: Audio, document, window, root, ...options, storage });
  await app.initialize(); app.createDocument('piano');
  return { app, root, values, async advance(milliseconds) { now += milliseconds; const due = [...timers.entries()].filter(([, timer]) => timer.at <= now); for (const [id, timer] of due) { timers.delete(id); timer.callback(); } await settle(); } };
}

function nativeSave(save) { return { load: () => null, 'sync-config-get': () => null, save }; }
function footer(root) { return root.querySelector('.save-footer').textContent; }

test('explicit native save rejects a disk failure and keeps the editable document', async () => {
  const { app, root, values } = await editor({ native: nativeSave(async () => { throw new Error('disk full'); }) });
  app.updateMetadata({ title: 'Keep this score' });
  await assert.rejects(app.save(), /disk full/);
  assert.equal(app.getScore().title, 'Keep this score');
  assert.equal(JSON.parse(values.get('scorelab.library.v1')).documents[0].title, 'Keep this score');
  assert.match(footer(root), /失败|未保存/);
  assert.doesNotMatch(footer(root), /✓|已保存/);
});

test('failed autosave stays visible across edits and its retry control confirms a later success', async () => {
  let failing = true;
  const { app, root, advance } = await editor({ native: nativeSave(async () => { if (failing) throw new Error('disk unavailable'); return true; }) });
  app.updateMetadata({ title: 'Before retry' }); await advance(350);
  assert.match(footer(root), /失败|未保存/);
  app.updateMetadata({ title: 'After retry' }); app.setPanel('歌词');
  const notice = root.querySelector('[data-status]');
  assert.match(notice.textContent, /保存失败/);
  assert.equal(notice.style.opacity, '1', 'mobile error remains readable after the toast animation');
  assert.equal(root.querySelectorAll('[role="dialog"]').length, 0, 'saving never opens a modal while editing');
  failing = false;
  const retry = root.querySelector('[data-save-retry]'); assert.ok(retry);
  await retry.click();
  assert.match(footer(root), /✓|已保存/);
  assert.doesNotMatch(root.querySelector('[data-status]').textContent, /保存失败/);
  assert.equal(app.getScore().title, 'After retry');
});

test('browser quota failure is not reported as saved and a later save can recover', async () => {
  let full = true; const values = new Map();
  const storage = { getItem: key => values.get(key), setItem(key, value) { if (full) throw new Error('quota exceeded'); values.set(key, value); } };
  const { app, root } = await editor({ storage });
  app.updateMetadata({ title: 'Browser recovery' });
  assert.match(footer(root), /失败|未保存/);
  await assert.rejects(app.save(), /quota exceeded/);
  assert.equal(app.getScore().title, 'Browser recovery');
  full = false; await app.save();
  assert.match(footer(root), /✓|已保存/);
  assert.equal(JSON.parse(values.get('scorelab.library.v1')).documents[0].title, 'Browser recovery');
});

test('browser storage alone is a confirmed save destination', async () => {
  const { app, root, values } = await editor();
  app.updateMetadata({ title: 'Browser saved' });
  assert.equal(await app.save(), true);
  assert.match(footer(root), /✓|已保存/);
  assert.equal(JSON.parse(values.get('scorelab.library.v1')).documents[0].title, 'Browser saved');
});

test('an environment without any persistence rejects explicit save', async () => {
  const { app, root } = await editor({ storage: null });
  await assert.rejects(app.save(), /保存|存储|storage/i);
  assert.match(footer(root), /失败|未保存/);
});

test('native persistence continues when the optional browser cache is full', async () => {
  let saved;
  const { app, root } = await editor({ storage: { getItem: () => null, setItem() { throw new Error('quota exceeded'); } }, native: nativeSave(async ({ state }) => { saved = state; return true; }) });
  app.updateMetadata({ title: 'Native survives cache quota' });
  assert.equal(await app.save(), true);
  assert.equal(saved.documents[0].title, 'Native survives cache quota');
  assert.match(footer(root), /✓|已保存/);
});

test('native saves serialize snapshots and an old completion cannot mark newer edits saved', async () => {
  const writes = [];
  const { app, root, advance } = await editor({ native: nativeSave(({ state }) => { const completion = deferred(); writes.push({ title: state.documents[0].title, ...completion }); return completion.promise; }) });
  app.updateMetadata({ title: 'First revision' }); await advance(350);
  assert.equal(writes.length, 1);
  app.updateMetadata({ title: 'Latest revision' }); await advance(350);
  assert.equal(writes.length, 1, 'a second disk write must wait for the first one');
  assert.doesNotMatch(footer(root), /✓|已保存/);
  writes[0].resolve(true); await settle();
  assert.equal(writes.length, 2); assert.equal(writes[1].title, 'Latest revision');
  assert.doesNotMatch(footer(root), /✓|已保存/, 'older success does not confirm the pending latest revision');
  writes[1].resolve(true); await settle();
  assert.match(footer(root), /✓|已保存/);
});

test('explicit save waits for its queued revision and recovers after an older failure', async () => {
  const writes = [];
  const { app, root, advance } = await editor({ native: nativeSave(({ state }) => { const completion = deferred(); writes.push({ title: state.documents[0].title, ...completion }); return completion.promise; }) });
  app.updateMetadata({ title: 'Older revision' }); await advance(350);
  app.updateMetadata({ title: 'Explicit latest revision' });
  let finished = false; const saved = app.save().then(value => { finished = true; return value; }); await settle();
  assert.equal(writes.length, 1); assert.equal(finished, false);
  writes[0].reject(new Error('older write failed')); await settle();
  assert.equal(writes.length, 2); assert.equal(writes[1].title, 'Explicit latest revision');
  assert.equal(finished, false);
  writes[1].resolve(true); assert.equal(await saved, true);
  assert.match(footer(root), /✓|已保存/);
});
