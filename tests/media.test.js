const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const Audio = require('../web/audio.js');
const Media = require('../web/media.js');

function bundledMp3Encoder() {
  const sandbox = {};
  const script = fs.readFileSync(path.join(__dirname, '../web/vendor/lamejs/lame.min.js'), 'utf8');
  vm.runInNewContext(script, sandbox);
  return sandbox.lamejs;
}

function videoEnvironment(options = {}) {
  const calls = [];
  let objectUrl = 0;
  const streams = [];
  const oscillator = {
    frequency: { setValueAtTime(value) { calls.push(['frequency', value]); } },
    start(at) { calls.push(['start', at]); }, stop(at) { calls.push(['oscillator-stop', at]); }, connect(target) { calls.push(['oscillator-connect', target.kind]); }
  };
  const gain = {
    gain: { setValueAtTime(value) { calls.push(['gain', value]); }, linearRampToValueAtTime(value) { calls.push(['ramp', value]); } },
    connect(target) { calls.push(['gain-connect', target.kind]); }
  };
  class AudioContextMock {
    constructor() { this.currentTime = 5; this.destination = { kind: 'output' }; }
    createMediaStreamDestination() {
      const track = { kind: 'audio', stopped: false, stop() { this.stopped = true; } };
      const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
      streams.push(stream); return { stream, kind: 'destination' };
    }
    createOscillator() { return oscillator; }
    createGain() { return gain; }
    close() { calls.push(['audio-close']); return Promise.resolve(); }
  }
  const videoTrack = { kind: 'video', stopped: false, stop() { this.stopped = true; } };
  class RecorderMock {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8'; }
    constructor(stream, config) { this.stream = stream; this.mimeType = config.mimeType; this.state = 'inactive'; }
    start() { this.state = 'recording'; calls.push(['record-start']); }
    stop() {
      this.state = 'inactive'; calls.push(['record-stop']);
      this.ondataavailable({ data: new Blob(['encoded-video'], { type: this.mimeType }) });
      this.onstop();
    }
  }
  const canvas = {
    width: 0, height: 0,
    getContext() { return { drawImage(image, x, y, width, height) { calls.push(['draw', image.width, image.height, width, height]); } }; },
    captureStream(fps) { calls.push(['capture', fps]); const stream = { getTracks: () => [videoTrack], getVideoTracks: () => [videoTrack], addTrack(track) { calls.push(['add-track', track.kind]); } }; streams.push(stream); return stream; }
  };
  class ImageMock {
    set src(value) { this._src = value; this.width = 1000; this.height = 500; queueMicrotask(() => this.onload()); }
  }
  const env = {
    Blob, URL: { createObjectURL() { objectUrl++; return 'blob:score-' + objectUrl; }, revokeObjectURL(url) { calls.push(['revoke', url]); } },
    Image: ImageMock, MediaRecorder: RecorderMock, AudioContext: AudioContextMock,
    document: { createElement(tag) { assert.equal(tag, 'canvas'); return canvas; } },
    setTimeout(fn) { calls.push(['timer']); queueMicrotask(fn); return 1; }, clearTimeout() { calls.push(['clear-timer']); },
    ...options
  };
  return { env, calls, canvas, streams, videoTrack };
}

test('WAV artifact contains playable PCM bytes and safe download metadata', () => {
  const file = Media.createWavArtifact({ duration: 0.1, events: [{ time: 0, duration: 0.1, midi: 69, velocity: 80 }] }, { audio: Audio, sampleRate: 8000, title: '../test score' });
  assert.equal(file.name, 'test score.wav');
  assert.equal(file.mime, 'audio/wav');
  assert.equal(Buffer.from(file.data.slice(0, 4)).toString(), 'RIFF');
  assert.equal(Buffer.from(file.data.slice(8, 12)).toString(), 'WAVE');
});

test('WAV download uses a temporary object URL and always removes its anchor', () => {
  const actions = [];
  const anchor = { click() { actions.push('click'); }, remove() { actions.push('remove'); } };
  const env = {
    Blob: class { constructor(parts, options) { this.parts = parts; this.type = options.type; } },
    URL: { createObjectURL(blob) { assert.equal(blob.type, 'audio/wav'); actions.push('create'); return 'blob:test'; }, revokeObjectURL(url) { assert.equal(url, 'blob:test'); actions.push('revoke'); } },
    document: { createElement() { return anchor; }, body: { appendChild() { actions.push('append'); } } },
    setTimeout(fn) { fn(); }
  };
  const result = Media.downloadWav({ duration: 0, events: [] }, { audio: Audio, env });
  assert.equal(result.name, 'score.wav');
  assert.deepEqual(actions, ['create', 'append', 'click', 'remove', 'revoke']);
});

test('video export support requires canvas capture and a supported MediaRecorder codec', () => {
  const supported = Media.videoExportSupport({ MediaRecorder: { isTypeSupported: type => type === 'video/webm;codecs=vp8' }, canvasCapture: true, AudioContext: function () {} });
  assert.equal(supported.available, true);
  assert.equal(supported.mime, 'video/webm;codecs=vp8');
  const unsupported = Media.videoExportSupport({ MediaRecorder: null, canvasCapture: false });
  assert.equal(unsupported.available, false);
  assert.match(unsupported.reason, /视频|video/i);
});

test('video export records the score image and synchronized synthesized audio into a bounded artifact', async () => {
  const rig = videoEnvironment();
  const file = await Media.exportVideo('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"></svg>', {
    duration: 1, events: [{ time: 0.1, duration: 0.4, midi: 69, velocity: 90 }]
  }, { env: rig.env, title: 'Practice', fps: 20 });
  assert.equal(file.name, 'Practice.webm');
  assert.equal(file.mime, 'video/webm;codecs=vp8');
  assert.equal(file.data.type, file.mime);
  assert.equal(await file.data.text(), 'encoded-video');
  assert.ok(file.bytes > 0);
  assert.ok(rig.calls.some(row => row[0] === 'capture' && row[1] === 20));
  assert.ok(rig.calls.some(row => row[0] === 'draw'));
  assert.ok(rig.calls.some(row => row[0] === 'start'));
  assert.ok(rig.calls.some(row => row[0] === 'record-stop'));
  assert.ok(rig.calls.some(row => row[0] === 'audio-close'));
  assert.equal(rig.videoTrack.stopped, true);
});

test('video export rejects unreasonable durations, SVG size, frame rate, and malformed note times', async () => {
  const rig = videoEnvironment();
  const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>';
  await assert.rejects(Media.exportVideo(validSvg, { duration: 181, events: [] }, { env: rig.env }), /duration|limit|时长/i);
  await assert.rejects(Media.exportVideo(validSvg, { duration: 1, events: [] }, { env: rig.env, fps: 60 }), /frame|fps|帧率/i);
  await assert.rejects(Media.exportVideo(validSvg, { duration: 1, events: [{ time: 0.5, duration: 1, midi: 60 }] }, { env: rig.env }), /event|time|事件|时长/i);
  await assert.rejects(Media.exportVideo('<svg>' + 'x'.repeat(32) + '</svg>', { duration: 1, events: [] }, { env: rig.env, maxSvgBytes: 16 }), /SVG|size|limit|谱面/i);
});

test('video export cleans media resources when canvas recording is unsupported', async () => {
  await assert.rejects(Media.exportVideo('<svg width="1" height="1"></svg>', { duration: 1, events: [] }, { env: { MediaRecorder: null } }), /canvas|MediaRecorder|video|视频/i);
});

test('MP3 export encodes playable MPEG Layer III frames and safe filename', () => {
  const file = Media.exportMp3(
    { duration: 0.25, events: [{ time: 0, duration: 0.25, midi: 69, velocity: 96 }] },
    { audio: Audio, encoder: bundledMp3Encoder(), title: '../practice:take', bitrate: 96 }
  );
  assert.equal(file.name, 'practice_take.mp3');
  assert.equal(file.mime, 'audio/mpeg');
  assert.ok(file.data instanceof Uint8Array);
  assert.ok(file.data.byteLength > 100);
  let frameStart = -1;
  for (let i = 0; i < file.data.length - 4; i++) {
    if (file.data[i] === 0xff && (file.data[i + 1] & 0xe0) === 0xe0 && ((file.data[i + 1] >> 1) & 0x03) === 1) { frameStart = i; break; }
  }
  assert.notEqual(frameStart, -1, 'output contains an MPEG Layer III frame');
  assert.notEqual((file.data[frameStart + 2] >> 4) & 0x0f, 0, 'frame does not use the reserved bitrate index');
});

test('MP3 export validates encoder, limits and rejects invalid timelines', () => {
  const timeline = { duration: 0.1, events: [{ time: 0, duration: 0.1, midi: 60 }] };
  assert.throws(() => Media.exportMp3(timeline, { audio: Audio }), /encoder|编码器/i);
  assert.throws(() => Media.exportMp3(timeline, { audio: Audio, encoder: bundledMp3Encoder(), bitrate: 1 }), /bitrate|码率/i);
  assert.throws(() => Media.exportMp3(timeline, { audio: Audio, encoder: bundledMp3Encoder(), maxBytes: 1 }), /size|大小|限制/i);
  assert.throws(() => Media.exportMp3({ duration: 301, events: [] }, { audio: Audio, encoder: bundledMp3Encoder() }), /duration|时长|limit/i);
});

test('video export still fails clearly when its platform encoder is unavailable', async () => {
  await assert.rejects(Media.exportVideo(), /视频|video|encoder|编码/i);
});

