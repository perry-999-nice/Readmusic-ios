const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Notation = require('../web/notation.js');
const Audio = require('../web/audio.js');
const ScoreApp = require('../web/app.js');
const MIDI = require('../web/midi.js');

async function editor(options = {}) {
  const values = new Map();
  const app = ScoreApp.createApp({ core: Core, notation: Notation, audio: Audio,
    storage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }, ...options });
  await app.initialize();
  app.createDocument('piano');
  return app;
}

test('accidental tools preserve the chosen diatonic spelling through editing and export', async () => {
  for (const [midi, alter, step, octave, expectedMidi] of [
    [60, 2, 'C', 4, 62], [60, -2, 'C', 4, 58],
    [64, 1, 'E', 4, 65], [71, 1, 'B', 4, 72], [65, -1, 'F', 4, 64]
  ]) {
    const app = await editor();
    app.setInput({ midi }); const note = app.insertNote(); app.selectEvent(note.id);
    app.setAccidental(alter);
    const pitch = app.getScore().parts[0].measures[0].events[0].pitches[0];
    assert.equal(pitch.step, step, 'an accidental must not respell the letter');
    assert.equal(pitch.octave, octave, 'B sharp remains written B in its original octave');
    assert.equal(pitch.alter, alter);
    assert.equal(pitch.midi, expectedMidi);
    const roundtrip = Core.importMusicXML(Core.exportMusicXML(app.getScore()));
    assert.deepEqual(roundtrip.parts[0].measures[0].events[0].pitches[0], pitch);
    app.setAccidental(0);
    const natural = app.getScore().parts[0].measures[0].events[0].pitches[0];
    assert.equal(natural.step, step); assert.equal(natural.alter, 0); assert.equal(natural.midi, midi);
  }
});

test('native MIDI release commits a complete chord as one undoable editor operation', async () => {
  let connected = false;
  const window = { addEventListener() {} };
  const app = await editor({ midi: MIDI, window, native: { call: async (action, payload) => {
    if (action === 'midi-devices') return [{ id:'41', name:'Test keyboard', connected }];
    if (action === 'midi-connect') { connected = payload.id !== 'none'; return true; }
    return null;
  } } });
  assert.equal((await app.getMIDIDevices())[0].name, 'Test keyboard');
  await app.connectMIDI('41', 1);
  assert.equal(typeof window.ScoreNative.midi, 'function', 'the native callback is bound to the real module');
  for (const note of [67,60,64]) window.ScoreNative.midi({ status:0x90,note,velocity:100 });
  assert.equal(app.getScore().parts[0].measures[0].events.length, 0, 'wait until a complete gesture is released');
  for (const note of [60,64,67]) window.ScoreNative.midi({ status:0x80,note,velocity:0 });
  let events = app.getScore().parts[0].measures[0].events;
  assert.equal(events.length, 1); assert.deepEqual(events[0].pitches.map(pitch=>pitch.midi), [60,64,67]);
  app.undo(); assert.equal(app.getScore().parts[0].measures[0].events.length, 0);
  app.redo(); assert.equal(app.getScore().parts[0].measures[0].events[0].pitches.length, 3);
  window.ScoreNative.midi({ status:0x90,note:72,velocity:100 });
  app.closeEditor();
  app.openDocument(app.getLibrary().documents[0].id);
  window.ScoreNative.midi({ status:0x80,note:72,velocity:0 });
  assert.equal(app.getScore().parts[0].measures[0].events.length, 1, 'closing discards an unfinished chord');
  await app.disconnectMIDI();
  for (const status of [0x90,0x80]) window.ScoreNative.midi({ status,note:74,velocity:100 });
  assert.equal(app.getScore().parts[0].measures[0].events.length, 1, 'disconnected input cannot edit the score');
});

test('oversized or malformed MIDI chords leave the score untouched', async () => {
  const app = await editor();
  assert.equal(app.insertMIDIChord(Array.from({length:33}, (_,i)=>i+40)), null);
  assert.match(app.status, /32/);
  assert.equal(app.insertMIDIChord([60,NaN]), null);
  assert.equal(app.getScore().parts[0].measures[0].events.length, 0);
});

test('importing another document discards an unfinished MIDI gesture', async () => {
  const window = { addEventListener() {} };
  const app = await editor({midi:MIDI,window,native:{call:async action=>action==='midi-connect'?true:null}});
  await app.connectMIDI('41');
  window.ScoreNative.midi({status:0x90,note:60,velocity:100});
  app.importData('new.json', Core.serialize(Core.createScore('piano')));
  window.ScoreNative.midi({status:0x80,note:60,velocity:0});
  assert.equal(app.getScore().parts[0].measures[0].events.length, 0, 'old keys must not write into the imported score');
});

test('octave span selection retains the requested octave count and direction', async () => {
  const app = await editor();
  const first = app.insertNote(); const last = app.insertNote();
  app.selectEvent(first.id); app.beginSpan('ottava', '15mb'); app.selectEvent(last.id);
  const span = app.getScore().spanners[0];
  assert.equal(span.type, 'ottava'); assert.equal(span.text, '15mb');
  assert.equal(span.fromId, first.id); assert.equal(span.toId, last.id);
  assert.match(app.render().svg, />15mb<\/text>/);
  app.undo(); assert.equal(app.getScore().spanners.length, 0);
  app.redo(); assert.equal(app.getScore().spanners[0].text, '15mb');
});
