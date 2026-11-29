const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const Sync = require('../web/sync.js');
const WebDav = require('../web/webdav.js');

const emptyLibrary = () => ({ version: 1, folders: [], documents: [], activeId: null });
const snapshot = (title, revision) => Sync.createSnapshot({
  version: 1, folders: [], activeId: 's1',
  documents: [{ id: 's1', schemaVersion: 1, title }]
}, { revision, updatedAt: '2026-11-29T00:00:00.000Z' });

async function localDav(t) {
  let stored = null, revision = 0;
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    requests.push({ method: req.method, path: req.url, headers: req.headers, body });
    if (req.headers.authorization !== 'Basic ' + Buffer.from('student:p@ss').toString('base64')) {
      res.writeHead(401).end(); return;
    }
    if (req.method === 'GET') {
      if (stored === null) res.writeHead(404).end();
      else res.writeHead(200, { ETag: '"v' + revision + '"', 'Content-Type': 'application/json' }).end(stored);
      return;
    }
    if (req.method === 'PUT') {
      const currentETag = stored === null ? null : '"v' + revision + '"';
      if ((req.headers['if-none-match'] === '*' && stored !== null) ||
          (req.headers['if-match'] !== undefined && req.headers['if-match'] !== currentETag)) {
        res.writeHead(412).end(); return;
      }
      if (req.headers['if-none-match'] === undefined && req.headers['if-match'] === undefined) {
        res.writeHead(428).end(); return;
      }
      const created = stored === null;
      stored = body; revision++;
      res.writeHead(created ? 201 : 204, { ETag: '"v' + revision + '"' }).end();
      return;
    }
    res.writeHead(405).end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  // Exercise real sockets and native fetch framing without weakening production
  // HTTPS validation. TLS trust and the actual NAS are separate device checks.
  const makeProvider = () => WebDav.createWebDavProvider({
    endpoint: 'https://nas.example:5006/ScoreLab/%E6%9B%B2%E5%BA%93.json',
    username: 'student', password: 'p@ss',
    fetch: (url, init) => fetch(origin + new URL(url).pathname, init)
  });
  return { makeProvider, requests, readStored: () => stored };
}

test('real WebDAV transport creates and restores a Unicode score library at its encoded path', async t => {
  const dav = await localDav(t);
  const provider = dav.makeProvider();
  assert.deepEqual(await provider.load(), { snapshot: null, etag: null });
  assert.deepEqual(await provider.save(snapshot('练习曲 🎼', 1), null), { saved: true, etag: '"v1"' });
  const restored = await provider.load();
  assert.equal(restored.snapshot.library.documents[0].title, '练习曲 🎼');
  assert.equal(restored.etag, '"v1"');
  assert.equal(dav.requests[1].path, '/ScoreLab/%E6%9B%B2%E5%BA%93.json');
});

test('real WebDAV transport preserves the winner of simultaneous creation and stale-version writes', async t => {
  const dav = await localDav(t);
  const first = dav.makeProvider(), second = dav.makeProvider();
  const initial = await Promise.all([first.load(), second.load()]);
  assert.equal(initial[0].snapshot, null); assert.equal(initial[1].snapshot, null);
  await first.save(snapshot('First device', 1), null);
  await assert.rejects(second.save(snapshot('Second device', 1), null), error => error.code === 'SYNC_CONFLICT');
  const [a, b] = await Promise.all([first.load(), second.load()]);
  await first.save(snapshot('Winning edit', 2), a.etag);
  await assert.rejects(second.save(snapshot('Stale edit', 2), b.etag), error => error.code === 'SYNC_CONFLICT');
  assert.equal(JSON.parse(dav.readStored()).library.documents[0].title, 'Winning edit');
  const restored = await second.load();
  assert.equal(restored.etag, '"v2"');
});

test('real WebDAV reads can feed a three-way merge without losing independent documents', async t => {
  const dav = await localDav(t);
  const provider = dav.makeProvider();
  const base = emptyLibrary();
  const local = { ...emptyLibrary(), activeId: 'local', documents: [{ id: 'local', schemaVersion: 1, title: 'Local' }] };
  await provider.save(snapshot('Remote', 1), null);
  const remote = await provider.load();
  const result = Sync.mergeLibraries(base, local, { ...remote.snapshot.library, activeId: null });
  assert.deepEqual(result.conflicts, []);
  await provider.save(Sync.createSnapshot(result.merged, { revision: 2 }), remote.etag);
  const recovered = await dav.makeProvider().load();
  assert.deepEqual(recovered.snapshot.library.documents.map(item => item.title).sort(), ['Local', 'Remote']);
});
