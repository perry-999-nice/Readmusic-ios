(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreMedia = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function safeBaseName(value) {
    const name = String(value || 'score').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[_\.]+|[_\.]+$/g, '').trim().slice(0, 100);
    return name || 'score';
  }

  function createWavArtifact(timeline, options) {
    options = options || {};
    const audio = options.audio || (typeof globalThis !== 'undefined' && globalThis.ScoreAudio);
    if (!audio || typeof audio.makeWav !== 'function') throw new Error('WAV encoder is unavailable');
    const data = audio.makeWav(timeline, { sampleRate: options.sampleRate });
    return { name: safeBaseName(options.title) + '.wav', mime: 'audio/wav', data };
  }

  function downloadWav(timeline, options) {
    options = options || {};
    const env = options.env || (typeof globalThis !== 'undefined' ? globalThis : {});
    const file = createWavArtifact(timeline, options);
    if (!env.Blob || !env.URL || typeof env.URL.createObjectURL !== 'function' || !env.document || !env.document.body) throw new Error('WAV download is unavailable in this environment');
    const blob = new env.Blob([file.data], { type: file.mime });
    const url = env.URL.createObjectURL(blob);
    const anchor = env.document.createElement('a');
    anchor.href = url;
    anchor.download = file.name;
    try {
      env.document.body.appendChild(anchor);
      anchor.click();
    } finally {
      if (typeof anchor.remove === 'function') anchor.remove();
      else if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
      const revoke = () => env.URL.revokeObjectURL(url);
      if (typeof env.setTimeout === 'function') env.setTimeout(revoke, 30000);
      else revoke();
    }
    return { name: file.name, mime: file.mime, bytes: file.data.byteLength };
  }

  function videoExportSupport(environment) {
    environment = environment || (typeof globalThis !== 'undefined' ? globalThis : {});
    const recorder = environment.MediaRecorder;
    const canvasCapture = environment.canvasCapture === true || !!(environment.HTMLCanvasElement && environment.HTMLCanvasElement.prototype && environment.HTMLCanvasElement.prototype.captureStream) || !!(environment.canvas && typeof environment.canvas.captureStream === 'function');
    if (!canvasCapture) return { available: false, mime: null, reason: '此环境无法捕获谱面画面，视频导出不可用。' };
    if (!recorder || typeof recorder.isTypeSupported !== 'function') return { available: false, mime: null, reason: '此环境没有可用的视频编码器。' };
    const candidates = ['video/mp4;codecs=avc1.42E01E', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mime = candidates.find(type => recorder.isTypeSupported(type));
    return mime ? { available: true, mime, reason: '' } : { available: false, mime: null, reason: '此环境未提供兼容的视频编码格式。' };
  }

  function exportMp3(timeline, options) {
    options = options || {};
    const audio = options.audio || (typeof globalThis !== 'undefined' && globalThis.ScoreAudio);
    const encoderLibrary = options.encoder || (typeof globalThis !== 'undefined' && globalThis.lamejs);
    if (!audio || typeof audio.makeWav !== 'function') throw new Error('MP3 导出需要可用的 PCM 音频生成器。');
    if (!encoderLibrary || typeof encoderLibrary.Mp3Encoder !== 'function') throw new Error('MP3 编码器不可用；请导出 WAV 或 MIDI。');
    const sampleRate = options.sampleRate === undefined ? 22050 : options.sampleRate;
    const bitrate = options.bitrate === undefined ? 128 : options.bitrate;
    const supportedRates = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);
    const supportedBitrates = new Set([8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]);
    if (!supportedRates.has(sampleRate)) throw new Error('MP3 采样率不受支持。');
    if (!supportedBitrates.has(bitrate)) throw new Error('MP3 码率不受支持。');
    const maxBytes = options.maxBytes === undefined ? 32 * 1024 * 1024 : options.maxBytes;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 128 * 1024 * 1024) throw new Error('MP3 文件大小限制无效。');
    const wav = audio.makeWav(timeline, { sampleRate });
    if (!(wav instanceof Uint8Array) || wav.length < 44 || wav[0] !== 82 || wav[1] !== 73 || wav[2] !== 70 || wav[3] !== 70 || wav[8] !== 87 || wav[9] !== 65 || wav[10] !== 86 || wav[11] !== 69) throw new Error('PCM 音频生成器返回了无效 WAV。');
    const pcmBytes = wav.length - 44;
    if (pcmBytes % 2 !== 0) throw new Error('WAV PCM 数据不完整。');
    const pcmView = new DataView(wav.buffer, wav.byteOffset + 44, pcmBytes);
    const encoder = new encoderLibrary.Mp3Encoder(1, sampleRate, bitrate);
    const frames = [];
    let byteLength = 0;
    const collect = chunk => {
      if (!chunk || chunk.length === 0) return;
      byteLength += chunk.length;
      if (byteLength > maxBytes) throw new Error('MP3 文件超过大小限制。');
      frames.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    };
    const samplesPerFrame = 1152;
    const sampleCount = pcmBytes / 2;
    for (let start = 0; start < sampleCount; start += samplesPerFrame) {
      const count = Math.min(samplesPerFrame, sampleCount - start);
      const samples = new Int16Array(count);
      for (let i = 0; i < count; i++) samples[i] = pcmView.getInt16((start + i) * 2, true);
      collect(encoder.encodeBuffer(samples));
    }
    collect(encoder.flush());
    const data = new Uint8Array(byteLength);
    let offset = 0;
    for (const frame of frames) { data.set(frame, offset); offset += frame.length; }
    return { name: safeBaseName(options.title) + '.mp3', mime: 'audio/mpeg', data };
  }
  function parseSVGSize(svg) {
    const widthMatch = String(svg).match(/<svg\b[^>]*\bwidth\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*["']/i);
    const heightMatch = String(svg).match(/<svg\b[^>]*\bheight\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*["']/i);
    const viewBoxMatch = String(svg).match(/<svg\b[^>]*\bviewBox\s*=\s*["']\s*([0-9.+-e]+)[\s,]+([0-9.+-e]+)[\s,]+([0-9.+-e]+)[\s,]+([0-9.+-e]+)\s*["']/i);
    const width = widthMatch ? Number(widthMatch[1]) : (viewBoxMatch ? Number(viewBoxMatch[3]) : 1000);
    const height = heightMatch ? Number(heightMatch[1]) : (viewBoxMatch ? Number(viewBoxMatch[4]) : 700);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > 8192 || height > 8192) throw new Error('SVG 尺寸无效。');
    return { width: Math.round(width), height: Math.round(height) };
  }

  function validateVideoInput(svg, timeline, options) {
    options = options || {};
    if (typeof svg !== 'string' || !/<svg\b/i.test(svg)) throw new Error('视频导出需要有效的 SVG 谱面。');
    const maxSvgBytes = options.maxSvgBytes === undefined ? 2 * 1024 * 1024 : options.maxSvgBytes;
    if (!Number.isSafeInteger(maxSvgBytes) || maxSvgBytes < 1 || utf8Length(svg) > maxSvgBytes) throw new Error('SVG 谱面超过视频导出大小限制。');
    if (!timeline || typeof timeline !== 'object' || !Number.isFinite(timeline.duration) || timeline.duration <= 0 || timeline.duration > 180) throw new Error('视频时长必须在 0 到 180 秒之间。');
    const fps = options.fps === undefined ? 24 : options.fps;
    if (!Number.isSafeInteger(fps) || fps < 1 || fps > 30) throw new Error('视频帧率必须在 1 到 30 fps 之间。');
    const frameCount = Math.ceil(timeline.duration * fps);
    if (frameCount > 5400) throw new Error('视频帧数超过导出限制。');
    if (!Array.isArray(timeline.events) || timeline.events.length > 100000) throw new Error('视频音符事件无效。');
    for (const event of timeline.events) {
      if (!event || !Number.isFinite(event.time) || !Number.isFinite(event.duration) || event.time < 0 || event.duration < 0 || event.time + event.duration > timeline.duration + 0.000001 || !Number.isSafeInteger(event.midi) || event.midi < 0 || event.midi > 127) throw new Error('视频音频事件的时间或音高无效。');
      if (event.velocity !== undefined && (!Number.isSafeInteger(event.velocity) || event.velocity < 0 || event.velocity > 127)) throw new Error('视频音频事件的力度无效。');
    }
    return { fps, frameCount, duration: timeline.duration, size: parseSVGSize(svg) };
  }

  function utf8Length(value) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
    return unescape(encodeURIComponent(value)).length;
  }

  async function exportVideo(svg, timeline, options) {
    options = options || {};
    const env = options.env || (typeof globalThis !== 'undefined' ? globalThis : {});
    const shape = validateVideoInput(svg, timeline, options);
    const MediaRecorderCtor = env.MediaRecorder;
    const documentObject = env.document;
    if (!MediaRecorderCtor || typeof MediaRecorderCtor.isTypeSupported !== 'function' || !documentObject || typeof documentObject.createElement !== 'function') throw new Error('此环境没有可用的视频画面或编码器。');
    const canvas = documentObject.createElement('canvas');
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof canvas.getContext !== 'function') throw new Error('此环境无法捕获谱面画面，视频导出不可用。');
    canvas.width = shape.size.width; canvas.height = shape.size.height;
    const context2d = canvas.getContext('2d');
    if (!context2d || typeof context2d.drawImage !== 'function') throw new Error('视频画面绘制不可用。');
    const mime = videoExportSupport(Object.assign({}, env, { canvas })).mime;
    if (!mime) throw new Error('此环境未提供兼容的视频编码格式。');
    const stream = canvas.captureStream(shape.fps);
    if (!stream || typeof stream.addTrack !== 'function') throw new Error('视频流捕获不可用。');
    let audioContext = null, audioDestination = null;
    try {
      const AudioContextCtor = env.AudioContext || env.webkitAudioContext;
      if (AudioContextCtor) {
        audioContext = new AudioContextCtor();
        if (typeof audioContext.createMediaStreamDestination === 'function') {
          audioDestination = audioContext.createMediaStreamDestination();
          const audioTracks = audioDestination.stream && typeof audioDestination.stream.getAudioTracks === 'function' ? audioDestination.stream.getAudioTracks() : [];
          if (audioTracks[0]) stream.addTrack(audioTracks[0]);
          if (typeof audioContext.createOscillator === 'function' && typeof audioContext.createGain === 'function') {
            const startAt = Number.isFinite(audioContext.currentTime) ? audioContext.currentTime + 0.04 : 0.04;
            for (const event of timeline.events) {
              if (!event.duration || event.velocity === 0) continue;
              const oscillator = audioContext.createOscillator();
              const gain = audioContext.createGain();
              oscillator.type = 'triangle';
              oscillator.frequency.setValueAtTime(440 * Math.pow(2, (event.midi - 69) / 12), startAt + event.time);
              const amplitude = (event.velocity === undefined ? 96 : event.velocity) / 127 * 0.16;
              gain.gain.setValueAtTime(0, startAt + event.time);
              gain.gain.linearRampToValueAtTime(amplitude, startAt + event.time + 0.008);
              gain.gain.setValueAtTime(amplitude, Math.max(startAt + event.time + 0.009, startAt + event.time + event.duration - 0.035));
              gain.gain.linearRampToValueAtTime(0, startAt + event.time + event.duration);
              oscillator.connect(gain);
              gain.connect(audioDestination);
              oscillator.start(startAt + event.time);
              oscillator.stop(startAt + event.time + event.duration + 0.01);
            }
          }
        }
      }
      const recorder = new MediaRecorderCtor(stream, { mimeType: mime });
      const chunks = [];
      const imageCtor = env.Image || (typeof Image !== 'undefined' ? Image : null);
      const urlApi = env.URL || (typeof URL !== 'undefined' ? URL : null);
      if (!imageCtor || !urlApi || typeof urlApi.createObjectURL !== 'function') throw new Error('此环境无法加载 SVG 谱面。');
      const image = new imageCtor();
      const BlobCtor = env.Blob || (typeof Blob !== 'undefined' ? Blob : null);
      if (!BlobCtor) throw new Error('此环境不支持媒体 Blob。');
      const svgBlob = new BlobCtor([svg], { type: 'image/svg+xml' });
      const imageUrl = urlApi.createObjectURL(svgBlob);
      const timerSet = env.setTimeout || (typeof setTimeout === 'function' ? setTimeout : null);
      const timerClear = env.clearTimeout || (typeof clearTimeout === 'function' ? clearTimeout : null);
      if (!timerSet) throw new Error('视频计时器不可用。');
      return await new Promise((resolve, reject) => {
        let frame = 0, done = false, timer = null;
        const clean = () => {
          if (timer !== null && timerClear) timerClear(timer);
          try { urlApi.revokeObjectURL(imageUrl); } catch (_) {}
          for (const track of (typeof stream.getTracks === 'function' ? stream.getTracks() : [])) { try { track.stop(); } catch (_) {} }
          if (audioContext && typeof audioContext.close === 'function') { try { audioContext.close(); } catch (_) {} }
        };
        const failOnce = error => { if (done) return; done = true; clean(); reject(error instanceof Error ? error : new Error(String(error))); };
        recorder.ondataavailable = event => { if (event && event.data && event.data.size !== 0) chunks.push(event.data); };
        recorder.onerror = event => failOnce(event && event.error ? event.error : new Error('视频编码失败。'));
        recorder.onstop = () => {
          if (done) return;
          done = true; clean();
          const resultBlob = new BlobCtor(chunks, { type: mime });
          const maxBytes = options.maxBytes === undefined ? 64 * 1024 * 1024 : options.maxBytes;
          if (!Number.isSafeInteger(maxBytes) || resultBlob.size > maxBytes) { reject(new Error('视频文件超过大小限制。')); return; }
          const name = safeBaseName(options.title) + (mime.indexOf('mp4') >= 0 ? '.mp4' : '.webm');
          resolve({ name, mime, data: resultBlob, bytes: resultBlob.size });
        };
        image.onerror = () => failOnce(new Error('SVG 谱面无法加载。'));
        image.onload = () => {
          try { recorder.start(); } catch (error) { failOnce(error); return; }
          const draw = () => {
            if (done) return;
            try { context2d.drawImage(image, 0, 0, shape.size.width, shape.size.height); } catch (error) { failOnce(error); return; }
            frame += 1;
            if (frame >= shape.frameCount) { try { recorder.stop(); } catch (error) { failOnce(error); } return; }
            timer = timerSet(draw, 1000 / shape.fps);
          };
          draw();
        };
        image.src = imageUrl;
      });
    } catch (error) {
      if (audioContext && typeof audioContext.close === 'function') { try { audioContext.close(); } catch (_) {} }
      for (const track of (stream && typeof stream.getTracks === 'function' ? stream.getTracks() : [])) { try { track.stop(); } catch (_) {} }
      throw error;
    }
  }

  return { safeBaseName, createWavArtifact, downloadWav, videoExportSupport, exportMp3, exportVideo };
}));
