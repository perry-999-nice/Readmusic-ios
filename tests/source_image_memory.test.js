const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { deflateSync } = require('node:zlib');
const Core = require('../web/core.js');

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(kind, data) {
  const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); out.write(kind, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8); return out;
}
function pngSource(totalBytes = 2 * 1024 * 1024, variant = 0) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const signature = Buffer.from([137,80,78,71,13,10,26,10]);
  const header = chunk('IHDR', ihdr), pixels = chunk('IDAT', deflateSync(Buffer.from([0,30,60,90,255]))), end = chunk('IEND', Buffer.alloc(0));
  const text = Buffer.alloc(totalBytes - signature.length - header.length - pixels.length - end.length - 12, 65 + variant % 26);
  Buffer.from('Comment\0').copy(text);
  const png = Buffer.concat([signature, header, pixels, chunk('tEXt', text), end]);
  assert.equal(png.length, totalBytes);
  return { mime:'image/png', width:1, height:1, dataUrl:'data:image/png;base64,' + png.toString('base64') };
}
function collect() { for (let i = 0; i < 3; i++) global.gc(); return process.memoryUsage().heapUsed; }

function runMemoryWorker(mode) {
  assert.equal(typeof global.gc, 'function', 'the isolated worker must run with --expose-gc');
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926, 'PNG fixture CRC uses the published CRC-32 check value');
  const source = pngSource(); assert.deepEqual(Core.validateSourceImage(source), []);
  const score = Core.createScore('piano'); score.sourceImage = source;
  const history = new Core.History(score); const before = collect(), started = process.hrtime.bigint();
  if (mode === 'history') {
    for (let i = 0; i < 100; i++) history.execute({ type:'metadata', patch:{title:'Retained revision '+i} });
  } else {
    for (let i = 1; i <= 16; i++) assert.deepEqual(Core.validateSourceImage(pngSource(2 * 1024 * 1024, i)), []);
  }
  const after = collect(), elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  if (mode === 'history') {
    assert.equal(history.score.title,'Retained revision 99');
    for (let i = 0; i < 100; i++) history.undo();
    assert.equal(history.canUndo,false); assert.equal(history.score.title,'Untitled');
    for (let i = 0; i < 100; i++) history.redo();
    assert.equal(history.canRedo,false); assert.equal(history.score.title,'Retained revision 99');
    assert.equal(history.score.sourceImage.dataUrl,source.dataUrl,'all retained undo/redo steps preserve the original attachment');
  }
  process.stdout.write(JSON.stringify({ mode, beforeMiB:before/1048576, afterMiB:after/1048576, deltaMiB:(after-before)/1048576, elapsedMs }));
}

if (process.argv[2] === '--source-image-memory-worker') {
  runMemoryWorker(process.argv[3]);
} else {
  const test = require('node:test');
  function isolatedMemory(mode) {
    const result = spawnSync(process.execPath, ['--expose-gc', __filename, '--source-image-memory-worker', mode], { encoding:'utf8', timeout:120000, maxBuffer:1024*1024 });
    assert.equal(result.error,undefined, String(result.error));
    assert.equal(result.status,0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }

  test('100 retained history edits share large immutable raster bytes instead of copying 2 MiB into each revision', () => {
    const memory = isolatedMemory('history');
    assert.ok(memory.deltaMiB < 64, 'retaining 100 small edits must stay below 64 MiB additional heap: '+JSON.stringify(memory));
  });

  test('validated source cache retains a bounded number of large attachments', () => {
    const memory = isolatedMemory('cache');
    assert.ok(memory.deltaMiB < 24, 'validating 16 distinct attachments must not retain an unbounded cache: '+JSON.stringify(memory));
  });

  test('score clones and exposed history snapshots keep independent attachment objects and editable contents', () => {
    const score = Core.createScore('piano'); score.sourceImage = pngSource(128);
    const copy = Core.clone(score), history = new Core.History(score);
    assert.notEqual(copy.sourceImage,score.sourceImage); assert.notEqual(copy.parts,score.parts);
    copy.sourceImage.width = 99; copy.sourceImage.dataUrl = 'javascript:alert(1)'; copy.parts[0].name = 'Changed';
    assert.equal(score.sourceImage.width,1); assert.match(score.sourceImage.dataUrl,/^data:image\/png;base64,/); assert.notEqual(score.parts[0].name,'Changed');
    score.sourceImage.height = 99;
    const first = history.score, second = history.score; assert.notEqual(first.sourceImage,second.sourceImage);
    first.sourceImage.height = 55; first.parts[0].name = 'External mutation';
    assert.equal(second.sourceImage.height,1); assert.equal(history.score.sourceImage.height,1); assert.notEqual(history.score.parts[0].name,'External mutation');
    history.execute({ type:'metadata', patch:{title:'New title'} }); assert.equal(history.undo().sourceImage.height,1); assert.equal(history.redo().sourceImage.height,1);
  });

  test('warming source validation cannot authorize changed metadata, unknown fields or changed bytes', () => {
    const source = pngSource(128); assert.deepEqual(Core.validateSourceImage(source), []);
    for (const changed of [
      { ...source, width:2 }, { ...source, height:2 }, { ...source, mime:'image/jpeg' },
      { ...source, onload:'alert(1)' }, { ...source, dataUrl:source.dataUrl.replace('iVBOR','AVBOR') },
      { ...source, dataUrl:source.dataUrl+'\n' }
    ]) assert.ok(Core.validateSourceImage(changed).length > 0,'cached validation must recheck every attachment change');
    assert.deepEqual(Core.validateSourceImage(source), []);
  });

  test('non-score clones retain normal JSON deep-copy semantics even when they have a sourceImage property', () => {
    const value = { sourceImage:{ ...pngSource(128), extra:{ rows:[1,2] } }, missing:undefined };
    const copy = Core.clone(value); copy.sourceImage.extra.rows.push(3); copy.sourceImage.width=99;
    assert.deepEqual(value.sourceImage.extra.rows,[1,2]); assert.equal(value.sourceImage.width,1); assert.equal(Object.hasOwn(copy,'missing'),false);
    assert.equal(Core.clone(undefined),undefined);
  });
}
