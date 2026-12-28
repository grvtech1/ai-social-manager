// The first edit's face on the real Edit route, with the stand-in page and server of v5-edit-route-kit.js (the server
// runs the real commands): the slip, its questions, the text and listening. Made-up talk only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, open, fakeVideo } from './v5-edit-route-kit.js';
import { TAKES, editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';

const PKG = firstPackage();
export const openFirst = (t, over = {}) => open(t, { editorTakes: editorTakes(TAKES), pkg: PKG, video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES) }, ...over });
const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const slip = (page) => plain(page.shown('#e-first'));
const blacks = (page) => ['#e-head', '#e-first', '#e-doc', '#e-bands'].flatMap((x) => page.shown(x).match(/class="btn[^"]* k"/g) ?? []).length;
const keptLines = (page) => page.truth().takePlan.lines.filter((l) => l.status === 'kept').length;

test('the slip says what the first edit did, asks two things, and has the one black button', async (t) => {
  const page = await openFirst(t);
  assert.match(slip(page), /^First edit \d:\d\d, now about \d:\d\d 10 lines say something again\. Every number in them stays in your video\. .*Cut them to about \d:\d\d 7 lines look like side talk or broken starts\./);
  assert.match(slip(page), /3 lines and \d+ long pauses are out\./);
  assert.equal(blacks(page), 1);
  assert.match(page.shown('#e-head'), /Your first edit is ready/);
  assert.match(plain(page.shown('#e-head')), /Made from 3 takes\./);
});

test('"Cut them" is one request, says what it did, and one Undo brings every line back', async (t) => {
  const page = await openFirst(t);
  const before = keptLines(page);
  await page.click({ first: 'cut:again' });
  assert.deepEqual(page.writes.map((w) => [w.path.split('/').pop(), w.body.command?.type]), [['command', 'lines.decision']]);
  assert.equal(keptLines(page), before - 10);
  assert.match(slip(page), /Said again: 10 lines out\. Undo 7 lines look like/);
  assert.match(slip(page), /13 lines and \d+ long pauses are out in all\./);
  assert.match(page.text('#e-firstsay'), /^Said again: 10 lines out\. Your video is about \d:\d\d now\.$/);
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
  assert.match(slip(page), /^First edit \d:\d\d, now about \d:\d\d Only here: you kept 1 line\. 20 lines and \d+ long pauses are out in all\. Hear what I cut \(\d:\d\d\) Undo$/);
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
  assert.equal(blacks(page), 1);
  assert.equal(page.writes.length, 1, 'nothing is sent before the yes');
  await page.key('Escape');
  assert.doesNotMatch(slip(page), /Put every line back\?/);
  await page.click({ first: 'all:ask' });
  await page.click({ first: 'all:yes' });
  assert.equal(keptLines(page), page.truth().takePlan.lines.length);
  assert.match(slip(page), /Every line is back in\./);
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
  assert.doesNotMatch(slip(page), /Said again/);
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
  assert.match(docText(page), /1 line out 0:\d\d Most people water them every single morning\. said again Hear Put back/);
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

/** Plays on, a tenth of a second a frame, until `until()` or the video stops. */
const play = (page, until, most = 4000) => { for (let i = 0; i < most && !until() && !page.video.paused; i += 1) { page.video.currentTime += 0.1; page.runFrames(); } };
const at = (page) => Number(slip(page).match(/Hearing (\d+) of/)?.[1] ?? 0);
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('"Hear them": the lines play faster, he keeps two, and the rest leaves in one step with one Undo', async (t) => {
  const page = await openFirst(t);
  const before = keptLines(page);
  await page.click({ first: 'hear:again' });
  assert.equal(page.video.paused, false);
  assert.match(slip(page), /Hearing 1 of 10\. What you do not keep is cut at the end\. Pause Next Stop/);
  page.runFrames();
  assert.equal(page.video.playbackRate, 1.5);
  play(page, () => at(page) === 3);
  await page.key('k'); // in the first second of the third line: the second one is meant
  play(page, () => at(page) === 5);
  play(page, () => page.video.paused, 25);
  await page.click({ first: 'keepit' });
  assert.match(slip(page), /Hearing 5 of 10, 2 kept\./);
  play(page, () => false);
  assert.equal(page.video.paused, true);
  assert.equal(page.writes.length, 0, 'a moment to keep the last one');
  await later(1100);
  await page.click({}); // settles
  assert.deepEqual(page.writes.map((w) => w.body.commands.map((c) => [c.lineIds.length, c.decision])), [[[8, 'drop'], [2, null]]]);
  assert.equal(keptLines(page), before - 8);
  assert.match(slip(page), /Said again: 8 lines out, you kept 2\. Undo/);
  assert.deepEqual(page.heard.map(({ seconds, ...x }) => [x, seconds > 10]), [[{ kind: 'again', lines: 10, heard: 10, kept: 2, ended: true }, true]]);
  assert.doesNotMatch(slip(page), /say something again/, 'what he kept is not asked again');
  await page.click({ first: 'undo' });
  assert.equal(keptLines(page), before);
  assert.match(slip(page), /10 lines say something again/);
});

test('Stop, Escape and moving the player cut nothing; Pause waits', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'hear:side' });
  play(page, () => at(page) === 2);
  await page.click({ first: 'pause' });
  assert.equal(page.video.paused, true);
  assert.match(slip(page), /Go on Next Stop/);
  await page.click({ first: 'pause' });
  assert.equal(page.video.paused, false);
  await page.click({ first: 'stop' });
  assert.equal(page.video.paused, true);
  assert.match(slip(page), /7 lines look like side talk/);
  assert.equal(page.text('#e-firstsay'), 'Stopped. Nothing was cut.');
  await page.click({ first: 'hear:side' });
  await page.key('Escape');
  assert.equal(at(page), 0);
  await page.click({ first: 'hear:side' });
  await page.click({ seek: '' }, { clientX: 90, getBoundingClientRect: () => ({ left: 0, width: 100 }) });
  assert.equal(at(page), 0, 'the timeline moved the player');
  await later(1100);
  assert.equal(page.writes.length, 0);
});

test('Next goes on; after the last line it is the end', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'hear:side' });
  for (let i = 0; i < 6; i += 1) await page.click({ first: 'next' });
  assert.equal(at(page), 7);
  await page.click({ first: 'next' });
  assert.equal(page.writes.length, 1);
  assert.match(slip(page), /7 lines out\./);
});

test('"Hear what I cut" plays every line the app took out and changes nothing; one line can be heard in its place', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'hear:out' });
  assert.match(slip(page), /Hearing 1 of 3\. These lines are out\./);
  assert.match(docText(page), /1 line out 0:\d\d Most people .*? said again Hear Put back/, 'the place of the line that plays stands open');
  play(page, () => false);
  await later(20);
  assert.equal(at(page), 0);
  await page.click({ first: dataOf(page, 'open') });
  await page.click({ first: dataOf(page, 'one') });
  assert.equal(page.video.paused, false);
  play(page, () => false);
  await later(20);
  assert.equal(page.writes.length, 0);
});

test('leaving while it plays, or in the last second, cuts nothing', async (t) => {
  const page = await openFirst(t);
  await page.click({ first: 'hear:side' });
  play(page, () => false);
  page.unmount();
  await later(1100);
  assert.equal(page.writes.length, 0);
});

test('while the preview is being made there is nothing to hear, and it says so', async (t) => {
  const page = await openFirst(t, { reads: { [`/api/content/${ID}/takes`]: () => ({ ...takesAnswer(TAKES), roll: { ...takesAnswer(TAKES).roll, state: 'making', url: null } }) } });
  assert.match(page.shown('#e-first'), /data-first="hear:again" aria-disabled="true"/);
  assert.match(slip(page), /You can hear them when the preview is ready\./);
  await page.click({ first: 'cut:again' });
  assert.equal(page.writes.filter((w) => w.path.includes('/editor/')).length, 1, 'cutting needs no preview');
});

test('a sentence said three times: "3 of 3" shows the others, each heard in its place, and one press uses it', async (t) => {
  const page = await openFirst(t);
  const [, k] = page.shown('#e-doc').match(/data-first="tell:(\d+)"[^>]*>3 of 3</);
  await page.click({ first: `tell:${k}` });
  assert.match(docText(page), /1 of 3 Most people .*? Hear Use this one 2 of 3 Most people .*? Hear Use this one/);
  await page.click({ first: `told:${k}.1` });
  assert.equal(page.video.paused, false);
  page.runFrames();
  assert.equal(page.video.playbackRate, 1, 'at the speed it was said');
  play(page, () => false);
  await later(20);
  assert.equal(page.writes.length, 0);
  const said = page.truth().takePlan.lines;
  await page.click({ first: `use:${k}.1` });
  assert.equal(page.writes.length, 1);
  assert.match(docText(page), /1 of 3/);
  assert.equal(page.text('#e-firstsay'), 'The sentence is told the other way now.');
  await page.ctrlZ();
  assert.deepEqual(page.truth().takePlan.lines, said);
});

/** A video whose lines come from the newest take only: any package that is no first edit; the server offers one. */
const offering = (t, ai, job) => openFirst(t, {
  pkg: { ...PKG, takePlan: { ...PKG.takePlan, by: 'lines from the recording', marks: undefined, cuts: undefined, tellings: undefined } },
  editorExtra: { firstEdit: { takes: 3, ai } }, reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES), '/api/jobs/j1': () => ({ job: job() }) },
});

test('an old recording of three takes: a first edit is offered, and it says where the words go', async (t) => {
  const page = await offering(t, 'google', () => ({ status: 'running' }));
  assert.match(slip(page), /This edit uses only your newest take\. Your words go to Google's free AI\. Without it the app uses simple rules\. Make a first edit from all 3 takes Use simple rules only$/);
  assert.equal(blacks(page), 1, 'Next stays the black one');
  await page.click({ first: 'make:rules' });
  assert.deepEqual(page.made, [{ ai: false, reader: 'google' }]);
  assert.match(slip(page), /Making it from 3 takes/);
  await page.click({ first: 'make:ai' });
  assert.equal(page.made.length, 1, 'one at a time');
});

test('with no free AI to ask, nothing is sent and one way is offered; a job that fails is told', async (t) => {
  const page = await offering(t, 'none', () => ({ status: 'failed' }));
  assert.match(slip(page), /The app uses simple rules\. Nothing is sent\. Make a first edit from all 3 takes$/);
  await page.click({ first: 'make:ai' });
  assert.deepEqual(page.made, [{ ai: false, reader: 'none' }]);
  await later(3200);
  assert.match(slip(page), /The first edit was not made\. Your edit is as it was\. Try again\./);
});

test('a first edit made again puts "Play what changed" and a chosen part away: they name words of the edit before', async (t) => {
  const page = await offering(t, 'none', () => ({ status: 'succeeded' }));
  await page.click({ w: '2' });
  await page.ctrlZ();
  assert.match(plain(page.shown('#e-part')), /Play a part Try another opening Play what changed/);
  await page.click({ part: 'pick' });
  await page.click({ first: 'make:rules' });
  assert.equal(page.made.length, 1);
  await later(3200);
  assert.equal(plain(page.shown('#e-part')), 'Play a part Try another opening');
});

test('after a change of his own the first edit is offered no more', async (t) => {
  const page = await offering(t, 'google', () => null);
  await page.click({ w: '2' });
  assert.equal(page.shown('#e-first'), '');
});
