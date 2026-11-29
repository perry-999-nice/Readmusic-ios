const test = require('node:test');
const assert = require('node:assert/strict');
const Sync = require('../web/sync.js');

function library(title = 'First') {
  return {
    version: 1, activeId: 's1', folders: [],
    documents: [{ id: 's1', schemaVersion: 1, title, updatedAt: '2026-01-01T00:00:00.000Z' }]
  };
}

test('versioned snapshot round-trips a library and preserves its revision', () => {
  const text = Sync.createSnapshot(library(), { revision: 4 });
  const restored = Sync.parseSnapshot(text);
  assert.equal(restored.format, 'scorelab-sync');
  assert.equal(restored.version, 1);
  assert.equal(restored.revision, 4);
  assert.equal(restored.library.documents[0].title, 'First');
});

test('snapshot parser rejects unsupported versions, malformed data, and oversized input', () => {
  assert.throws(() => Sync.parseSnapshot('{'), /snapshot|JSON|invalid/i);
  assert.throws(() => Sync.createSnapshot(library(), { revision: -1 }), /revision|invalid/i);
  assert.throws(() => Sync.parseSnapshot(JSON.stringify({ format: 'scorelab-sync', version: 9, revision: 1, library: library() })), /version|unsupported/i);
  assert.throws(() => Sync.parseSnapshot('x'.repeat(20), { maxBytes: 10 }), /size|limit|large/i);
});

test('three-way merge combines independent edits and retains remote-only additions', () => {
  const base = library();
  const local = library('Local title');
  const remote = library();
  remote.folders.push({ id: 'f1', name: 'Cloud folder' });
  remote.documents.push({ id: 's2', schemaVersion: 1, title: 'Remote score' });
  const result = Sync.mergeLibraries(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.merged.documents.find(item => item.id === 's1').title, 'Local title');
  assert.equal(result.merged.documents.find(item => item.id === 's2').title, 'Remote score');
  assert.equal(result.merged.folders[0].name, 'Cloud folder');
});

test('three-way merge reports concurrent edits to the same score without discarding either', () => {
  const base = library();
  const local = library('Local title');
  const remote = library('Remote title');
  const result = Sync.mergeLibraries(base, local, remote);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].id, 's1');
  assert.equal(result.conflicts[0].kind, 'document');
  assert.equal(result.merged.documents[0].title, 'First');
});

test('three-way merge applies deletion only when the other side left that item unchanged', () => {
  const base = library();
  const local = { ...base, documents: [], activeId: null };
  const remote = { ...base, documents: [{ ...base.documents[0], updatedAt: '2026-01-02T00:00:00.000Z' }] };
  const result = Sync.mergeLibraries(base, local, remote);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].id, 's1');
});

