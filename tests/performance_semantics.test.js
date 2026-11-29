const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');

function phrase() {
  const score = Core.createScore('piano');
  score.parts[0].measures = score.parts[0].measures.slice(0, 2);
  const notes = [60, 62, 64, 65].map(midi => Core.makeNote(midi));
  score.parts[0].measures[0].events.push(...notes);
  return { score, notes };
}

for (const [label, expected] of [['8va',[60,74,76,65]], ['8vb',[60,50,52,65]],
  ['15ma',[60,86,88,65]], ['15mb',[60,38,40,65]],
  ['22ma',[60,98,100,65]], ['22mb',[60,26,28,65]]]) {
  test(label + ' shifts only notes in its inclusive staff range in playback and MIDI export', () => {
    const { score, notes } = phrase();
    score.spanners.push({ id: 'octave', type: 'ottava', fromId: notes[1].id, toId: notes[2].id, text: label });
    score.parts[0].measures[0].events.push(Core.makeNote(48, { staff: 2 }));
    const playback = Core.buildTimeline(score);
    for (let index = 0; index < notes.length; index++) {
      assert.equal(playback.events.find(event => event.eventId === notes[index].id).midi, expected[index]);
    }
    assert.equal(playback.events.find(event => event.eventId === score.parts[0].measures[0].events[4].id).midi, 48,
      'the bass staff is unaffected by a treble-staff octave line');
    assert.deepEqual(score.parts[0].measures[0].events.slice(0,4).map(event => event.pitches[0].midi), [60,62,64,65],
      'playback does not rewrite the written pitches');
    const midi = Core.buildTimeline(Core.importMIDI(Core.exportMIDI(score)));
    assert.deepEqual(midi.events.map(event => event.midi).sort((a,b)=>a-b), [...expected,48].sort((a,b)=>a-b));
  });
}

test('dynamic marks affect playback and persist on the same staff across a measure boundary', () => {
  const { score, notes } = phrase();
  notes[0].dynamic = 'ppp'; notes[2].dynamic = 'fff';
  const next = Core.makeNote(67); score.parts[0].measures[1].events.push(next);
  const playback = Core.buildTimeline(score), velocity = id => playback.events.find(event => event.eventId === id).velocity;
  assert.ok(velocity(notes[0].id) < velocity(notes[2].id), 'ppp must sound quieter than fff');
  assert.equal(velocity(notes[0].id), velocity(notes[1].id));
  assert.equal(velocity(notes[2].id), velocity(next.id));
});

test('an out-of-range octave shift reports an error rather than wrapping exported pitches', () => {
  const { score, notes } = phrase(); notes[1].pitches = [Core.midiToPitch(120)];
  score.spanners.push({ id: 'high-octave', type: 'ottava', fromId: notes[1].id, toId: notes[2].id, text: '8va' });
  assert.throws(() => Core.buildTimeline(score), /octave|MIDI|range/i);
  assert.throws(() => Core.exportMIDI(score), /octave|MIDI|range/i);
});

test('a staff dynamic applies to all simultaneous voices before any note at that onset is emitted', () => {
  for (const reverse of [false, true]) {
    const score = Core.createScore('piano');
    const upper = Core.makeNote(60, { voice: 1 });
    const marked = Core.makeNote(64, { voice: 2, dynamic: 'ppp' });
    const lower = Core.makeNote(48, { staff: 2, voice: 1 });
    score.parts[0].measures[0].events = reverse ? [lower, marked, upper] : [upper, marked, lower];
    const events = Core.buildTimeline(score).events;
    const velocity = note => events.find(event => event.eventId === note.id).velocity;
    assert.equal(velocity(upper), velocity(marked), 'the mark belongs to the staff at this onset, not only the voice visited last');
    assert.ok(velocity(upper) < velocity(lower), 'the dynamic does not leak to another staff');
  }
});
