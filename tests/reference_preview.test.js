const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../web/reference-preview.html'), 'utf8');

test('phone preview embeds the real editor instead of a separate mock score', () => {
  assert.match(html, /<iframe[^>]+src="index\.html\?demo=1"/);
  assert.doesNotMatch(html, /id="score-systems"|const panels =/);
});
