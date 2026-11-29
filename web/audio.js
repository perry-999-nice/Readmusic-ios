(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreAudio = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_SECONDS = 300;
  const MAX_FRAMES = 16 * 1024 * 1024;

  function frequency(midi) {
    if (!Number.isSafeInteger(midi) || midi < 0 || midi > 127) throw new Error('Invalid MIDI pitch');
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function validate(timeline, sampleRate) {
    if (!timeline || typeof timeline !== 'object' || !Number.isFinite(timeline.duration) || timeline.duration < 0 || timeline.duration > MAX_SECONDS) {
      throw new Error('Invalid or over-limit audio duration');
    }
    if (!Number.isSafeInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) throw new Error('Invalid sample rate');
    const frames = Math.ceil(timeline.duration * sampleRate);
    if (!Number.isSafeInteger(frames) || frames > MAX_FRAMES || frames * 2 + 44 > 32 * 1024 * 1024) throw new Error('Audio output exceeds size limit');
    if (!Array.isArray(timeline.events) || timeline.events.length > 100000) throw new Error('Invalid audio events');
    for (const event of timeline.events) {
      if (!event || !Number.isFinite(event.time) || !Number.isFinite(event.duration) || event.time < 0 || event.duration < 0 || event.time > timeline.duration || event.time + event.duration > timeline.duration + 0.000001) {
        throw new Error('Invalid event time or duration');
      }
      frequency(event.midi);
      if (event.velocity !== undefined && (!Number.isSafeInteger(event.velocity) || event.velocity < 0 || event.velocity > 127)) throw new Error('Invalid event velocity');
    }
    return frames;
  }

  function makeWav(timeline, options) {
    options = options || {};
    const sampleRate = options.sampleRate === undefined ? 22050 : options.sampleRate;
    const frames = validate(timeline, sampleRate);
    const dataSize = frames * 2;
    const out = new Uint8Array(44 + dataSize);
    const view = new DataView(out.buffer);
    const ascii = (at, value) => { for (let i = 0; i < value.length; i++) out[at + i] = value.charCodeAt(i); };
    ascii(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); ascii(8, 'WAVE');
    ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ascii(36, 'data'); view.setUint32(40, dataSize, true);

    const active = timeline.events.filter(e => e.duration > 0 && (e.velocity === undefined || e.velocity > 0));
    const sums = new Float64Array(frames);
    for (const event of active) {
      const start = Math.max(0, Math.floor(event.time * sampleRate));
      const end = Math.min(frames, Math.ceil((event.time + event.duration) * sampleRate));
      const hz = frequency(event.midi);
      const amp = (event.velocity === undefined ? 96 : event.velocity) / 127 * 0.18;
      const attack = Math.max(1, Math.floor(sampleRate * 0.008));
      const release = Math.max(1, Math.floor(sampleRate * 0.035));
      for (let frame = start; frame < end; frame++) {
        const local = frame - start;
        const remain = end - frame;
        const envelope = Math.min(1, local / attack, remain / release);
        sums[frame] += Math.sin((frame / sampleRate) * hz * Math.PI * 2) * amp * Math.max(0, envelope);
      }
    }
    for (let i = 0; i < frames; i++) {
      const sample = Math.max(-1, Math.min(1, sums[i]));
      view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
    }
    return out;
  }

  function playTimeline(timeline, options) {
    options = options || {};
    const Context = options.AudioContext || (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));
    if (!Context) throw new Error('WebAudio is unavailable; export WAV instead.');
    validate(timeline, 8000);
    const context = new Context();
    const startAt = context.currentTime + 0.04;
    const voices = [];
    let stopped = false;
    for (const event of timeline.events) {
      if (!event.duration || event.velocity === 0) continue;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'triangle'; oscillator.frequency.setValueAtTime(frequency(event.midi), startAt + event.time);
      gain.gain.setValueAtTime(0, startAt + event.time);
      gain.gain.linearRampToValueAtTime(Math.max(0.015, (event.velocity === undefined ? 96 : event.velocity) / 127 * 0.16), startAt + event.time + 0.008);
      gain.gain.setValueAtTime(Math.max(0.012, (event.velocity === undefined ? 96 : event.velocity) / 127 * 0.16), Math.max(startAt + event.time + 0.009, startAt + event.time + event.duration - 0.035));
      gain.gain.linearRampToValueAtTime(0, startAt + event.time + event.duration);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(startAt + event.time); oscillator.stop(startAt + event.time + event.duration + 0.01);
      voices.push(oscillator);
    }
    const timer = setTimeout(() => { if (!stopped) context.close(); if (options.onEnded) options.onEnded(); }, Math.max(50, (timeline.duration + 0.1) * 1000));
    return {
      stop() {
        if (stopped) return;
        stopped = true; clearTimeout(timer);
        for (const voice of voices) { try { voice.stop(); } catch (_) {} }
        context.close();
      }
    };
  }

  return { frequency, makeWav, playTimeline };
}));
