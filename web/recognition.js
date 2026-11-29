(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreRecognition = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const LIMIT = Object.freeze({ imagePixels: 4 * 1024 * 1024, wavBytes: 32 * 1024 * 1024, wavFrames: 8 * 1024 * 1024 });
  const sharpNames = [['C',0],['C',1],['D',0],['D',1],['E',0],['F',0],['F',1],['G',0],['G',1],['A',0],['A',1],['B',0]];
  const naturalPitchClasses = [0,2,4,5,7,9,11];
  const clefBases = Object.freeze({ treble: { midi: 64, letter: 2 }, bass: { midi: 43, letter: 4 } });
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const noteEvent = (midi, duration, index) => {
    const spelling = sharpNames[midi % 12], octave = Math.floor(midi / 12) - 1;
    return { id: 'recognition-' + index, type: 'note', pitches: [{ midi, step: spelling[0], alter: spelling[1], octave, string: 1, fret: 0 }], duration, dots: 0, voice: 1, staff: 1, tuplet: null, lyrics: [], fingering: '', chord: '', dynamic: '', articulations: [], ornaments: [], grace: '', tie: false, slur: false };
  };
  function imagePixels(image, options) {
    if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 40 || image.height < 24 || image.width * image.height > LIMIT.imagePixels) throw new Error('Image dimensions are invalid or exceed the pixel limit');
    const channels = image.channels === undefined ? 1 : image.channels;
    if (channels !== 1 || !image.data || image.data.length !== image.width * image.height) throw new Error('Expected a bounded grayscale pixel image');
    const threshold = options.threshold === undefined ? 150 : options.threshold;
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 254) throw new Error('Invalid grayscale threshold');
    return { width: image.width, height: image.height, data: image.data, threshold };
  }
  function staffLines(image) {
    const { width, height, data, threshold } = image;
    const rows = [];
    const x0 = Math.floor(width * 0.04), x1 = Math.ceil(width * 0.96), span = x1 - x0;
    for (let y = 1; y < height - 1; y++) {
      let ink = 0;
      for (let x = x0; x < x1; x++) if (data[y * width + x] < threshold) ink++;
      if (ink >= span * 0.70) rows.push(y);
    }
    const merged = [];
    for (const y of rows) {
      const last = merged[merged.length - 1];
      if (last && y - last.end <= 2) { last.end = y; last.center = (last.start + last.end) / 2; }
      else merged.push({ start: y, end: y, center: y });
    }
    const candidates = [];
    for (let i = 0; i + 4 < merged.length; i++) {
      const group = merged.slice(i, i + 5).map(x => x.center), spacings = group.slice(1).map((y, j) => y - group[j]);
      const mean = spacings.reduce((a, b) => a + b, 0) / 4;
      if (mean < 2 || mean > 30 || spacings.some(s => Math.abs(s - mean) > Math.max(1.3, mean * 0.24))) continue;
      candidates.push({ lines: group, spacing: mean, from: i, to: i + 4 });
    }
    const picked = [];
    for (const c of candidates) {
      if (picked.some(p => c.from <= p.to && c.to >= p.from)) continue;
      picked.push(c);
    }
    return picked.sort((a, b) => a.lines[0] - b.lines[0]);
  }
  function isGrandStaffPair(staffs) {
    if (staffs.length < 2 || staffs.length % 2 !== 0) return false;
    for (let i = 0; i < staffs.length; i += 2) {
      const upper = staffs[i], lower = staffs[i + 1];
      const spacing = (upper.spacing + lower.spacing) / 2;
      const relativeSpacing = Math.abs(upper.spacing - lower.spacing) / spacing;
      const gap = lower.lines[0] - upper.lines[4];
      if (relativeSpacing > 0.24 || gap < spacing * 2.5 || gap > spacing * 12) return false;
    }
    return true;
  }
  function midiAtStaffStep(step, clef) {
    const base = clefBases[clef] || clefBases.treble;
    const diatonic = base.letter + step;
    const octaveShift = Math.floor(diatonic / 7);
    const letter = ((diatonic % 7) + 7) % 7;
    const baseOctave = Math.floor(base.midi / 12) - 1;
    return (baseOctave + octaveShift + 1) * 12 + naturalPitchClasses[letter];
  }
  function noteheads(image, staff, clef) {
    const { width, data, threshold } = image;
    const lineRows = new Set(staff.lines.map(y => Math.round(y)));
    const top = Math.max(0, Math.floor(staff.lines[0] - staff.spacing * 1.1));
    const bottom = Math.min(image.height - 1, Math.ceil(staff.lines[4] + staff.spacing * 1.1));
    const score = new Uint8Array(width);
    for (let x = 1; x < width - 1; x++) {
      let n = 0;
      for (let y = top; y <= bottom; y++) if (!lineRows.has(y) && data[y * width + x] < threshold) n++;
      score[x] = n;
    }
    const groups = [];
    for (let x = 1; x < width - 1;) {
      if (score[x] < 2) { x++; continue; }
      const start = x; let total = 0, weighted = 0, ink = 0;
      while (x < width - 1 && score[x] >= 2) { total += score[x]; weighted += score[x] * x; ink += score[x]; x++; }
      const end = x - 1, span = end - start + 1;
      if (span >= 4 && span <= 18 && ink >= 10) groups.push({ x: weighted / total, start, end });
    }
    const centers = [];
    for (const group of groups) {
      const cx = Math.round(group.x), weights = [];
      for (let y = top; y <= bottom; y++) {
        if (lineRows.has(y)) continue;
        let n = 0;
        for (let x = Math.max(0, cx - 3); x <= Math.min(width - 1, cx + 3); x++) if (data[y * width + x] < threshold) n++;
        if (n) weights.push([y, n]);
      }
      const count = weights.reduce((a, p) => a + p[1], 0);
      if (count < 5) continue;
      const cy = weights.reduce((a, p) => a + p[0] * p[1], 0) / count;
      const rawStep = (staff.lines[4] - cy) / (staff.spacing / 2);
      const step = Math.round(rawStep);
      if (Math.abs(rawStep - step) > 0.42) continue;
      const midi = midiAtStaffStep(step, clef);
      if (midi < 36 || midi > 96) continue;
      centers.push({ x: group.x, midi, confidence: clamp(0.54 + Math.min(0.38, count / 35), 0, 0.92) });
    }
    return centers.sort((a, b) => a.x - b.x);
  }
  function recognizeImage(image, options) {
    options = options || {};
    const pixels = imagePixels(image, options), staffs = staffLines(pixels);
    if (!staffs.length) throw new Error('No five-line staff found in the image');
    const pairedGrandStaff = isGrandStaffPair(staffs);
    const found = staffs.flatMap((staff, staffIndex) => {
      const clef = pairedGrandStaff && staffIndex % 2 === 1 ? 'bass' : 'treble';
      return noteheads(pixels, staff, clef).map(n => ({ ...n, staffIndex, staff: staffIndex + 1 }));
    });
    if (!found.length) throw new Error('No readable noteheads found on the staff');
    const confidence = found.reduce((sum, n) => sum + n.confidence, 0) / found.length;
    return { ok: true, confidence, events: found.map((n, i) => Object.assign(noteEvent(n.midi, 4, i + 1), { staff: n.staff })), notes: found.map(n => ({ midi: n.midi, x: n.x, staff: n.staff, confidence: n.confidence })), diagnostics: { staffCount: staffs.length, pairedGrandStaff, noteCount: found.length, method: 'grayscale staff-line and notehead heuristic' } };
  }
  function parseWav(bytes) {
    if (!bytes || typeof bytes.length !== 'number' || bytes.length < 44 || bytes.length > LIMIT.wavBytes) throw new Error('WAV input is empty or exceeds the file limit');
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const ascii = (at, n) => String.fromCharCode(...data.subarray(at, at + n));
    if (ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WAVE') throw new Error('Expected a RIFF/WAVE file');
    let offset = 12, format = null, sampleBytes = null;
    while (offset + 8 <= data.length) {
      const tag = ascii(offset, 4), size = view.getUint32(offset + 4, true), start = offset + 8;
      if (size > data.length - start) throw new Error('WAV chunk exceeds the file length');
      if (tag === 'fmt ') {
        if (size < 16) throw new Error('Invalid WAV format chunk');
        format = { codec: view.getUint16(start, true), channels: view.getUint16(start + 2, true), sampleRate: view.getUint32(start + 4, true), bits: view.getUint16(start + 14, true) };
      } else if (tag === 'data') sampleBytes = data.subarray(start, start + size);
      offset = start + size + (size & 1);
    }
    if (!format || !sampleBytes || format.codec !== 1 || format.bits !== 16) throw new Error('Only PCM16 WAV audio is supported');
    if (format.channels !== 1) throw new Error('Audio recognition requires mono input (one channel)');
    if (format.sampleRate < 8000 || format.sampleRate > 96000 || sampleBytes.length % 2) throw new Error('Unsupported WAV sample rate or sample length');
    const frames = sampleBytes.length / 2, sampleDuration = frames / format.sampleRate;
    if (!frames || frames > LIMIT.wavFrames || sampleDuration > 60) throw new Error('WAV duration exceeds the recognition limit');
    return { view: new DataView(sampleBytes.buffer, sampleBytes.byteOffset, sampleBytes.byteLength), frames, sampleRate: format.sampleRate, duration: sampleDuration };
  }
  function autocorrelation(samples, sampleRate) {
    let energy = 0;
    for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
    const rms = Math.sqrt(energy / samples.length);
    if (rms < 0.012) return { midi: null, confidence: 0, rms };
    const minLag = Math.max(2, Math.floor(sampleRate / 1000)), maxLag = Math.min(Math.floor(samples.length / 2), Math.ceil(sampleRate / 65));
    const correlations = new Float32Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0, a = 0, b = 0;
      for (let i = 0; i < samples.length - lag; i++) { const x = samples[i], y = samples[i + lag]; corr += x * y; a += x * x; b += y * y; }
      correlations[lag] = corr / Math.sqrt(Math.max(1, a * b)) * (samples.length - lag) / samples.length;
    }
    let bestLag = 0, best = -1;
    // The earliest convincing correlation peak is the fundamental period; later peaks
    // are often subharmonics of a pure tone and would report a needlessly low octave.
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      if (correlations[lag] >= 0.62 && correlations[lag] >= correlations[lag - 1] && correlations[lag] >= correlations[lag + 1]) {
        bestLag = lag; best = correlations[lag]; break;
      }
      if (correlations[lag] > best) { best = correlations[lag]; bestLag = lag; }
    }
    if (bestLag === 0 || best < 0.50) return { midi: null, confidence: 0, rms };
    const frequency = sampleRate / bestLag;
    const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
    if (midi < 24 || midi > 96) return { midi: null, confidence: 0, rms };
    return { midi, confidence: clamp(best, 0, 0.99), rms };
  }
  function quantizedDuration(seconds, bpm) {
    const beats = seconds * bpm / 60;
    const denominators = [1, 2, 4, 8, 16, 32, 64];
    return denominators.reduce((best, denominator) => Math.abs(4 / denominator - beats) < Math.abs(4 / best - beats) ? denominator : best, denominators[0]);
  }
  function encodePcmWav(samples, sampleRate) {
    if (!samples || typeof samples.length !== 'number' || !Number.isSafeInteger(samples.length) || samples.length < 1 || samples.length > LIMIT.wavFrames) {
      throw new Error('PCM samples are empty or exceed the frame limit');
    }
    if (!Number.isSafeInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) throw new Error('Unsupported PCM sample rate');
    const output = new Uint8Array(44 + samples.length * 2), view = new DataView(output.buffer);
    const text = (offset, value) => { for (let i = 0; i < value.length; i++) output[offset + i] = value.charCodeAt(i); };
    text(0, 'RIFF'); view.setUint32(4, output.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const value = Number(samples[i]);
      if (!Number.isFinite(value)) throw new Error('PCM samples must be finite');
      const clipped = clamp(value, -1, 1);
      view.setInt16(44 + i * 2, Math.round(clipped * (clipped < 0 ? 32768 : 32767)), true);
    }
    return output;
  }
  function recognizeAudioWav(bytes, options) {
    options = options || {};
    const bpm = options.bpm === undefined ? 80 : options.bpm;
    if (!Number.isFinite(bpm) || bpm < 30 || bpm > 240) throw new Error('Tempo must be between 30 and 240 BPM');
    const wav = parseWav(bytes), factor = Math.max(1, Math.ceil(wav.sampleRate / 11025));
    const sampleRate = wav.sampleRate / factor, samples = new Float32Array(Math.ceil(wav.frames / factor));
    for (let i = 0, j = 0; i < wav.frames; i += factor, j++) samples[j] = wav.view.getInt16(i * 2, true) / 32768;
    let frameSize = 1; while (frameSize < sampleRate * 0.09) frameSize <<= 1;
    frameSize = clamp(frameSize, 512, 2048);
    const hop = Math.max(64, Math.floor(frameSize / 4)), frames = [];
    for (let start = 0; start + frameSize <= samples.length; start += hop) {
      const window = new Float32Array(frameSize);
      for (let i = 0; i < frameSize; i++) window[i] = samples[start + i];
      frames.push({ start, ...autocorrelation(window, sampleRate) });
    }
    const segments = [];
    for (const frame of frames) {
      if (frame.midi === null || frame.confidence < 0.55) continue;
      const last = segments[segments.length - 1];
      if (last && last.midi === frame.midi && frame.start - last.lastStart <= hop * 2) { last.lastStart = frame.start; last.confidenceTotal += frame.confidence; last.count++; }
      else segments.push({ midi: frame.midi, firstStart: frame.start, lastStart: frame.start, confidenceTotal: frame.confidence, count: 1 });
    }
    if (!segments.length) throw new Error('No stable pitched notes detected in this WAV');
    const notes = segments.filter(s => s.count >= 2).map((s, i) => {
      const start = Math.max(0, s.firstStart / sampleRate), end = Math.min(wav.duration, (s.lastStart + frameSize) / sampleRate);
      return { midi: s.midi, start, end, confidence: s.confidenceTotal / s.count, duration: Math.max(0.04, end - start), index: i + 1 };
    }).filter(n => n.duration >= 0.06);
    if (!notes.length) throw new Error('Audio notes were too short to transcribe');
    return { ok: true, confidence: notes.reduce((sum, n) => sum + n.confidence, 0) / notes.length, events: notes.map(n => noteEvent(n.midi, quantizedDuration(n.duration, bpm), n.index)), notes: notes.map(({ index, ...n }) => n), diagnostics: { duration: wav.duration, sampleRate: wav.sampleRate, channels: 1, method: 'PCM16 mono autocorrelation; monophonic estimate' } };
  }
  return { recognizeImage, recognizeAudioWav, encodePcmWav };
}));
