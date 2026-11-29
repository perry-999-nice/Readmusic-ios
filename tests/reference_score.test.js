'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../web/core.js');
const fixturePath = path.join(__dirname, '../web/reference-score.js');

function reference() {
  assert.ok(fs.existsSync(fixturePath), 'editable reference fixture must exist');
  return require(fixturePath);
}
function notes(score, measure, staff) {
  return score.parts[0].measures[measure].events.filter(event => event.staff === staff);
}
function rhythm(events) {
  return events.map(event => [event.type === 'rest' ? null : event.pitches[0].midi, event.duration, event.dots]);
}

test('reference creates independent validated editable piano scores in Node and browser', () => {
  const R = reference(), a = R.create(C), b = R.create(C);
  assert.deepEqual(C.validateScore(a), []);
  assert.equal(a.parts.length, 1);
  assert.equal(a.parts[0].staves, 2);
  assert.equal(a.parts[0].instrument, 'piano');
  assert.deepEqual([a.title, a.subtitle, a.composer, a.lyricist], ['', '', '', '']);
  assert.deepEqual([a.key, a.bpm, a.time.beats, a.time.beatType, a.page.measuresPerSystem], [2, 75, 4, 4, 2]);
  assert.equal(a.parts[0].measures.length, 6);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.parts[0].measures[0].events[0].id, b.parts[0].measures[0].events[0].id);
  a.parts[0].measures[0].events[0].pitches[0].midi = 60;
  assert.equal(b.parts[0].measures[0].events[0].pitches[0].midi, 79);
  const context = {};
  vm.runInNewContext(fs.readFileSync(fixturePath, 'utf8'), context);
  assert.equal(typeof context.ScoreReferenceScore.create, 'function');
  assert.deepEqual(C.validateScore(context.ScoreReferenceScore.create(C)), []);
});

test('each reference staff fills exactly four beats without artificial tuplets or overfill', () => {
  const d = reference().create(C);
  d.parts[0].measures.forEach((measure, index) => {
    for (const staff of [1, 2]) {
      const lane = measure.events.filter(event => event.staff === staff);
      assert.ok(lane.length, `measure ${index + 1} staff ${staff} must have editable events`);
      const total = lane.reduce((sum, event) => C.add(sum, C.durationOf(event)), C.fraction(0));
      assert.deepEqual(total, {n: 4, d: 1}, `measure ${index + 1} staff ${staff} capacity`);
      assert.ok(lane.every(event => event.voice === 1 && !event.tuplet && !event.grace));
    }
  });
  assert.deepEqual(d.parts[0].measures.map(measure => measure.breakBefore), [false, false, true, false, true, false]);
});

test('visible six-measure treble rhythm and pitch follow the supplied reference instead of an ascending demo scale', () => {
  const d = reference().create(C);
  const expected = [
    [[79,8,0],[78,8,0],[76,8,0],[74,16,0],[78,16,0],[76,4,0],[null,8,0],[76,16,0],[78,16,0]],
    [[74,4,1],[74,16,0],[76,16,0],[74,4,0],[null,8,0],[73,16,0],[71,16,0]],
    [[69,8,0],[74,8,0],[78,8,0],[79,8,0],[76,4,0],[null,8,0],[76,16,0],[78,16,0]],
    [[74,4,0],[74,16,0],[74,16,0],[76,8,0],[74,4,0],[null,8,0],[73,16,0],[71,16,0]],
    [[69,8,0],[74,8,0],[78,8,0],[79,8,0],[76,4,0],[83,8,1],[81,16,0]],
    [[78,8,0],[78,16,0],[81,16,0],[81,8,0],[78,16,0],[76,16,0],[76,4,0],[83,8,1],[81,16,0]]
  ];
  expected.forEach((want, index) => assert.deepEqual(rhythm(notes(d, index, 1)), want));
  assert.deepEqual(notes(d, 0, 2).map(event => event.pitches[0].midi), [40,47,55,47,45,52,57,59,61]);
  assert.deepEqual(notes(d, 1, 2).map(event => event.pitches[0].midi), [47,54,59,61,62,66,43,50,55,57,59,62]);
});

test('reference retains four lyric rows in the first system and only the visible later lyrics', () => {
  const d = reference().create(C);
  for (const index of [0, 1]) {
    for (const event of notes(d, index, 1).filter(event => event.type === 'note')) {
      assert.equal(event.lyrics.length, 4);
      assert.deepEqual(event.lyrics.slice(2), ['', '']);
    }
  }
  const rows = index => [0,1].map(row => notes(d, index, 1).map(event => event.lyrics[row] || '').join(''));
  assert.deepEqual(rows(0), ['浪漫的神话流', '爱恋的1望']);
  assert.deepEqual(rows(1), ['水走过种下', '22121']);
  const later = [2,3,4,5].map(index => {
    const events = notes(d, index, 1);
    assert.ok(events.filter(event => event.type === 'note').every(event => event.lyrics.length === 1));
    return events.map(event => event.lyrics[0] || '').join('');
  });
  assert.deepEqual(later, ['四季的变换', '福在蔓延爱你', '永远不孤单您:人', '手中楼花草春在']);
  assert.ok(d.parts[0].measures.every(measure => measure.events.filter(event => event.staff === 2).every(event => event.lyrics.length === 0)));
});

test('reference uses real note annotations and span endpoints and identifies obscured bass transcription', () => {
  const R = reference(), d = R.create(C);
  assert.deepEqual(notes(d, 0, 1).map(event => event.fingering), ['5','','','','','3','','3','']);
  assert.equal(notes(d, 5, 1).at(-1).dynamic, 'f');
  assert.ok(d.spanners.some(span => span.type === 'tie' && span.fromId === notes(d, 3, 1)[0].id && span.toId === notes(d, 3, 1)[1].id));
  assert.ok(d.spanners.some(span => span.type === 'slur' && span.fromId === notes(d, 2, 1)[6].id && span.toId === notes(d, 3, 1)[4].id));
  assert.equal(notes(d, 1, 2)[6].articulations[0], 'staccatissimo');
  assert.ok(Array.isArray(R.TRANSCRIPTION_NOTES) && R.TRANSCRIPTION_NOTES.some(note => note.measures.includes(6) && note.staff === 2));
  assert.ok(notes(d, 5, 2).some(event => event.type === 'rest'), 'obscured bass is not presented as a certain invented transcription');
  assert.ok(d.parts[0].measures.every(measure => measure.events.every(event => !event.chord && !event.ornaments.length)));
});
