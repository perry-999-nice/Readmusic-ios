const test = require('node:test');
const assert = require('node:assert/strict');
const MIDI = require('../web/midi.js');

function capture(options = {}) {
  const notes = [], chords = [], resets = [];
  const input = MIDI.createInput({ onNote: e => notes.push(e), onChord: e => chords.push(e), onReset: e => resets.push(e), ...options });
  return { input, notes, chords, resets };
}
const note = (status, number, velocity = 64) => ({ status, note: number, velocity });

test('MIDI step input commits a sorted rolled chord only after every key is released', () => {
  const { input, notes, chords } = capture();
  input.handleMessage(note(0x90, 67, 83));
  input.handleMessage(note(0x90, 60, 72));
  input.handleMessage(note(0x80, 67, 40));
  input.handleMessage(note(0x90, 64, 91));
  assert.equal(chords.length, 0);
  input.handleMessage(note(0x80, 60, 0));
  assert.equal(chords.length, 0);
  input.handleMessage(note(0x80, 64, 0));
  assert.deepEqual(chords, [{ notes: [60, 64, 67], velocity: 91, channels: [1], source: 'midi' }]);
  assert.deepEqual(notes.map(e => e.type), ['noteon', 'noteon', 'noteoff', 'noteon', 'noteoff', 'noteoff']);
  assert.deepEqual(input.getState().activeNotes, []);
});

test('MIDI velocity-zero note-on releases a key and repeated releases cannot insert duplicate notes', () => {
  const { input, chords } = capture();
  input.handleMessage(note(0x9f, 0, 1));
  input.handleMessage(note(0x9f, 0, 0));
  assert.equal(input.handleMessage(note(0x8f, 0, 1)), false);
  input.handleMessage(note(0x90, 127, 127));
  input.handleMessage(note(0x80, 127, 127));
  assert.deepEqual(chords.map(e => [e.notes, e.velocity, e.channels]), [[[0], 1, [16]], [[127], 127, [1]]]);
});

test('MIDI input rejects malformed payloads without altering a held chord', () => {
  const { input, chords } = capture();
  input.handleMessage(note(0x90, 60, 80));
  for (const payload of [null, [], {}, note('144', 64), note(0x90, -1), note(0x90, 128), note(0x90, 61.5), note(0x90, 64, 128), note(0x90, 64, NaN), note(0x70, 64), note(0x190, 64)]) {
    assert.equal(input.handleMessage(payload), false);
  }
  assert.deepEqual(input.getState().activeNotes, [60]);
  input.handleMessage(note(0x80, 60));
  assert.deepEqual(chords[0].notes, [60]);
});

test('MIDI channel selection ignores other channels and cancels an unfinished gesture when changed', () => {
  const { input, chords } = capture({ channel: 2 });
  assert.equal(input.handleMessage(note(0x90, 60)), false);
  input.handleMessage(note(0x91, 62));
  input.setChannel(1);
  input.handleMessage(note(0x81, 62));
  assert.equal(chords.length, 0);
  input.handleMessage(note(0x90, 65)); input.handleMessage(note(0x80, 65));
  assert.deepEqual(chords[0].notes, [65]);
  assert.equal(input.getState().channel, 1);
  assert.throws(() => input.setChannel(17), /channel/i);
});

test('MIDI tracks identical pitches independently on different channels', () => {
  const { input, chords } = capture();
  input.handleMessage(note(0x90, 60)); input.handleMessage(note(0x91, 60, 100));
  input.handleMessage(note(0x80, 60));
  assert.equal(chords.length, 0);
  assert.deepEqual(input.getState().activeNotes, [60]);
  input.handleMessage(note(0x81, 60));
  assert.deepEqual(chords, [{ notes: [60], velocity: 100, channels: [1, 2], source: 'midi' }]);
});

test('MIDI resets and all-notes-off cancel pending entry rather than committing phantom notes', () => {
  const { input, chords, resets } = capture();
  input.handleMessage(note(0x90, 60));
  input.handleMessage({ status: 0xb0, controller: 123, value: 0 });
  input.handleMessage(note(0x80, 60));
  assert.equal(chords.length, 0);
  assert.deepEqual(input.getState().activeNotes, []);
  input.handleMessage(note(0x91, 64));
  input.handleMessage({ status: 0xff });
  input.handleMessage(note(0x81, 64));
  assert.equal(chords.length, 0);
  assert.deepEqual(resets.map(e => e.reason), ['all-notes-off', 'system-reset']);
});

test('MIDI channel reset leaves other channels held and their entry intact', () => {
  const { input, chords } = capture();
  input.handleMessage(note(0x90, 60)); input.handleMessage(note(0x91, 64));
  input.handleMessage({ status: 0xb0, controller: 120, value: 0 });
  assert.deepEqual(input.getState().activeNotes, [64]);
  input.handleMessage(note(0x81, 64));
  assert.deepEqual(chords[0].notes, [64]);
});

test('MIDI callback attachment preserves native request handlers and only removes its own callback', () => {
  const { input, chords } = capture();
  const previous = () => 'previous'; const resolve = () => true;
  const callbacks = { midi: previous, resolve, reject: () => false };
  const detach = input.attachCallbacks(callbacks);
  callbacks.midi(note(0x90, 60)); callbacks.midi(note(0x80, 60));
  assert.equal(chords.length, 1); assert.equal(callbacks.resolve, resolve);
  detach(); assert.equal(callbacks.midi, previous); assert.equal(callbacks.resolve, resolve);
  const detachAgain = input.attachCallbacks(callbacks);
  const replacement = () => 'new owner'; callbacks.midi = replacement;
  detachAgain(); assert.equal(callbacks.midi, replacement);
});

test('MIDI connection state changes only after native confirmation, and failed disconnection preserves it', async () => {
  const calls = []; let failDisconnect = false;
  const { input, chords } = capture({ bridge: async (action, payload) => {
    calls.push([action, payload]);
    if (action === 'midi-devices') return [{ id: '-42', name: 'USB Piano', connected: false }];
    if (payload.id === 'none' && failDisconnect) throw new Error('Port unavailable');
    return true;
  } });
  assert.deepEqual(await input.listDevices(), [{ id: '-42', name: 'USB Piano', connected: false }]);
  await input.connect('-42'); assert.equal(input.getState().connectedId, '-42');
  input.handleMessage(note(0x90, 60)); failDisconnect = true;
  await assert.rejects(input.disconnect(), /Port unavailable/);
  assert.equal(input.getState().connectedId, '-42'); assert.deepEqual(input.getState().activeNotes, [60]);
  failDisconnect = false; await input.disconnect();
  assert.equal(input.getState().connectedId, null); assert.deepEqual(input.getState().activeNotes, []);
  input.handleMessage(note(0x80, 60)); assert.equal(chords.length, 0);
  assert.deepEqual(calls[0], ['midi-devices', {}]);
  assert.deepEqual(calls[1], ['midi-connect', { id: '-42' }]);
  assert.deepEqual(calls.at(-1), ['midi-connect', { id: 'none' }]);
});

test('MIDI connections are serialized and do not report unconfirmed or invalid devices as connected', async () => {
  const calls = []; let release, entered;
  const firstStarted = new Promise(resolve => { entered = resolve; });
  const { input } = capture({ bridge: async (_action, payload) => {
    calls.push(payload.id);
    if (payload.id === '1') { entered(); await new Promise(resolve => { release = resolve; }); }
    return payload.id !== '3';
  } });
  const first = input.connect('1'), second = input.connect('2');
  await firstStarted; assert.deepEqual(calls, ['1']);
  assert.equal(input.getState().connectedId, null);
  release(); await first; await second;
  assert.deepEqual(calls, ['1', '2']); assert.equal(input.getState().connectedId, '2');
  await assert.rejects(input.connect('3'), /confirm|连接/i);
  assert.equal(input.getState().connectedId, '2');
  await assert.rejects(input.connect('not-a-device'), /device|设备/i);
  assert.equal(input.getState().connectedId, '2');
});

test('MIDI refresh adopts the actual native connection and cancels pending entry when a device disappears', async () => {
  let rows = [{ id: '7', name: 'USB Keyboard', connected: true }];
  const { input, chords } = capture({ bridge: async () => rows });
  await input.listDevices();
  assert.equal(input.getState().connectedId, '7');
  input.handleMessage(note(0x90, 60));
  rows = []; await input.listDevices();
  assert.equal(input.getState().connectedId, null);
  assert.deepEqual(input.getState().activeNotes, []);
  input.handleMessage(note(0x80, 60));
  assert.equal(chords.length, 0);
});
