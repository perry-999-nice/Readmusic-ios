const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const Core = require('../web/core.js');
const fontHash = '691e6c058d221cecfef49378dc3997afbfccddf2682b9e8421b8f7a4e4670402';
const webPath = name => path.join(__dirname, '../web', name);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function fontModule() { return require('../web/music-font.js'); }
function embeddedLicense(bytes) {
  const tableCount = bytes.readUInt16BE(4);
  let offset;
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + i * 16;
    if (bytes.toString('ascii', record, record + 4) === 'name') offset = bytes.readUInt32BE(record + 8);
  }
  assert.ok(offset, 'original font contains an OpenType name table');
  const count = bytes.readUInt16BE(offset + 2), start = offset + bytes.readUInt16BE(offset + 4);
  for (let i = 0; i < count; i++) {
    const record = offset + 6 + i * 12;
    if (![0, 3].includes(bytes.readUInt16BE(record)) || bytes.readUInt16BE(record + 6) !== 13) continue;
    const length = bytes.readUInt16BE(record + 8), relative = bytes.readUInt16BE(record + 10);
    return Buffer.from(bytes.subarray(start + relative, start + relative + length)).swap16().toString('utf16le');
  }
  assert.fail('original font preserves its complete embedded license');
}
function score() {
  const doc = Core.createScore('piano');
  doc.title = '普通标题';
  const part = doc.parts[0];
  part.measures[0].events = [Core.makeNote(61, { lyrics: ['中文歌词'] }), Core.makeRest({ duration: 4 })];
  return doc;
}
function textNodes(svg) {
  return Array.from(svg.matchAll(/<text\s+([^>]*)>([^<]*)<\/text>/g), match => {
    const attributes = Object.fromEntries(Array.from(match[1].matchAll(/([\w-]+)="([^"]*)"/g), attr => [attr[1], attr[2]]));
    return { ...attributes, content: match[2] };
  });
}

test('portable music font data decodes to the unchanged reference OTF and retains its complete OFL', () => {
  const font = fontModule();
  const original = fs.readFileSync(webPath('fonts/Bravura.otf'));
  const decoded = Buffer.from(font.dataURI.slice('data:font/otf;base64,'.length), 'base64');
  assert.equal(font.family, 'Bravura');
  assert.equal(font.mime, 'font/otf');
  assert.equal(original.length, 585752);
  assert.equal(hash(original), fontHash);
  assert.equal(Buffer.compare(decoded, original), 0);
  assert.equal(fs.readFileSync(webPath('fonts/OFL.txt'), 'utf8').trimEnd(), embeddedLicense(original).trimEnd());
});

test('exported SVG embeds the unchanged font and applies calibrated music glyphs without changing ordinary text', () => {
  const font = fontModule();
  const out = require('../web/notation.js').renderSVG(score());
  const embedded = out.svg.match(/url\(["']?(data:font\/otf;base64,[A-Za-z\d+/=]+)["']?\)/);
  assert.ok(embedded, 'standalone SVG carries its font instead of depending on the viewer');
  assert.equal(hash(Buffer.from(embedded[1].split(',')[1], 'base64')), fontHash);
  assert.equal((out.svg.match(/@font-face/g) || []).length, 1);
  for (const url of out.svg.matchAll(/url\(["']?([^\s)"']+)/g)) assert.ok(url[1].startsWith('data:'), 'font assets stay offline');
  const nodes = textNodes(out.svg);
  const treble = nodes.find(node => node.class === 'treble-clef');
  const bass = nodes.find(node => node.class === 'bass-clef');
  const accidental = nodes.find(node => node.class === 'accidental');
  const rest = nodes.find(node => node.class === 'rest-symbol');
  for (const node of [treble, bass, accidental, rest]) {
    assert.ok(node, 'clefs, accidentals and rests are actual music-font glyphs');
    assert.equal(node['font-family'], font.family);
    assert.equal(Number(node['font-size']), 40, 'four staff spaces equal the font em');
  }
  const staffY = Array.from(out.svg.matchAll(/<line class="staff-line"[^>]* y1="([\d.]+)"/g), match => Number(match[1]));
  assert.equal(Number(treble.y), staffY[0] + 30, 'G-clef anchor sits on the G line');
  assert.equal(Number(bass.y), staffY[5] + 10, 'F-clef anchor sits on the F line');
  const head = out.svg.match(/<ellipse class="notehead"[^>]* cy="([\d.]+)"/);
  assert.ok(head);
  assert.equal(Number(accidental.y), Number(head[1]), 'accidental baseline follows the note rather than a system-text baseline');
  assert.notEqual(nodes.find(node => node.class === 'score-title')['font-family'], font.family);
  assert.notEqual(nodes.find(node => node.class === 'lyric')['font-family'], font.family);
});

test('browser entry order loads the font module before rendering a portable score', () => {
  const html = fs.readFileSync(webPath('index.html'), 'utf8');
  const scripts = Array.from(html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g), match => match[1]);
  const context = {};
  for (const name of scripts) {
    if (!['music-font.js', 'notation.js'].includes(name)) continue;
    vm.runInNewContext(fs.readFileSync(webPath(name), 'utf8'), context, { filename: name });
    if (name === 'notation.js') {
      const svg = context.ScoreNotation.renderSVG(score()).svg;
      assert.ok(svg.includes(context.ScoreMusicFont.dataURI), 'first browser render embeds the locally loaded font');
    }
  }
  assert.equal(context.ScoreMusicFont.family, 'Bravura');
  assert.equal(typeof context.ScoreNotation.renderSVG, 'function');
});
