(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreAudioImport = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_BYTES = 32 * 1024 * 1024;
  const MAX_SECONDS = 60;
  const MAX_FRAMES = 8 * 1024 * 1024;

  function isWav(file) {
    const name = String(file && file.name || '').toLowerCase();
    const type = String(file && file.type || '').toLowerCase();
    return name.endsWith('.wav') || type === 'audio/wav' || type === 'audio/x-wav';
  }

  async function decodeFile(file, environment, encodePcmWav) {
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error('音频文件无效。');
    if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_BYTES) throw new Error('音频不能超过 32 MB。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error('音频不能超过 32 MB。');
    if (isWav(file)) return bytes;
    environment = environment || {};
    const AudioContextCtor = environment.AudioContext || environment.webkitAudioContext;
    if (typeof AudioContextCtor !== 'function' || typeof encodePcmWav !== 'function') throw new Error('当前环境没有可用的音频解码器。');
    let context = null;
    try {
      context = new AudioContextCtor();
      if (!context || typeof context.decodeAudioData !== 'function') throw new Error('当前环境没有可用的音频解码器。');
      const decoded = await context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      if (!decoded || !Number.isSafeInteger(decoded.length) || decoded.length < 1 || decoded.length > MAX_FRAMES || !Number.isFinite(decoded.sampleRate) || decoded.sampleRate < 8000 || decoded.sampleRate > 96000) throw new Error('音频解码结果无效。');
      const duration = Number(decoded.duration) || decoded.length / decoded.sampleRate;
      if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS) throw new Error('音频时长超过 60 秒限制。');
      const channels = Number.isSafeInteger(decoded.numberOfChannels) ? decoded.numberOfChannels : 1;
      if (channels < 1 || channels > 8 || typeof decoded.getChannelData !== 'function') throw new Error('音频声道格式不受支持。');
      const mono = new Float32Array(decoded.length);
      const channelData = [];
      for (let channel = 0; channel < channels; channel++) {
        const samples = decoded.getChannelData(channel);
        if (!samples || samples.length < decoded.length) throw new Error('音频解码结果不完整。');
        channelData.push(samples);
      }
      for (let i = 0; i < mono.length; i++) {
        let sum = 0;
        for (const samples of channelData) sum += Number(samples[i]) || 0;
        mono[i] = sum / channels;
      }
      return encodePcmWav(mono, Math.round(decoded.sampleRate));
    } catch (error) {
      if (/音频|解码|声道|时长|PCM/.test(String(error && error.message || ''))) throw error;
      throw new Error('无法解码这段音频。');
    } finally {
      if (context && typeof context.close === 'function') {
        try { await context.close(); } catch (_) {}
      }
    }
  }

  return { decodeFile };
}));
