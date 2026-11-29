const test = require('node:test');
const assert = require('node:assert/strict');
const Visuals = require('../web/editor-visuals.js');

test('compact text tools retain their screenshot line breaks and music terms', () => {
  const tempo = Visuals.getPanel('谱/调拍/速');
  const expression = Visuals.glyph(tempo.find(entry => entry.id === 'expression'));
  assert.equal((expression.match(/<text /g) || []).length, 2);
  assert.match(expression, />表情<\/text>/);
  assert.match(expression, />术语<\/text>/);
  const restoredTempo = Visuals.glyph(tempo.find(entry => entry.id === 'accelTempo'));
  assert.match(restoredTempo, />accel\.<\/text>/);
  assert.match(restoredTempo, />a tempo<\/text>/);
  for (const entry of Visuals.getPanel('临时记号')) {
    const markup = Visuals.glyph(entry);
    assert.match(markup, /<path /);
    assert.doesNotMatch(markup, /<text /);
  }
});

test('editor categories preserve the screenshot labels and line breaks', () => {
  assert.deepEqual(Visuals.categories, ['音符', '谱/调\n拍/速', '小节', '和弦', '线', '歌词', '指法', '临时\n记号', '装饰音', '奏法', '力度', '连音符']);
  assert.equal(Visuals.panelKey('谱/调\n拍/速'), '谱/调拍/速');
  assert.equal(Visuals.getPanel('谱/调\n拍/速').length, 13);
});

test('screenshot palettes preserve ordered symbol counts', () => {
  assert.equal(Visuals.getPanel('音符').length, 24);
  assert.equal(Visuals.getPanel('小节').length, 24);
  assert.equal(Visuals.getPanel('装饰音').length, 11);
  assert.equal(Visuals.getPanel('奏法').length, 23);
  assert.deepEqual(Visuals.getPanel('小节').slice(0, 4).map(x => x.label), ['前插小节', '后插小节', '删除小节', '弱起']);
  assert.deepEqual(Visuals.getPanel('奏法').slice(-4).map(x => x.label), ['呼吸记号', '琶音括号', '十字记号', '终止线型']);
});

test('every screenshot palette item has a renderable vector glyph', () => {
  for (const key of Object.keys(Visuals.panels)) {
    for (const entry of Visuals.panels[key]) {
      const rendered = Visuals.glyph(entry);
      assert.match(rendered, /^<svg /, `${key}/${entry.label} has an SVG`);
      assert.match(rendered, /viewBox="0 0 48 48"/);
    }
  }
});

test('top navigation and cursor actions use the same bounded icon canvas', () => {
  for (const name of ['back', 'original', 'notation', 'transpose', 'play', 'settings', 'share']) {
    assert.match(Visuals.navIcon(name), /class="nav-symbol"/);
    assert.match(Visuals.navIcon(name), /viewBox="0 0 48 48"/);
  }
  for (const name of ['left', 'right', 'up', 'down', 'undo', 'redo', 'delete']) {
    assert.match(Visuals.cursorIcon(name), /class="cursor-symbol"/);
  }
});

test('cursor glyphs retain the measured arrow, return, and backspace proportions', () => {
  // S02 dark-pixel extents at 390pt: arrows 12.7pt, returns 14.7pt,
  // backspace 19.7pt. A single uniform "large icon" rule oversizes arrows.
  const sources = {
    left: [6, 7, 22, 21], right: [6, 7, 22, 21],
    up: [7, 6, 21, 22], down: [7, 6, 21, 22],
    undo: [4, 4, 25, 24], redo: [3, 4, 24, 24], delete: [2, 6, 29, 24]
  };
  for (const [name, bounds] of Object.entries(sources)) {
      const markup = Visuals.cursorIcon(name);
      const matrix = markup.match(/<g transform="matrix\(([-\d.]+) 0 0 ([-\d.]+) ([-\d.]+) ([-\d.]+)\)"/);
      assert.ok(matrix, `${name} normalizes its source geometry`);
      const [, sx, sy, tx, ty] = matrix.map(Number);
      const [x0, y0, x1, y1] = bounds;
      const target = [x0 * sx + tx, y0 * sy + ty, x1 * sx + tx, y1 * sy + ty];
      const stroke = Number(markup.match(/<g[^>]+stroke-width="([\d.]+)"/)[1]);
      const visible = (Math.max(target[2] - target[0], target[3] - target[1]) + stroke * sx) * 27 / 48;
      const desired = name === 'delete' ? [18.7,20.5] : /^(undo|redo)$/.test(name) ? [13.8,15.4] : [12,13.5];
      assert.ok(visible >= desired[0] && visible <= desired[1], `${name} visible extent ${visible} CSS px`);
      assert.ok(Math.abs((target[0] + target[2]) / 2 - 24) <= 0.01, `${name} is horizontally centered`);
      assert.ok(Math.abs((target[1] + target[3]) / 2 - 24) <= 0.01, `${name} is vertically centered`);
  }
});

test('clef key meter tempo and grouping use independent vector paths without font glyphs', () => {
  for (const id of ['treble', 'key', 'meter', 'bass', 'tempo', 'group']) {
    const entry = Visuals.getPanel('谱/调拍/速').find(item => item.id === id);
    const markup = Visuals.glyph(entry);
    assert.match(markup, /<(?:path|ellipse|circle)\b/, id + ' has a drawn symbol');
    assert.doesNotMatch(markup, /<text\b/, id + ' does not depend on a platform music font');
    assert.match(markup, /viewBox="0 0 48 48"/);
  }
});
