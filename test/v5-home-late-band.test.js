// Home leaves the page while the setup check is still on its way: the late answer must not write into a band that is gone.
// Seen in a full run: "TypeError: Cannot set properties of null (setting 'innerHTML')" at home.route.js, after a slow check
// answered once another screen had replaced Home. The Home screen needs a browser, so this pins the guard in the source;
// test/v5-edit-browser.test.js fails on any page exception and shows the real effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/v5/features/home/home.route.js', import.meta.url), 'utf8');

test('the setup band answer is dropped once Home has been left (alive is set before the check starts and tested in its answer)', () => {
  const aliveAt = src.indexOf('let alive = true;');
  const startAt = src.indexOf('loadPreflight(api).then(');
  assert.ok(aliveAt > 0 && startAt > 0, 'both lines exist');
  assert.ok(aliveAt < startAt, 'alive is declared before the check starts');
  const body = src.slice(startAt, src.indexOf('});', startAt));
  assert.match(body, /if \(!alive\) return;/, 'the answer returns first when Home was left');
  assert.ok(body.indexOf('if (!alive) return;') < body.indexOf("$('band-slot')"), 'and does so before it touches the band');
  assert.equal(src.split('let alive = true;').length - 1, 1, 'alive is declared once');
});
