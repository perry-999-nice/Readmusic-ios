const test = require('node:test');
const assert = require('node:assert/strict');
const Sync = require('../web/sync.js');
const WebDav = require('../web/webdav.js');

function library(title = 'First') {
  return { version: 1, folders: [], activeId: 's1', documents: [{ id: 's1', schemaVersion: 1, title }] };
}

function snapshot(title = 'First', revision = 1) {
  return Sync.createSnapshot(library(title), { revision, updatedAt: '2026-11-28T00:00:00.000Z' });
}

function response(status, body = '', headers = {}) {
  const map = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { status, ok: status >= 200 && status < 300, headers: { get: name => map.get(name.toLowerCase()) || null }, text: async () => body };
}

function provider(fetch, options = {}) {
  return WebDav.createWebDavProvider({ endpoint: 'https://nas.example.net:5006/music/scoresync.json', username: 'student', password: 'p@ss', fetch, ...options });
}

test('WebDAV GET returns a validated snapshot and ETag', async () => {
  const calls = [];
  const p = provider(async (url, init) => { calls.push({ url, init }); return response(200, snapshot(), { ETag: '"v1"' }); });
  const result = await p.load();
  assert.equal(result.snapshot.revision, 1);
  assert.equal(result.snapshot.library.documents[0].title, 'First');
  assert.equal(result.etag, '"v1"');
  assert.equal(calls[0].url, 'https://nas.example.net:5006/music/scoresync.json');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.Authorization, 'Basic ' + Buffer.from('student:p@ss', 'utf8').toString('base64'));
  assert.equal(calls[0].init.redirect, 'error');
});

test('WebDAV GET treats a missing remote file as an empty library', async () => {
  const result = await provider(async () => response(404)).load();
  assert.deepEqual(result, { snapshot: null, etag: null });
});

test('WebDAV PUT uses If-Match for an existing ETag and validates the response', async () => {
  let request;
  const p = provider(async (_url, init) => { request = init; return response(204, '', { ETag: '"v2"' }); });
  const result = await p.save(snapshot('Changed', 2), '"v1"');
  assert.equal(request.method, 'PUT');
  assert.equal(request.headers['If-Match'], '"v1"');
  assert.equal(request.headers['If-None-Match'], undefined);
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(JSON.parse(request.body).library.documents[0].title, 'Changed');
  assert.deepEqual(result, { saved: true, etag: '"v2"' });
});

test('WebDAV PUT uses If-None-Match to prevent overwriting when no ETag exists', async () => {
  let request;
  const p = provider(async (_url, init) => { request = init; return response(201, '', { ETag: '"created"' }); });
  await p.save(snapshot(), null);
  assert.equal(request.headers['If-None-Match'], '*');
  assert.equal(request.headers['If-Match'], undefined);
});

test('WebDAV conditional conflicts expose the shared sync conflict code', async () => {
  for (const status of [409, 412]) {
    await assert.rejects(provider(async () => response(status)).save(snapshot(), '"stale"'), error => error.code === 'SYNC_CONFLICT');
  }
});

test('WebDAV rejects insecure, malformed, and credential-bearing endpoints', () => {
  for (const endpoint of ['http://nas.example.net/scoresync.json', 'not a URL', 'https://student:secret@nas.example.net/scoresync.json']) {
    assert.throws(() => WebDav.createWebDavProvider({ endpoint, username: 'student', password: 'p@ss', fetch: async () => response(200) }), /HTTPS|URL|credential/i);
  }
});

test('WebDAV rejects missing credentials and malformed ETag request values', async () => {
  assert.throws(() => WebDav.createWebDavProvider({ endpoint: 'https://nas.example.net/a.json', fetch: async () => response(200) }), /credential/i);
  const p = provider(async () => response(204));
  await assert.rejects(p.save(snapshot(), 'bad\r\nheader'), /ETag/i);
});

test('WebDAV applies request and response size limits', async () => {
  const tooLarge = snapshot().repeat(5);
  const p = provider(async () => response(200, tooLarge, { 'Content-Length': String(Buffer.byteLength(tooLarge)) }), { maxBytes: 100 });
  await assert.rejects(p.load(), /size|limit|large/i);
  const p2 = provider(async () => response(204), { maxBytes: 100 });
  await assert.rejects(p2.save(snapshot(), null), /size|limit|large/i);
});

test('WebDAV rejects malformed or invalid sync snapshots and HTTP errors', async () => {
  await assert.rejects(provider(async () => response(200, '{')).load(), /snapshot|JSON|invalid/i);
  await assert.rejects(provider(async () => response(200, JSON.stringify({ format: 'scorelab-sync', version: 8 }))).load(), /version|unsupported/i);
  await assert.rejects(provider(async () => response(401)).load(), /401/);
  await assert.rejects(provider(async () => response(500)).save(snapshot(), null), /500/);
});

test('WebDAV does not follow redirects with Basic credentials', async () => {
  let request;
  const p = provider(async (_url, init) => { request = init; return response(302); });
  await assert.rejects(p.load(), /302/);
  assert.equal(request.redirect, 'error');
});

test('WebDAV refuses unsafe version validators before sending a conditional overwrite', async () => {
  let requests = 0;
  const p = provider(async () => { requests++; return response(204); });
  for (const etag of ['*', 'W/"v1"', 'v1', '"one", "two"', '"space value"', '"bad\tvalue"']) {
    await assert.rejects(p.save(snapshot(), etag), /ETag|version|validator/i);
  }
  assert.equal(requests, 0);
});

test('WebDAV refuses an existing snapshot without a usable strong version validator', async () => {
  for (const etag of [null, '*', 'W/"v1"', '"one", "two"']) {
    const headers = etag === null ? {} : { ETag: etag };
    await assert.rejects(provider(async () => response(200, snapshot(), headers)).load(), /ETag|version|validator/i);
  }
});

test('WebDAV preserves a quoted opaque version value including comma and backslash', async () => {
  const etag = '"version,with\\separator"';
  const p = provider(async (_url, init) => {
    if (init.method === 'GET') return response(200, snapshot(), { ETag: etag });
    assert.equal(init.headers['If-Match'], etag);
    return response(204);
  });
  const current = await p.load();
  await p.save(snapshot('Revised', 2), current.etag);
});
