(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreSync = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
  const fail = message => { throw new Error(message); };
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function cloneSafe(value, depth, seen) {
    if (depth > 48) fail('Snapshot nesting exceeds limit');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') { if (!Number.isFinite(value)) fail('Snapshot contains a non-finite number'); return value; }
    if (typeof value !== 'object') fail('Snapshot contains an unsupported value');
    if (seen.has(value)) fail('Snapshot contains cyclic data');
    seen.add(value);
    if (Array.isArray(value)) {
      if (value.length > 100000) fail('Snapshot array exceeds limit');
      const result = value.map(item => cloneSafe(item, depth + 1, seen));
      seen.delete(value);
      return result;
    }
    const result = {};
    const keys = Object.keys(value);
    if (keys.length > 100000) fail('Snapshot object exceeds limit');
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') fail('Snapshot contains an unsafe property');
      result[key] = cloneSafe(value[key], depth + 1, seen);
    }
    seen.delete(value);
    return result;
  }

  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    return JSON.stringify(value);
  }

  function validateLibrary(input) {
    if (!object(input) || input.version !== 1 || !Array.isArray(input.documents) || !Array.isArray(input.folders)) fail('Invalid library in sync snapshot');
    const library = cloneSafe(input, 0, new Set());
    const ids = new Set();
    for (const [kind, rows] of [['document', library.documents], ['folder', library.folders]]) {
      for (const row of rows) {
        if (!object(row) || typeof row.id !== 'string' || row.id.length < 1 || row.id.length > 180) fail('Invalid ' + kind + ' in sync snapshot');
        const key = kind + ':' + row.id;
        if (ids.has(key)) fail('Duplicate ' + kind + ' id in sync snapshot');
        ids.add(key);
      }
    }
    if (library.activeId !== null && library.activeId !== undefined && typeof library.activeId !== 'string') fail('Invalid active document id');
    if (library.activeId && !library.documents.some(row => row.id === library.activeId)) fail('Active document is missing from sync snapshot');
    return library;
  }

  function utf8Length(value) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
    return unescape(encodeURIComponent(value)).length;
  }

  function createSnapshot(library, options) {
    options = options || {};
    const revision = options.revision === undefined ? 0 : options.revision;
    if (!Number.isSafeInteger(revision) || revision < 0) fail('Invalid sync revision');
    const updatedAt = options.updatedAt === undefined ? new Date().toISOString() : options.updatedAt;
    if (typeof updatedAt !== 'string' || updatedAt.length > 64 || !Number.isFinite(Date.parse(updatedAt))) fail('Invalid snapshot timestamp');
    const envelope = { format: 'scorelab-sync', version: 1, revision, updatedAt, library: validateLibrary(library) };
    const text = JSON.stringify(envelope);
    if (utf8Length(text) > (options.maxBytes || DEFAULT_MAX_BYTES)) fail('Snapshot exceeds size limit');
    return text;
  }

  function parseSnapshot(input, options) {
    options = options || {};
    const limit = options.maxBytes || DEFAULT_MAX_BYTES;
    if (typeof input === 'string') {
      if (utf8Length(input) > limit) fail('Snapshot exceeds size limit');
      try { input = JSON.parse(input); } catch (_) { fail('Invalid snapshot JSON'); }
    }
    if (!object(input) || input.format !== 'scorelab-sync') fail('Invalid sync snapshot');
    if (input.version !== 1) fail('Unsupported snapshot version');
    if (!Number.isSafeInteger(input.revision) || input.revision < 0) fail('Invalid sync revision');
    if (typeof input.updatedAt !== 'string' || input.updatedAt.length > 64 || !Number.isFinite(Date.parse(input.updatedAt))) fail('Invalid snapshot timestamp');
    return { format: 'scorelab-sync', version: 1, revision: input.revision, updatedAt: input.updatedAt, library: validateLibrary(input.library) };
  }

  function byId(rows) { return new Map(rows.map(row => [row.id, row])); }
  function same(a, b) { return canonical(a) === canonical(b); }

  function mergeCollection(kind, baseRows, localRows, remoteRows, conflicts) {
    const base = byId(baseRows), local = byId(localRows), remote = byId(remoteRows);
    const ids = new Set([...base.keys(), ...local.keys(), ...remote.keys()]);
    const merged = [];
    for (const id of ids) {
      const b = base.get(id), l = local.get(id), r = remote.get(id);
      let value;
      if (same(l, r)) value = l;
      else if (same(l, b)) value = r;
      else if (same(r, b)) value = l;
      else {
        conflicts.push({ kind, id, base: b === undefined ? null : cloneSafe(b, 0, new Set()), local: l === undefined ? null : cloneSafe(l, 0, new Set()), remote: r === undefined ? null : cloneSafe(r, 0, new Set()) });
        value = b;
      }
      if (value !== undefined) merged.push(cloneSafe(value, 0, new Set()));
    }
    return merged;
  }

  function mergeLibraries(baseInput, localInput, remoteInput) {
    const base = validateLibrary(baseInput), local = validateLibrary(localInput), remote = validateLibrary(remoteInput);
    const conflicts = [];
    const documents = mergeCollection('document', base.documents, local.documents, remote.documents, conflicts);
    const folders = mergeCollection('folder', base.folders, local.folders, remote.folders, conflicts);
    let activeId;
    if (local.activeId === remote.activeId) activeId = local.activeId;
    else if (local.activeId === base.activeId) activeId = remote.activeId;
    else if (remote.activeId === base.activeId) activeId = local.activeId;
    else { conflicts.push({ kind: 'activeId', id: 'activeId', base: base.activeId, local: local.activeId, remote: remote.activeId }); activeId = base.activeId; }
    if (activeId && !documents.some(row => row.id === activeId)) activeId = null;
    return { merged: { version: 1, folders, documents, activeId: activeId || null }, conflicts };
  }

  function mergeSnapshots(baseInput, localInput, remoteInput) {
    const base = parseSnapshot(baseInput), local = parseSnapshot(localInput), remote = parseSnapshot(remoteInput);
    const result = mergeLibraries(base.library, local.library, remote.library);
    return Object.assign(result, { revision: Math.max(local.revision, remote.revision) + 1 });
  }

  function createHttpProvider(options) {
    options = options || {};
    const endpoint = String(options.endpoint || '');
    let url;
    try { url = new URL(endpoint); } catch (_) { fail('A valid cloud sync endpoint is required'); }
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') fail('Cloud sync requires HTTPS');
    const fetcher = options.fetch || (typeof fetch === 'function' ? fetch : null);
    if (typeof fetcher !== 'function') fail('Cloud sync is unavailable without fetch');
    function headers(extra) {
      const result = Object.assign({ Accept: 'application/json' }, extra || {});
      if (options.token) result.Authorization = 'Bearer ' + String(options.token);
      return result;
    }
    return {
      async load() {
        const response = await fetcher(endpoint, { method: 'GET', headers: headers() });
        if (response.status === 404) return { snapshot: null, etag: null };
        if (!response.ok) throw new Error('Cloud sync download failed (' + response.status + ')');
        const snapshot = parseSnapshot(await response.text());
        return { snapshot, etag: response.headers && response.headers.get('ETag') || null };
      },
      async save(snapshot, etag) {
        const parsed = parseSnapshot(snapshot);
        const requestHeaders = headers({ 'Content-Type': 'application/json' });
        requestHeaders[etag ? 'If-Match' : 'If-None-Match'] = etag || '*';
        const response = await fetcher(endpoint, { method: 'PUT', headers: requestHeaders, body: JSON.stringify(parsed) });
        if (response.status === 409 || response.status === 412) {
          const error = new Error('Cloud copy changed; reload and merge before saving.');
          error.code = 'SYNC_CONFLICT';
          throw error;
        }
        if (!response.ok) throw new Error('Cloud sync upload failed (' + response.status + ')');
        return { saved: true, etag: response.headers && response.headers.get('ETag') || null };
      }
    };
  }

  return { createSnapshot, parseSnapshot, mergeLibraries, mergeSnapshots, createHttpProvider };
}));
