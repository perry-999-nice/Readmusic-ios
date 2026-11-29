(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sync.js'));
  else root.ScoreWebDav = factory(root.ScoreSync);
}(typeof globalThis !== 'undefined' ? globalThis : this, function (sync) {
  'use strict';

  const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
  const fail = message => { throw new Error(message); };

  function utf8Bytes(value) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value);
    if (typeof Buffer !== 'undefined') return Uint8Array.from(Buffer.from(value, 'utf8'));
    return Uint8Array.from(unescape(encodeURIComponent(value)), character => character.charCodeAt(0));
  }

  function utf8Length(value) { return utf8Bytes(value).length; }

  function strongETag(value) {
    // If-Match uses strong comparison. A wildcard or validator list here would
    // silently weaken the read/modify/write protection; weak tags never match.
    if (typeof value !== 'string' || utf8Length(value) > 1024 || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value)) {
      fail('WebDAV requires a quoted strong ETag version validator for safe synchronization');
    }
    return value;
  }

  function basicAuthorization(username, password) {
    const bytes = utf8Bytes(username + ':' + password);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    if (typeof btoa === 'function') return 'Basic ' + btoa(binary);
    if (typeof Buffer !== 'undefined') return 'Basic ' + Buffer.from(bytes).toString('base64');
    fail('Basic authentication is unavailable in this environment');
  }

  function readBody(response, maxBytes) {
    const declared = response.headers && response.headers.get('Content-Length');
    if (declared !== null && declared !== undefined && declared !== '') {
      const length = Number(declared);
      if (!Number.isSafeInteger(length) || length < 0) return Promise.reject(new Error('WebDAV response has an invalid Content-Length'));
      if (length > maxBytes) return Promise.reject(new Error('WebDAV response exceeds the size limit'));
    }
    if (response.body && typeof response.body.getReader === 'function') {
      return (async () => {
        const reader = response.body.getReader(), chunks = [];
        let total = 0;
        try {
          while (true) {
            const item = await reader.read();
            if (item.done) break;
            total += item.value.byteLength;
            if (total > maxBytes) {
              try { await reader.cancel(); } catch (_) {}
              throw new Error('WebDAV response exceeds the size limit');
            }
            chunks.push(item.value);
          }
        } finally {
          if (typeof reader.releaseLock === 'function') reader.releaseLock();
        }
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        if (typeof TextDecoder === 'undefined') return String.fromCharCode(...bytes);
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      })();
    }
    if (typeof response.text !== 'function') return Promise.reject(new Error('WebDAV response body is unavailable'));
    return response.text().then(text => {
      if (typeof text !== 'string') throw new Error('WebDAV response body is invalid');
      if (utf8Length(text) > maxBytes) throw new Error('WebDAV response exceeds the size limit');
      return text;
    });
  }

  function createWebDavProvider(options) {
    options = options || {};
    if (!sync || typeof sync.parseSnapshot !== 'function') fail('Sync snapshot validation is unavailable');

    const endpoint = String(options.endpoint || '');
    let url;
    try { url = new URL(endpoint); } catch (_) { fail('A valid WebDAV endpoint URL is required'); }
    if (url.protocol !== 'https:') fail('WebDAV sync requires an HTTPS endpoint');
    if (!url.hostname || url.username || url.password || url.hash) fail('WebDAV endpoint must not contain credentials or a fragment');

    if (typeof options.username !== 'string' || options.username.length === 0 || options.username.includes(':') ||
        typeof options.password !== 'string') fail('Caller-provided WebDAV credentials (username and password) are required');
    const authorization = basicAuthorization(options.username, options.password);
    const maxBytes = options.maxBytes === undefined ? DEFAULT_MAX_BYTES : options.maxBytes;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > DEFAULT_MAX_BYTES) fail('Invalid WebDAV size limit');
    const fetcher = options.fetch || (typeof fetch === 'function' ? fetch : null);
    if (typeof fetcher !== 'function') fail('WebDAV sync is unavailable without fetch');

    function requestHeaders(extra) {
      return Object.assign({
        Accept: 'application/json',
        Authorization: authorization
      }, extra || {});
    }

    function etagHeader(etag) {
      if (etag === null || etag === undefined) return { 'If-None-Match': '*' };
      return { 'If-Match': strongETag(etag) };
    }

    function statusError(operation, response) {
      if (response.status === 401) return new Error('WebDAV authentication failed (401)');
      if (response.status === 403) return new Error('WebDAV access was denied (403)');
      return new Error('WebDAV ' + operation + ' failed (' + response.status + ')');
    }

    return {
      syncKey: JSON.stringify(['webdav', url.href, options.username]),
      async load() {
        const response = await fetcher(endpoint, {
          method: 'GET',
          headers: requestHeaders(),
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error'
        });
        if (response.status === 404) return { snapshot: null, etag: null };
        if (!response.ok) throw statusError('download', response);
        const text = await readBody(response, maxBytes);
        const snapshot = sync.parseSnapshot(text, { maxBytes });
        return { snapshot, etag: strongETag(response.headers && response.headers.get('ETag')) };
      },

      async save(snapshot, etag) {
        const parsed = sync.parseSnapshot(snapshot, { maxBytes });
        const body = JSON.stringify(parsed);
        if (utf8Length(body) > maxBytes) fail('WebDAV upload exceeds the size limit');
        const response = await fetcher(endpoint, {
          method: 'PUT',
          headers: requestHeaders(Object.assign({ 'Content-Type': 'application/json' }, etagHeader(etag))),
          body,
          credentials: 'omit',
          redirect: 'error'
        });
        if (response.status === 409 || response.status === 412) {
          const error = new Error('WebDAV copy changed; reload and merge before saving.');
          error.code = 'SYNC_CONFLICT';
          throw error;
        }
        if (!response.ok) throw statusError('upload', response);
        const returnedETag = response.headers && response.headers.get('ETag');
        return { saved: true, etag: returnedETag ? strongETag(returnedETag) : null };
      }
    };
  }

  return { createWebDavProvider };
}));
