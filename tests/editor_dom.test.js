const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const Visuals = require('../web/editor-visuals.js');
const ScoreApp = require('../web/app.js');

// This deliberately small DOM is test-only. It exercises the production DOM
// construction and click listeners; it does not pretend to calculate layout.
class TextNode {
  constructor(text) { this.textContent = text; this.parentNode = null; }
}
const dataKey = name => name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
class Element {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toLowerCase(); this.ownerDocument = ownerDocument;
    this.parentNode = null; this.childNodes = []; this.attributes = new Map();
    this.className = ''; this.dataset = {}; this.style = {}; this.value = '';
    this.hidden = false; this.open = false; this.disabled = false; this.listeners = new Map();
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
      toggle: (name, force) => {
        const enabled = force === undefined ? !this.classList.contains(name) : force;
        if (enabled) this.classList.add(name); else this.classList.remove(name);
        return enabled;
      }
    };
  }
  get children() { return this.childNodes.filter(node => node instanceof Element); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(new TextNode(String(value))); }
  get innerHTML() { return this._innerHTML || ''; }
  set innerHTML(markup) {
    this.replaceChildren(); this._innerHTML = String(markup);
    const stack = [this];
    for (const token of this._innerHTML.match(/<[^>]*>|[^<]+/g) || []) {
      if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      if (token.startsWith('<!')) continue;
      if (!token.startsWith('<')) { stack[stack.length - 1].append(token); continue; }
      const name = /^<\s*([\w:-]+)/.exec(token)?.[1];
      if (!name) continue;
      const child = new Element(name, this.ownerDocument);
      const attributes = token.slice(token.indexOf(name) + name.length, token.length - 1);
      for (const match of attributes.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        child.setAttribute(match[1], match[2] ?? match[3] ?? match[4] ?? '');
      }
      stack[stack.length - 1].appendChild(child);
      if (!token.endsWith('/>') && !['input', 'br', 'hr', 'img', 'meta', 'link'].includes(name)) stack.push(child);
    }
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node instanceof Element || node instanceof TextNode ? node : new TextNode(String(node))); }
  appendChild(node) {
    if (node.parentNode) node.remove();
    node.parentNode = this; this.childNodes.push(node); return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = []; this._innerHTML = '';
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes; siblings.splice(siblings.indexOf(this), 1); this.parentNode = null;
  }
  setAttribute(name, value) {
    value = String(value); this.attributes.set(name, value);
    if (name === 'class') this.className = value;
    if (name.startsWith('data-')) this.dataset[dataKey(name)] = value;
  }
  getAttribute(name) {
    if (name === 'class') return this.className;
    if (name.startsWith('data-')) return this.dataset[dataKey(name)] ?? null;
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) { this.attributes.delete(name); if (name.startsWith('data-')) delete this.dataset[dataKey(name)]; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  async click() {
    if (this.disabled) return;
    for (const listener of this.listeners.get('click') || []) await listener({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
  }
  matches(selector) {
    const tag = /^[\w:-]+/.exec(selector)?.[0];
    if (tag && this.tagName !== tag.toLowerCase()) return false;
    for (const [, name] of selector.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(name)) return false;
    for (const [, name, expected] of selector.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']+)["']?)?\]/g)) {
      const actual = this.getAttribute(name);
      if (actual === null || (expected !== undefined && actual !== expected)) return false;
    }
    return true;
  }
  closest(selector) { for (let at = this; at; at = at.parentNode) if (at instanceof Element && at.matches(selector)) return at; return null; }
  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/), last = parts.pop(), found = [];
    const matchesChain = node => {
      if (!node.matches(last)) return false;
      let ancestor = node.parentNode;
      for (let i = parts.length - 1; i >= 0; i--) {
        while (ancestor && !ancestor.matches(parts[i])) ancestor = ancestor.parentNode;
        if (!ancestor) return false;
        ancestor = ancestor.parentNode;
      }
      return true;
    };
    const visit = parent => { for (const child of parent.children) { if (matchesChain(child)) found.push(child); visit(child); } };
    visit(this); return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

async function editor(options = {}) {
  const document = { createElement(tag) { return new Element(tag, document); } };
  document.body = document.createElement('body');
  const root = document.createElement('div'); document.body.appendChild(root);
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const window = { document, innerWidth: 390, innerHeight: 844, addEventListener() {}, matchMedia: query => ({ matches: query.includes('620'), addEventListener() {} }) };
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio, visuals: Visuals, document, window, root, storage, ...options });
  await app.initialize(); app.createDocument('piano');
  return { app, root, window, document };
}

function buttons(root) { return root.querySelectorAll('button'); }
function buttonByLabel(root, label) { return buttons(root).find(node => node.getAttribute('aria-label') === label); }

test('editor settings expose real page layout and MIDI controls', async () => {
  const { root } = await editor();
  await buttonByLabel(root, '设置').click();
  const settings = root.querySelector('[role="dialog"]');
  assert.equal(settings.getAttribute('aria-label'), '乐谱设置');
  assert.ok(buttonByLabel(settings, '纸张与版式'));
  assert.ok(buttonByLabel(settings, 'MIDI 输入'));
  await buttonByLabel(settings, '纸张与版式').click();
  assert.ok(root.querySelector('[role="dialog"] select'), 'layout controls are available on phones');
});

test('a score without an attached source does not falsely claim to switch to the original', async () => {
  const { app, root } = await editor();
  await buttonByLabel(root, '原谱视图').click();
  assert.match(app.status, /没有|未关联|暂无/);
  assert.doesNotMatch(app.status, /已切换/);
});

const sourcePNG = () => ({ mime: 'image/png', width: 1, height: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLp8AAAAASUVORK5CYII=' });

test('original button displays the attached image in the paper and returns to the same editable score', async () => {
  const { app, root } = await editor(); app.insertNote(); const before = app.getScore();
  app.attachSourceImage(sourcePNG());
  await buttonByLabel(root, '原谱视图').click();
  const image = root.querySelector('.paper-scroll .original-source-image');
  assert.ok(image, 'source image occupies the paper area'); assert.equal(image.getAttribute('src'), sourcePNG().dataUrl);
  assert.equal(root.querySelector('.paper-scroll .score-svg'), null, 'the source and editable paper do not overlap');
  assert.equal(buttonByLabel(root, '原谱视图').getAttribute('aria-pressed'), 'true');
  await buttonByLabel(root, '原谱视图').click();
  assert.ok(root.querySelector('.paper-scroll .score-svg')); assert.equal(root.querySelector('.original-source-image'), null);
  assert.deepEqual(app.getScore().parts, before.parts); assert.equal(app.getScore().id, before.id);
  assert.equal(buttonByLabel(root, '原谱视图').getAttribute('aria-pressed'), 'false');
});

test('original view zoom is bounded and switching documents resets the source view', async () => {
  const { app, root } = await editor(); app.attachSourceImage(sourcePNG());
  await buttonByLabel(root, '原谱视图').click();
  for (let i = 0; i < 30; i++) await buttonByLabel(root, '放大原谱').click();
  assert.equal(root.querySelector('.original-zoom-value').textContent, '400%');
  assert.equal(buttonByLabel(root, '放大原谱').disabled, true);
  for (let i = 0; i < 30; i++) await buttonByLabel(root, '缩小原谱').click();
  assert.equal(root.querySelector('.original-zoom-value').textContent, '25%');
  assert.equal(buttonByLabel(root, '缩小原谱').disabled, true);
  await buttonByLabel(root, '原谱适合宽度').click();
  assert.equal(root.querySelector('.original-zoom-value').textContent, '100%');
  app.createDocument('piano'); assert.equal(root.querySelector('.original-source-image'), null);
  assert.ok(root.querySelector('.paper-scroll .score-svg'));
});

test('existing scores expose an explicit local source association input', async () => {
  const { root } = await editor(); await buttonByLabel(root, '设置').click();
  assert.ok(buttonByLabel(root.querySelector('[role="dialog"]'), '关联原谱图片'));
});

test('a source selected for one score cannot be attached to another score after slow image decoding', async () => {
  const { app, root, window, document } = await editor(); const targetId = app.getScore().id;
  const encodedJPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyuiiivYOI/9k=';
  let pendingImage;
  window.Image = class { constructor() { pendingImage = this; this.width = 2; this.height = 3; } };
  window.URL = { createObjectURL: () => 'blob:source-fixture', revokeObjectURL() {} };
  const createElement = document.createElement.bind(document);
  document.createElement = tag => tag !== 'canvas' ? createElement(tag) : {
    width:0, height:0,
    getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: () => ({ data:new Uint8Array(24).fill(255) }) }),
    toDataURL: () => 'data:image/jpeg;base64,' + encodedJPEG
  };
  await buttonByLabel(root, '设置').click();
  const input = root.querySelector('[aria-label="选择要关联的原谱图片"]');
  const bytes = Buffer.from(sourcePNG().dataUrl.split(',')[1], 'base64');
  input.files = [{ type:'image/png', size:bytes.length, arrayBuffer:async()=>bytes }];
  const decoding = input.listeners.get('change')[0]({target:input});
  await Promise.resolve(); assert.ok(pendingImage, 'the real file reader is waiting for image decode');
  app.createDocument('piano'); const otherId = app.getScore().id; assert.notEqual(otherId,targetId);
  pendingImage.onload(); await decoding;
  assert.equal(app.getScore().id,otherId); assert.equal(app.getScore().sourceImage,undefined,'late decode cannot alter the other open score');
  assert.equal(app.getLibrary().documents.find(row=>row.id===targetId).sourceImage,undefined,'cancelled source association leaves its old score untouched');
  assert.match(app.status,/取消|改变|重新选择/);
});

test('pickup palette accepts fractional beats without changing the following meter', async () => {
  const { app, root } = await editor(); app.setPanel('小节');
  await buttonByLabel(root, '弱起').click();
  const dialog = root.querySelector('[role="dialog"]');
  dialog.querySelector('input').value = '1/2';
  await buttonByLabel(dialog, '确定').click();
  const score = app.getScore(), part = score.parts[0];
  assert.deepEqual(Core.measureCapacity(score,part.id,part.measures[0].id), {n:1,d:2});
  assert.deepEqual(Core.effectiveTime(score,part.id,part.measures[1].id), {beats:4,beatType:4});
  app.setInput({duration:4}); const note = app.insertNote();
  assert.equal(app.getScore().parts[0].measures[0].events.length,0,'quarter note does not overfill an eighth-note pickup');
  assert.equal(app.getScore().parts[0].measures[1].events[0].id,note.id);
});

test('multi-rest palette creates a true 3/4 rest group with one undo', async () => {
  const { app, root } = await editor(); app.updateMetadata({time:{beats:3,beatType:4}}); app.setPanel('小节');
  await buttonByLabel(root, '多小节休止').click();
  const dialog = root.querySelector('[role="dialog"]'); dialog.querySelector('input').value='3';
  await buttonByLabel(dialog, '确定').click();
  const score=app.getScore();
  assert.equal(score.parts[0].measures.length,6);
  assert.equal(score.parts[0].measures[0].multipleRest,3);
  assert.match(app.render().svg,/<g class="multiple-rest">/);
  assert.match(app.render().svg,/<text class="multiple-rest-count"[^>]*>3<\/text>/);
  app.undo(); assert.equal(app.getScore().parts[0].measures.length,4);
  assert.equal(app.getScore().parts[0].measures[0].events.length,0);
});

test('navigation palette writes real measure instructions without requiring a selected note', async () => {
  const {app,root}=await editor(); app.setPanel('小节');
  await buttonByLabel(root,'D.C. al Fine').click();
  let measure=app.getScore().parts[0].measures[0];
  assert.equal(measure.events.length,0);
  assert.deepEqual(measure.navigation.jump,{kind:'dc',until:'fine'});
  await buttonByLabel(root,'Fine').click();
  assert.equal(app.getScore().parts[0].measures[0].navigation.fine,true);
  app.undo(); assert.equal(app.getScore().parts[0].measures[0].navigation.fine,undefined);
  assert.deepEqual(app.getScore().parts[0].measures[0].navigation.jump,{kind:'dc',until:'fine'});
});

test('phone editor renders all seven top actions as vector icons', async () => {
  const { root } = await editor();
  const header = root.querySelector('.editor-topbar');
  assert.ok(header, 'production editor header is mounted');
  const labels = ['返回曲库', '原谱视图', '切换五线谱和简谱', '升高一个半音', '播放', '设置', '分享和导出'];
  const actions = labels.map(label => buttonByLabel(header, label));
  assert.ok(actions.every(Boolean), 'all seven phone actions are present');
  for (let i = 0; i < labels.length; i++) {
    assert.ok(actions[i].querySelector('svg'), labels[i] + ' needs a vector icon');
    assert.equal(actions[i].closest('.desktop-editor-action'), null, labels[i] + ' must not be hidden on phones');
  }
});

const screenshotPanels = {
  '音符': ['vibrato','triplet','dynamics','move','whole','half','quarter','flagDown','beamedPair','beamRun','slur','accent','eighth','sixteenth','thirtysecond','tie','more','ornament','accidentals','hand','sixtyfourth','dotted','rests','chord'],
  '谱/调拍/速': ['treble','key','meter','bass','tempo','expression','tempoText','accel','accelTempo','rit','ritTempo','text','group'],
  '小节': ['measureInsertBefore','measureInsertAfter','measureDelete','upbeat','endingFirst','endingSecond','multiRest','doubleBar','finalBar','repeatStart','repeatEnd','repeatBoth','lineBreak','dc','dcFine','dcCoda','ds','dsFine','dsCoda','toCodaSign','toCoda','coda','segno','fine'],
  '装饰音': ['turn','invertedTurn','trill','mordent','invertedMordent','longMordent','mordentVariant','gracePair','graceUp','graceDown','graceTwoUp'],
  '奏法': ['staccato','staccText','arcDot','marcato','accentMark','tenuto','marcatoCaret','waveVertical','waveUp','waveDown','slurTwo','slurThree','pedal','pizz','arco','openCircle','waveShort','waveLong','conSord','breath','arpeggioBracket','crossMark','endingBar']
};
for (const [category, expected] of Object.entries(screenshotPanels)) {
  test('mounted ' + category + ' palette keeps the screenshot count and order', async () => {
    const { app, root } = await editor(); app.setPanel(category);
    const grid = root.querySelector('.symbol-grid');
    assert.ok(grid, 'production symbol grid exists');
    const cells = grid.children.filter(node => node.tagName === 'button');
    assert.equal(cells.length, expected.length, category + ' screenshot cell count');
    assert.deepEqual(cells.map(cell => cell.dataset.visualId), expected, category + ' screenshot cell order');
    for (const cell of cells) assert.ok(cell.querySelector('svg'), 'rendered cell needs its vector glyph');
  });
}

test('keyboard is the unique note-category entry and activates the real note panel', async () => {
  const { app, root } = await editor(); app.setPanel('小节');
  let categories = root.querySelector('.category-tabs');
  const keyboard = buttonByLabel(categories, '音符和键盘');
  assert.ok(keyboard, 'keyboard tab exists');
  assert.equal(categories.querySelectorAll('.keyboard-tab').length, 1, 'one keyboard tab');
  assert.equal(buttons(categories).filter(node => node.textContent.replace(/\s+/g, '') === '音符').length, 0, 'no duplicate text note tab');
  await keyboard.click();
  assert.equal(app.category, '音符');
  categories = root.querySelector('.category-tabs');
  assert.equal(categories.querySelectorAll('.keyboard-tab').length, 1);
});

test('phone share action opens an export menu accessible on the phone', async () => {
  const { root } = await editor();
  const share = buttonByLabel(root.querySelector('.editor-topbar'), '分享和导出');
  assert.ok(share); await share.click();
  const menu = root.querySelectorAll('[role=dialog]').find(node => node.getAttribute('aria-label') === '分享和导出');
  assert.ok(menu, 'share opens an accessible export dialog');
  assert.equal(menu.getAttribute('aria-modal'), 'true');
  for (let at = menu; at; at = at.parentNode) {
    assert.equal(at.hidden, false, 'export menu has no hidden ancestor');
    assert.equal(at.classList.contains('desktop-editor-action'), false, 'opened exports are not desktop-only');
  }
  const items = menu.querySelectorAll('.export-item');
  assert.ok(items.some(node => node.textContent === 'MP3 音频'));
  assert.ok(items.some(node => node.textContent === '视频（WebM/MP4）'));
  await buttonByLabel(menu, '关闭分享和导出').click();
  assert.equal(root.querySelectorAll('[role=dialog]').length, 0, 'close button dismisses the real dialog');
});

test('image recognition from the demonstration editor creates a clean editable result', async () => {
  const recognition = { recognizeImage() { return { ok: true, confidence: 0.9, events: [Core.makeNote(69), Core.makeNote(67)] }; } };
  const { app, root } = await editor({ referenceDemo: true, recognition });
  const demoEvents = app.getScore().parts.flatMap(part => part.measures.flatMap(measure => measure.events));
  assert.ok(demoEvents.length > 2, 'demonstration editor is populated before recognition');
  await app.recognizeImage({ fixture: 'image' });
  const result = app.getScore();
  const recognizedEvents = result.parts.flatMap(part => part.measures.flatMap(measure => measure.events));
  assert.deepEqual(recognizedEvents.map(event => event.pitches[0].midi), [69, 67], 'reference demo notes do not leak into recognized score');
  assert.deepEqual(Core.validateScore(result), []);
  assert.ok(root.querySelector('.editor-topbar'), 'recognition result remains mounted in the live editor');
});

test('phone duration palette and piano keys insert editable notes', async () => {
  const { app, root } = await editor();
  await root.querySelectorAll('.symbol-button').find(node => node.dataset.visualId === 'eighth').click();
  assert.ok(root.querySelector('.piano-keyboard'), 'choosing a duration exposes pitch entry');
  await buttonByLabel(root, 'C4').click();
  const notes = app.getScore().parts[0].measures.flatMap(measure => measure.events);
  assert.equal(notes.length, 1, 'pressing a piano key inserts the selected pitch');
  assert.equal(notes[0].pitches[0].midi, 60);
  assert.equal(notes[0].duration, 8);
  app.undo();
  assert.equal(app.getScore().parts[0].measures[0].events.length, 0);
});
