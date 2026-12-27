// The first edit's face on the real Edit route, with the stand-in page and server of v5-edit-route-kit.js (the server
// runs the real commands): the slip, its questions, the text and listening. Made-up talk only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, open, fakeVideo } from './v5-edit-route-kit.js';
import { TAKES, editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';

const PKG = firstPackage();
export const openFirst = (t, over = {}) => open(t, { editorTakes: editorTakes(TAKES), pkg: PKG, video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES) }, ...over });
const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const slip = (page) => plain(page.shown('#e-first'));
const blacks = (page) => ['#e-head', '#e-first', '#e-doc', '#e-bands'].flatMap((x) => page.shown(x).match(/class="btn[^"]* k"/g) ?? []).length;
const keptLines = (page) => page.truth().takePlan.lines.filter((l) => l.status === 'kept').length;

test('the slip says what the first edit did, asks two things, and has the one black button', async (t) => {
  const page = await openFirst(t);
  assert.match(slip(page), /^First edit \d:\d\d to \d:\d\d 10 lines say something again\. Every number in them stays in your video\. .*Cut them to \d:\d\d 7 lines look like side talk or broken starts\./);
  assert.match(slip(page), /3 lines are out\./);
  assert.equal(blacks(page), 1);
  assert.match(page.shown('#e-head'), /Your first edit is ready/);
  assert.match(plain(page.shown('#e-head')), /Made from 3 takes\. Red = cut\./);
});

test('"Cut them" is one request, says what it did, and one Undo brings every line back', async (t) => {
  const page = await openFirst(t);
  const before = keptLines(page);
  await page.click({ first: 'cut:again' });
  assert.deepEqual(page.writes.map((w) => [w.path.split('/').pop(), w.body.command?.type]), [['command', 'lines.decision']]);
  assert.equal(keptLines(page), before - 10);
  assert.match(slip(page), /10 lines out\. \d:\d\d now\. Undo 7 lines look like/);
  assert.match(slip(page), /13 lines are out in all\./);
  assert.match(page.text('#e-firstsay'), /^10 lines out\. /);
  await page.click({ first: 'undo' });
  assert.equal(keptLines(page), before);
  assert.match(slip(page), /10 lines say something again/);
  assert.doesNotMatch(slip(page), /10 lines out/);
});

test('all questions answered: the slip stays short and Next is the black button', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'cut:again' });
  await page.click({ first: 'cut:side' });
  assert.match(slip(page), /Only here: 28 September\. Keep it\?/);
  await page.click({ first: 'keep:fact' });
  assert.match(slip(page), /1 kept, nothing cut\. Undo/);
  assert.equal(page.shown('#e-first').includes('data-ask'), false);
  assert.equal(blacks(page), 1);
  assert.match(page.shown('#e-head'), /class="btn k" id="e-next"/);
});

test('"Start from everything I said" asks first, puts every line back, and one Undo takes that back', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'cut:again' });
  const cut = keptLines(page);
  await page.click({ first: 'all:ask' });
  assert.match(slip(page), /Put every line back\?/);
  assert.equal(page.writes.length, 1, 'nothing is sent before the yes');
  await page.key('Escape');
  assert.doesNotMatch(slip(page), /Put every line back\?/);
  await page.click({ first: 'all:ask' });
  await page.click({ first: 'all:yes' });
  assert.equal(keptLines(page), page.truth().takePlan.lines.length);
  assert.match(slip(page), /Every line is back in\. Undo/);
  assert.equal(page.shown('#e-head').includes('all:ask'), false, 'nothing left to put back');
  await page.click({ first: 'undo' });
  assert.equal(keptLines(page), cut);
});

test('a refused answer changes nothing, says why, and the question stands', async (t) => {
  const page = await openFirst(t);
  page.refuseWrite(1, 422, { code: 'validation_failed', message: 'Not this one' });
  await page.click({ first: 'cut:again' });
  assert.match(slip(page), /10 lines say something again/);
  assert.match(page.shown('#e-doc'), /Not this one/);
  assert.doesNotMatch(slip(page), /lines out\. /);
});

test('a second press while the first is on its way sends nothing', async (t) => {
  const page = await openFirst(t);
  page.hold();
  await page.click({ first: 'cut:again' });
  assert.match(page.shown('#e-first'), /data-first="cut:again" aria-disabled="true"/);
  await page.click({ first: 'cut:again' });
  await page.click({ first: 'cut:side' });
  await page.release();
  assert.equal(page.writes.length, 1);
});

test('an edit that is no first edit has no slip and keeps its words', async (t) => {
  const page = await open(t);
  assert.equal(page.shown('#e-first'), '');
  assert.match(page.shown('#e-head'), /Your edit is ready/);
  assert.match(page.shown('#e-head'), /class="btn k" id="e-next"/);
});

test('a draft of an older version is not asked anything', async (t) => {
  const page = await openFirst(t, { stale: true });
  assert.equal(page.shown('#e-first').includes('data-ask'), false);
});

const docText = (page) => plain(page.shown('#e-doc'));
const dataOf = (page, name) => page.shown('#e-doc').match(new RegExp(`data-first="(${name}:\\d+)"`))?.[1];

test('a place where a line is out is one thin row: it opens, says why, and puts the line back in one request', async (t) => {
  const page = await openFirst(t);
  assert.equal((page.shown('#e-doc').match(/data-first="open:/g) ?? []).length, 3);
  assert.doesNotMatch(page.shown('#e-doc'), /ln dropped/, 'no struck lines between the others');
  assert.match(docText(page), /Cuts 34 /);
  await page.click({ first: dataOf(page, 'open') });
  assert.match(docText(page), /1 line out 0:\d\d Most people water them every single morning\. said again Put back/);
  const before = keptLines(page);
  await page.click({ first: dataOf(page, 'back') });
  assert.equal(page.writes.length, 1);
  assert.equal(keptLines(page), before + 1);
  assert.equal((page.shown('#e-doc').match(/data-first="open:/g) ?? []).length, 2);
  assert.doesNotMatch(slip(page), /Undo/, 'the text does not move under him: the head has Undo');
  assert.equal(page.text('#e-firstsay'), 'The line is back in.');
  await page.ctrlZ();
  assert.equal(keptLines(page), before);
});

test('the Cuts tab shows every place open, and a word he cuts himself is counted with them', async (t) => {
  const page = await openFirst(t);
  await page.click({ tab: 'cuts' });
  assert.equal((docText(page).match(/Put back/g) ?? []).length, 3);
  assert.match(docText(page), /broke off/);
  assert.equal(page.shown('#e-doc').includes('data-first="open:'), false);
  await page.click({ tab: 'all' });
  await page.click({ w: '2' });
  assert.match(docText(page), /Cuts 35 /);
});

test('an asked line carries its question; the press shows Cut and Keep for this one line', async (t) => {
  const page = await openFirst(t);
  assert.equal((page.shown('#e-doc').match(/class="ln asked/g) ?? []).length, 18, 'ten, seven and one');
  assert.match(docText(page), /only here\?/);
  const [, k] = page.shown('#e-doc').match(/data-first="ask:(\d+)" aria-expanded="false">side talk\?/);
  await page.click({ first: `ask:${k}` });
  assert.ok(page.shown('#e-doc').includes(`data-first="cut1:${k}"`));
  const before = keptLines(page);
  await page.click({ first: `cut1:${k}` });
  assert.equal(keptLines(page), before - 1);
  assert.match(slip(page), /6 lines look like side talk/);
  const [, j] = page.shown('#e-doc').match(/data-first="ask:(\d+)" aria-expanded="false">side talk\?/);
  await page.click({ first: `keep1:${j}` });
  assert.equal(keptLines(page), before - 1);
  assert.match(slip(page), /5 lines look like side talk/);
});

test('the arrow keys pass over what is out', async (t) => {
  const page = await openFirst(t);
  const out = page.truth().takePlan.lines.filter((l) => l.status === 'dropped').length;
  assert.ok(out > 0);
  const seen = new Set();
  for (let i = 0; i < 45; i += 1) { await page.key('ArrowDown'); seen.add(page.shown('#e-doc').match(/class="ln[^"]* focus" data-line="(\d+)"/)?.[1]); }
  assert.equal(seen.has(undefined), false);
  assert.equal(seen.size, 36);
});
