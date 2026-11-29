'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Notation = require('../web/notation.js');

test('the photographed dense piano excerpt keeps two measures per editor system', () => {
  const Core = require('../web/core.js');
  const Reference = require('../web/reference-score.js');
  const doc = Reference.create(Core);
  const out = Notation.renderSVG(doc, { editorLayout: true, hideTimeSignature: true });
  assert.equal(out.systems.length, 3, 'six dense measures form the three photographed systems');
  assert.deepEqual(out.systems.map(system => [system.startMeasure, system.endMeasure]), [[0,1],[2,3],[4,5]]);
  assert.doesNotMatch(out.svg, /class="time-signature"/);
  const printed = Notation.renderSVG(doc);
  assert.match(printed.svg, /class="time-signature"/);
});

test('reference grand staff reserves the opening signature and prints verse labels as view furniture', () => {
  const Core = require('../web/core.js'), Reference = require('../web/reference-score.js');
  const doc = Reference.create(Core), before = JSON.stringify(doc);
  const out = Notation.renderSVG(doc, { editorLayout: true, showVerseNumbers: true });
  const measure = out.hitMap.find(hit => !hit.eventId && hit.measureId === doc.parts[0].measures[0].id);
  const firstBarScreenX = 16 + (measure.x + measure.width) * SCREEN_SCALE;
  assert.ok(Math.abs(firstBarScreenX - 209.3) < 2, 'first barline matches the photographed horizontal position');
  assert.equal((out.svg.match(/class="verse-number"/g) || []).length, 4);
  assert.match(out.svg, /class="grand-barline"/);
  assert.doesNotMatch(Notation.renderSVG(doc).svg, /class="verse-number"/);
  assert.equal(JSON.stringify(doc), before, 'verse numbers do not enter the saved lyric text');
});

const SCREEN_SCALE = 358 / 1000;

function note(id, staff = 1, lyrics = []) {
  return { id, type: 'note', duration: 4, dots: 0, voice: 1, staff,
    pitches: [{ midi: staff === 1 ? 72 : 48, step: 'C', octave: staff === 1 ? 5 : 3, alter: 0 }],
    lyrics, articulations: [], ornaments: [] };
}

function score() {
  return { title: 'Editor title', subtitle: 'Editor subtitle', composer: 'Composer name', lyricist: 'Lyricist name',
    key: 0, time: { beats: 4, beatType: 4 }, bpm: 75,
    page: { paper: 'A4', measuresPerSystem: 2, staffScale: 1, lyricSize: 16 },
    parts: [{ id: 'piano', name: 'Piano name', notation: 'stave', clef: 'treble', staves: 2,
      measures: [{ id: 'first', events: [note('upper'), note('lower', 2)] }] }], spanners: [] };
}

function staffLines(out) {
  return Array.from(out.svg.matchAll(/<line class="staff-line"[^>]* y1="([\d.]+)"[^>]*>/g), match => Number(match[1]));
}

function assertHitTargets(out, expectedEvents, expectedMeasures = 1) {
  assert.equal(out.hitMap.filter(hit => hit.eventId).length, expectedEvents);
  assert.equal(out.hitMap.filter(hit => !hit.eventId).length, expectedMeasures);
  assert.equal((out.svg.match(/class="event-hit"/g) || []).length, expectedEvents);
  assert.match(out.svg, /class="measure-hit"/);
  for (const hit of out.hitMap) {
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Number.isFinite(hit[key]), key);
    assert.ok(hit.width > 0 && hit.height > 0);
    assert.ok(hit.x >= 0 && hit.y >= 0);
    assert.ok(hit.x + hit.width <= out.width + .01);
    assert.ok(hit.y + hit.height <= out.height + .01);
  }
}

test('editor layout removes repeated document furniture and collapses its reserved space', () => {
  const doc = score();
  const before = JSON.stringify(doc);
  const printed = Notation.renderSVG(doc);
  const editor = Notation.renderSVG(doc, { editorLayout: true });
  for (const name of ['score-title', 'score-subtitle', 'score-composer', 'score-lyricist', 'part-label', 'page-number']) {
    assert.match(printed.svg, new RegExp('class="' + name + '"'));
    assert.doesNotMatch(editor.svg, new RegExp('class="' + name + '"'), name);
  }
  assert.equal(editor.systems[0].x, 123, 'first system keeps the measured reference indent without an instrument label');
  assert.ok(editor.systems[0].y < printed.systems[0].y, 'title no longer reserves vertical space');
  assert.match(editor.svg, /class="tempo"/);
  assert.equal(JSON.stringify(doc), before);
});

test('editor staff geometry matches a 358px screen when rendering the 1000-unit score', () => {
  const out = Notation.renderSVG(score(), { editorLayout: true, width: 1000 });
  const ys = staffLines(out);
  assert.equal(out.width, 1000);
  assert.equal(ys.length, 10);
  assert.ok(Math.abs((ys[1] - ys[0]) * SCREEN_SCALE - 4) < .01, 'staff lines are 4px apart');
  assert.ok(Math.abs((ys[4] - ys[0]) * SCREEN_SCALE - 16) < .01, 'each staff is 16px tall');
  assert.ok(Math.abs((ys[5] - ys[0]) * SCREEN_SCALE - 70) < .01, 'staff tops have a 70px baseline separation');
  assertHitTargets(out, 2);
});

test('editor selection preserves event interaction without painting an entire measure blue', () => {
  const out = Notation.renderSVG(score(), { editorLayout: true, selectedPartId: 'piano', selectedMeasureId: 'first', selectedEventId: 'upper' });
  assert.match(out.svg, /style="color:#000(?:000)?;/);
  assert.match(out.svg, /\.staff-line,\.tab-string\{stroke:#000(?:000)?;/);
  assert.doesNotMatch(out.svg, /\.measure\.selected>\.measure-hit\{fill:#edf5ff\}/);
  assert.match(out.svg, /class="measure selected"[^>]*data-measure="first"/);
  assert.match(out.svg, /class="event selected"[^>]*data-event="upper"/);
  assert.match(out.svg, /\.event\.selected>\.event-hit\{fill:#d6ebff/);
  assertHitTargets(out, 2);
});

test('additional lyric verses expand the staff separation instead of colliding with the lower staff', () => {
  const doc = score();
  const plain = Notation.renderSVG(doc, { editorLayout: true });
  doc.parts[0].measures[0].events[0].lyrics = ['一', '二', '三', '四', '五', '六'];
  const verses = Notation.renderSVG(doc, { editorLayout: true });
  const plainYs = staffLines(plain), verseYs = staffLines(verses);
  assert.ok(verseYs[5] - verseYs[0] > plainYs[5] - plainYs[0], 'more verses widen the staff gap');
  const lyricYs = Array.from(verses.svg.matchAll(/<text class="lyric"[^>]* y="([\d.]+)"/g), match => Number(match[1]));
  assert.equal(lyricYs.length, 6);
  assert.ok(lyricYs[5] < verseYs[5], 'the final lyric baseline stays above the lower staff');
  assertHitTargets(verses, 2);
});

test('long lyrics can expand the editor canvas while keeping every event target accessible', () => {
  const doc = score();
  doc.parts[0].measures[0].events = Array.from({ length: 8 }, (_, index) => Object.assign(note('lyric-' + index), { duration: 8 }));
  const plain = Notation.renderSVG(doc, { editorLayout: true });
  doc.parts[0].measures[0].events.forEach(event => { event.lyrics = ['A long lyric syllable requiring horizontal space']; });
  const lyrics = Notation.renderSVG(doc, { editorLayout: true });
  assert.ok(lyrics.width > plain.width, 'long lyrics retain readable horizontal spacing');
  assertHitTargets(lyrics, 8);
});

test('omitting editor layout preserves the existing printable geometry and color treatment', () => {
  const out = Notation.renderSVG(score(), { selectedMeasureId: 'first' });
  const ys = staffLines(out);
  assert.equal(out.width, 1000);
  assert.equal(out.systems[0].x, 116);
  assert.equal(out.systems[0].y, 117.2);
  assert.equal(ys[0], 154.2);
  assert.equal(ys[1] - ys[0], 10);
  assert.match(out.svg, /\.staff-line,\.tab-string\{stroke:#56606a;/);
  assert.match(out.svg, /\.measure\.selected>\.measure-hit\{fill:#edf5ff\}/);
  assert.match(out.svg, /style="color:#20272d;/);
});

test('editor tempo and first staff keep their reference positions despite fingering headroom', () => {
  const doc = score();
  doc.parts[0].measures[0].events.forEach(event => { event.fingering = '1'; });
  const out = Notation.renderSVG(doc, { editorLayout: true });
  const ys = staffLines(out);
  const tempoY = Number(out.svg.match(/<text class="tempo"[^>]* y="([\d.]+)"/)[1]);
  assert.ok(Math.abs(tempoY * SCREEN_SCALE - 8) < .01, 'tempo baseline stays at 8px');
  assert.ok(Math.abs(ys[0] * SCREEN_SCALE - 28) < .01, 'first staff stays at 28px');
});

test('each editor system uses its own lyric count for staff geometry and subsequent placement', () => {
  const doc = score();
  doc.parts[0].measures = Array.from({ length: 6 }, (_, index) => ({ id: 'measure-' + index,
    events: [note('upper-' + index, 1, index < 2 ? ['一', '二', '三', '四'] : ['词']), note('lower-' + index, 2)] }));
  const out = Notation.renderSVG(doc, { editorLayout: true });
  const ys = staffLines(out);
  const screenTops = [ys[0], ys[5], ys[20], ys[25], ys[40], ys[45]].map(y => y * SCREEN_SCALE);
  for (const [index, expected] of [28, 131, 183, 253, 305, 375].entries()) {
    assert.ok(Math.abs(screenTops[index] - expected) < .02, 'staff ' + index + ': ' + screenTops[index] + 'px');
  }
  assertHitTargets(out, 12, 6);
});

test('editor systems flow continuously beyond a paper page without blank page jumps', () => {
  const doc = score();
  doc.parts[0].measures = Array.from({ length: 30 }, (_, index) => ({ id: 'measure-' + index,
    events: [note('upper-' + index), note('lower-' + index, 2)] }));
  const out = Notation.renderSVG(doc, { editorLayout: true });
  assert.equal(out.systems.length, 15);
  assert.ok(out.systems.every(system => system.pageIndex === 0), 'editor systems share one continuous page');
  assert.doesNotMatch(out.svg, /class="page-rule"/);
  for (let index = 1; index < out.systems.length; index++) {
    assert.ok((out.systems[index].y - out.systems[index - 1].y) * SCREEN_SCALE < 130, 'no printable-page gap');
  }
  assert.ok(out.height > out.systems.at(-1).y + out.systems.at(-1).height);
  assertHitTargets(out, 60, 30);
});

test('cross-system ties follow the local lower staff after a four-verse system', () => {
  const doc = score();
  doc.parts[0].measures = Array.from({ length: 4 }, (_, index) => ({ id: 'measure-' + index,
    events: [note('upper-' + index, 1, index < 2 ? ['一', '二', '三', '四'] : ['词']), note('lower-' + index, 2)] }));
  doc.spanners = [{ id: 'lower-tie', type: 'tie', fromId: 'lower-1', toId: 'lower-2' }];
  const out = Notation.renderSVG(doc, { editorLayout: true });
  const starts = Array.from(out.svg.matchAll(/<g class="spanner"[^>]*data-span-type="tie"><path class="tie" d="M [\d.]+ ([\d.]+)/g), match => Number(match[1]));
  assert.equal(starts.length, 2);
  assert.ok(Math.abs(starts[1] * SCREEN_SCALE - 272.6) < .02, 'incoming tie uses the second system lower staff');
});
