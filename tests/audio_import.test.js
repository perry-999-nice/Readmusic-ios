const test = require('node:test');
const assert = require('node:assert/strict');
const Import = require('../web/audio-import.js');
const Recognition = require('../web/recognition.js');

function file(name, type, bytes) {
  return { name, type, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}

test('WAV input is passed through without requiring a browser decoder', async () => {
  const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
  const result = await Import.decodeFile(file('take.WAV', 'audio/wav', bytes), {}, Recognition.encodePcmWav);
  assert.deepEqual([...result], [...bytes]);
});

test('browser-decoded stereo audio is mixed to bounded mono PCM16 WAV', async () => {
  class FakeAudioContext {
    async decodeAudioData() {
      return {
        sampleRate: 8000,
        length: 2,
        duration: 2 / 8000,
        numberOfChannels: 2,
        getChannelData(channel) { return channel === 0 ? new Float32Array([0, 0.5]) : new Float32Array([0.5, -0.5]); }
      };
    }
    async close() {}
  }
  const result = await Import.decodeFile(file('take.mp3', 'audio/mpeg', new Uint8Array([1, 2, 3])), { AudioContext: FakeAudioContext }, Recognition.encodePcmWav);
  const view = new DataView(result.buffer, result.byteOffset, result.byteLength);
  assert.equal(String.fromCharCode(...result.slice(0, 4)), 'RIFF');
  assert.equal(view.getUint32(24, true), 8000);
  assert.deepEqual([...new Int16Array(result.buffer, result.byteOffset + 44, 2)], [8192, 0]);
});

test('compressed audio fails clearly when the browser has no decoder', async () => {
  await assert.rejects(() => Import.decodeFile(file('take.m4a', 'audio/mp4', new Uint8Array([1])), {}, Recognition.encodePcmWav), /decoder|解码/i);
});
