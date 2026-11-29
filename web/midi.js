(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreMIDI = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const sorted = values => [...new Set(values)].sort((a, b) => a - b);

  function deviceId(value) {
    if (typeof value !== 'string' || !/^-?(0|[1-9]\d*)$/.test(value) || !integer(Number(value), -2147483648, 2147483647)) {
      throw new Error('Invalid MIDI device identifier');
    }
    return value;
  }

  function normalizeDevices(rows) {
    if (!Array.isArray(rows) || rows.length > 256) throw new Error('Invalid MIDI device list');
    const seen = new Set();
    return rows.map(row => {
      if (!object(row) || typeof row.name !== 'string' || row.name.length > 256 || /[\x00-\x1f\x7f]/.test(row.name)) throw new Error('Invalid MIDI device description');
      const id = deviceId(row.id);
      if (seen.has(id)) throw new Error('Duplicate MIDI device identifier');
      seen.add(id);
      return { id, name: row.name, connected: row.connected === true };
    });
  }

  function createInput(options) {
    options = options || {};
    let channel = options.channel === undefined ? 0 : options.channel;
    if (!integer(channel, 0, 16)) throw new Error('MIDI channel must be 0 (all) or 1–16');
    for (const key of ['onNote', 'onChord', 'onReset']) if (options[key] !== undefined && typeof options[key] !== 'function') throw new Error('Invalid MIDI ' + key + ' callback');
    const held = new Map(), gesture = new Map();
    let connectedId = null, connectionQueue = Promise.resolve(), detachCallback = null;

    function getState() {
      return { channel, connectedId,
        activeNotes: sorted([...held.values()].map(value => value.note)),
        capturedNotes: sorted([...gesture.values()].map(value => value.note)),
        active: [...held.values()].map(value => ({ ...value })) };
    }

    function clear(reason, targetChannel) {
      const removed = [];
      for (const [key, value] of held) if (targetChannel === undefined || value.channel === targetChannel) { removed.push(value.note); held.delete(key); }
      for (const [key, value] of gesture) if (targetChannel === undefined || value.channel === targetChannel) gesture.delete(key);
      if (options.onReset) options.onReset({ reason, channel: targetChannel === undefined ? null : targetChannel, notes: sorted(removed) });
    }

    function reset(reason) { clear(typeof reason === 'string' ? reason : 'reset'); }

    function setChannel(value) {
      if (!integer(value, 0, 16)) throw new Error('MIDI channel must be 0 (all) or 1–16');
      if (value !== channel) { channel = value; reset('channel-changed'); }
      return channel;
    }

    function commitGesture() {
      if (held.size || !gesture.size) return;
      const captured = [...gesture.values()]; gesture.clear();
      if (options.onChord) options.onChord({ notes: sorted(captured.map(value => value.note)), velocity: Math.max(...captured.map(value => value.velocity)), channels: sorted(captured.map(value => value.channel)), source: 'midi' });
    }

    function handleMessage(message) {
      if (!object(message) || !integer(message.status, 128, 255)) return false;
      const status = message.status;
      if (status === 0xff) { reset('system-reset'); return true; }
      const kind = status & 0xf0, incomingChannel = (status & 0x0f) + 1;
      if (channel !== 0 && incomingChannel !== channel) return false;
      if (kind === 0xb0) {
        const controller = message.controller === undefined ? message.note : message.controller;
        const value = message.value === undefined ? message.velocity : message.value;
        if (!integer(controller, 0, 127) || !integer(value, 0, 127)) return false;
        if (controller === 120 || controller >= 123) {
          clear(controller === 120 ? 'all-sound-off' : 'all-notes-off', incomingChannel);
          return true;
        }
        return false;
      }
      if (kind !== 0x80 && kind !== 0x90) return false;
      if (!integer(message.note, 0, 127) || !integer(message.velocity, 0, 127)) return false;
      const key = incomingChannel + ':' + message.note;
      const noteOn = kind === 0x90 && message.velocity > 0;
      if (noteOn) {
        const value = { channel: incomingChannel, note: message.note, velocity: message.velocity };
        held.set(key, value);
        const captured = gesture.get(key);
        gesture.set(key, { ...value, velocity: Math.max(captured ? captured.velocity : 0, value.velocity) });
      } else {
        if (!held.has(key)) return false;
        held.delete(key);
      }
      if (options.onNote) options.onNote({ type: noteOn ? 'noteon' : 'noteoff', channel: incomingChannel, note: message.note, velocity: message.velocity, activeNotes: sorted([...held.values()].map(value => value.note)) });
      if (!noteOn) commitGesture();
      return true;
    }

    function bridge(action, payload) {
      if (typeof options.bridge !== 'function') return Promise.reject(new Error('Native MIDI bridge is unavailable'));
      return Promise.resolve().then(() => options.bridge(action, payload));
    }

    function enqueue(operation) {
      const result = connectionQueue.then(operation);
      connectionQueue = result.catch(() => {});
      return result;
    }

    function listDevices() {
      return enqueue(async () => {
        const devices = normalizeDevices(await bridge('midi-devices', {}));
        const connected = devices.filter(device => device.connected);
        if (connected.length > 1) throw new Error('Native MIDI reported multiple connected inputs');
        const nativeId = connected.length ? connected[0].id : null;
        if (nativeId !== connectedId) {
          connectedId = nativeId;
          reset(nativeId === null ? 'device-disconnected' : 'connection-refreshed');
        }
        return devices;
      });
    }

    function changeConnection(identifier) {
      return enqueue(async () => {
        const confirmed = await bridge('midi-connect', { id: identifier });
        if (confirmed !== true) throw new Error('MIDI connection was not confirmed');
        connectedId = identifier === 'none' ? null : identifier;
        reset(identifier === 'none' ? 'disconnected' : 'connected');
        return true;
      });
    }

    function connect(identifier) {
      if (identifier === 'none' || identifier === '') return disconnect();
      try { deviceId(identifier); } catch (error) { return Promise.reject(error); }
      return changeConnection(identifier);
    }
    function disconnect() { return changeConnection('none'); }

    function attachCallbacks(callbacks) {
      if (!object(callbacks)) throw new Error('MIDI callback target is unavailable');
      if (detachCallback) detachCallback();
      const previous = callbacks.midi;
      const handler = message => handleMessage(message);
      callbacks.midi = handler;
      let attached = true;
      const detach = () => {
        if (!attached) return;
        attached = false;
        if (callbacks.midi === handler) {
          if (previous === undefined) delete callbacks.midi; else callbacks.midi = previous;
        }
        if (detachCallback === detach) detachCallback = null;
        reset('detached');
      };
      detachCallback = detach;
      return detach;
    }

    return { handleMessage, reset, setChannel, getState, listDevices, connect, disconnect, attachCallbacks };
  }

  return { createInput, normalizeDevices };
}));
