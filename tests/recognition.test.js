const test = require('node:test');
const assert = require('node:assert/strict');
const Recognition = require('../web/recognition.js');
const Core = require('../web/core.js');

function grayImage(width, height) {
  const data = new Uint8Array(width * height).fill(255);
  const ink = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) data[y * width + x] = 0; };
  for (const y of [20, 25, 30, 35, 40]) for (let x = 5; x < width - 5; x++) ink(x, y);
  for (const [cx, cy] of [[40, 30], [90, 35]]) {
    for (let y = -2; y <= 2; y++) for (let x = -4; x <= 4; x++) if (x * x / 16 + y * y / 4 <= 1) ink(cx + x, cy + y);
  }
  return { width, height, data };
}

function grandStaffImage() {
  const width = 180, height = 112, data = new Uint8Array(width * height).fill(255);
  const ink = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) data[y * width + x] = 0; };
  for (const base of [16, 68]) for (const y of [base, base + 5, base + 10, base + 15, base + 20]) {
    for (let x = 5; x < width - 5; x++) ink(x, y);
  }
  for (const [cx, cy] of [[42, 26], [108, 78]]) {
    for (let y = -2; y <= 2; y++) for (let x = -4; x <= 4; x++) if (x * x / 16 + y * y / 4 <= 1) ink(cx + x, cy + y);
  }
  return { width, height, data };
}

function toneWav(midi, seconds = 0.5, sampleRate = 8000) {
  const frames = Math.floor(seconds * sampleRate), out = new Uint8Array(44 + frames * 2), v = new DataView(out.buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i++) out[offset + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); v.setUint32(4, out.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, frames * 2, true);
  const hz = 440 * Math.pow(2, (midi - 69) / 12);
  for (let i = 0; i < frames; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * hz * i / sampleRate) * 10000), true);
  return out;
}

function melodyWav(midis, secondsPerNote = 0.45, sampleRate = 8000) {
  const framesPerNote = Math.floor(secondsPerNote * sampleRate), frames = framesPerNote * midis.length;
  const out = new Uint8Array(44 + frames * 2), v = new DataView(out.buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i++) out[offset + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); v.setUint32(4, out.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let noteIndex = 0; noteIndex < midis.length; noteIndex++) {
    const hz = 440 * Math.pow(2, (midis[noteIndex] - 69) / 12);
    for (let local = 0; local < framesPerNote; local++) {
      const phase = 2 * Math.PI * hz * local / sampleRate;
      const deterministicNoise = 0.012 * Math.sin((noteIndex * framesPerNote + local) * 12.9898);
      const sample = 0.55 * Math.sin(phase) + 0.22 * Math.sin(phase * 2) + 0.08 * Math.sin(phase * 3) + deterministicNoise;
      v.setInt16(44 + (noteIndex * framesPerNote + local) * 2, Math.round(sample * 32767), true);
    }
  }
  return out;
}

test('staff scan finds noteheads, maps their vertical staff positions, and returns editable note events', () => {
  const result = Recognition.recognizeImage(grayImage(160, 64));
  assert.equal(result.ok, true);
  assert.deepEqual(result.events.map(e => e.pitches[0].midi), [71, 67]);
  assert.ok(result.events.every(e => e.type === 'note' && e.duration === 4 && result.confidence >= 0.5));
  assert.equal(result.diagnostics.staffCount, 1);
  let score = Core.createScore('vocal');
  for (const event of result.events) score = Core.applyCommand(score, { type: 'insert', partId: score.parts[0].id, measureId: score.parts[0].measures[0].id, event });
  assert.deepEqual(Core.validateScore(score), []);
});

test('grand staff maps treble and bass pitches to the corresponding editable staff', () => {
  const result = Recognition.recognizeImage(grandStaffImage());
  assert.equal(result.diagnostics.staffCount, 2);
  assert.deepEqual(result.notes.map(note => [note.midi, note.staff]), [[71, 1], [50, 2]]);
  assert.deepEqual(result.events.map(event => [event.pitches[0].midi, event.staff]), [[71, 1], [50, 2]]);
  let score = Core.createScore('piano');
  for (const event of result.events) score = Core.applyCommand(score, { type: 'insert', partId: score.parts[0].id, measureId: score.parts[0].measures[0].id, event });
  assert.deepEqual(Core.validateScore(score), []);
  assert.deepEqual(score.parts[0].measures[0].events.map(event => event.staff), [1, 2]);
});

test('image recognition rejects empty or malformed pixels instead of returning an empty successful score', () => {
  assert.throws(() => Recognition.recognizeImage({ width: 80, height: 30, data: new Uint8Array(2400).fill(255) }), /staff|谱表|识别/i);
  assert.throws(() => Recognition.recognizeImage({ width: 2000, height: 2000, data: new Uint8Array(20) }), /pixel|像素|size|长度/i);
});

test('PCM WAV audio recognition detects a sustained pitch with plausible timing and score event', () => {
  const result = Recognition.recognizeAudioWav(toneWav(69), { bpm: 120 });
  assert.equal(result.ok, true);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].pitches[0].midi, 69);
  assert.ok(result.notes[0].start < 0.1 && result.notes[0].end > 0.4);
  assert.ok(result.notes[0].confidence > 0.5);
});

test('audio recognition keeps a lightly noisy harmonic monophonic melody in pitch order', () => {
  const result = Recognition.recognizeAudioWav(melodyWav([60, 64, 67]), { bpm: 120 });
  assert.deepEqual(result.events.map(event => event.pitches[0].midi), [60, 64, 67]);
  assert.ok(result.notes.every(note => note.confidence >= 0.55));
});

test('audio recognition rejects unsupported encodings and oversized audio', () => {
  const wav = toneWav(60);
  const stereo = wav.slice(); new DataView(stereo.buffer).setUint16(22, 2, true);
  assert.throws(() => Recognition.recognizeAudioWav(stereo), /mono|channel|声道/i);
  const bad = wav.slice(); bad[0] = 0;
  assert.throws(() => Recognition.recognizeAudioWav(bad), /WAV|RIFF|format/i);
  const silence = toneWav(69).fill(0, 44);
  assert.throws(() => Recognition.recognizeAudioWav(silence), /pitched|notes|audio/i);
});

test('PCM float buffers can be converted to bounded mono WAV for browser-decoded audio', () => {
  const wav = Recognition.encodePcmWav(new Float32Array([0, 0.5, -0.5, 1.5]), 8000);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(22, true), 1);
  assert.deepEqual([...new Int16Array(wav.buffer, wav.byteOffset + 44, 4)], [0, 16384, -16384, 32767]);
});
