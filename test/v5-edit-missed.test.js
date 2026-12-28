// Speech nobody understood on the Edit screen (an entry of the transcript, src/edit/unheard.js): a line of its own at its
// place, with Listen, Keep and Cut; one question about all of them in the slip of the first edit; and what is typed there
// is its caption. Made-up talk only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { buildDoc, summaryOf } from '../public/v5/features/edit/doc.model.js';
import { diffDocView } from '../public/v5/features/edit/doc.patch.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { answerCommands, firstModel, lostMarks, textOf } from '../public/v5/features/edit/first.model.js';
import { slipView } from '../public/v5/features/edit/first.view.js';
import { endsInCuts, startHearing } from '../public/v5/features/edit/first.hear.model.js';
import { captionRows, lineCommand, slipsOf } from '../public/v5/features/edit/cap.model.js';
import { onScreenView } from '../public/v5/features/edit/cap.view.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { ID, fakeVideo, open } from './v5-edit-route-kit.js';
import { editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';
import { missed, take } from './first-edit-helpers.js';

const SMALL = 'Your plants die because of one small habit';
const WATER = 'Most people water them every single morning';
const ROOTS = 'The roots cannot breathe when the soil stays wet';
const CLAY = 'A cheap clay pot works better than a pretty one';
const LONG = '14 s here were not understood.';
const SHORT = '1 s here was not understood.';

const ONE = [take('t1', [SMALL, missed(14), WATER, ROOTS])];
const TWO = [take('t1', [SMALL, missed(14), WATER]), take('t2', [ROOTS, missed(1.2), CLAY])];
/** The first edit of these takes: every sentence that was heard stays. */
const built = (takes, heard) => firstPackage({ takes, answer: Array.from({ length: heard }, () => ({ use: true, reason: null, sameAs: null })) });
const PKG = built(TWO, 4);
/** The same takes in a plan that is no first edit: the screen without a slip. */
const plainPlan = (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, by: 'lines: the newest recording' } });

const run = (pkg, takes, commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, { takeWords: takes.find((t) => t.id === c.takeId)?.words }).project.package, pkg);
function screen(pkg, takes = TWO) {
  const s = screenState({ detail: { item: { id: 'c1' } }, editor: { rev: 1, takes: editorTakes(takes), project: { package: pkg } }, takes: takesAnswer(takes) });
  const doc = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules });
  const rate = { rules: s.rules, speed: s.speed };
  const { roll } = s.take;
  const wordsOf = roll ? roll.toWords : (_, a, b) => Array.from({ length: b - a + 1 }, (__, i) => a + i);
  return { s, doc, clock: outputClock(doc, rate), rows: doc.lines.filter((l) => l.missed), model: firstModel({ doc, plan: s.pkg.takePlan, rate, wordsOf }) };
}
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a.toFixed(2)} and ${b.toFixed(2)}`);
const plain = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const acts = (markup) => [...String(markup).matchAll(/data-first="([a-z0-9]+):[a-z0-9]+"/g)].map((m) => m[1]);
/** The line that says it, as the text shows it. */
function rowOf(pkg, takes = TWO, opts = {}) {
  const { doc, clock } = screen(pkg, takes);
  return String(docView(doc, { clock, hear: 'on', ...opts })).match(/<p class="ln[^>]*>(?:(?!<\/p>).)*14 s here were not understood(?:(?!<\/p>).)*<\/p>/s)?.[0] ?? '';
}

test('speech nobody understood is a line of its own, and every other line reads as before', () => {
  const { doc, rows } = screen(PKG);
  assert.deepEqual(rows.map((l) => [l.kind, l.missed, textOf(doc, l)]), [['dropped', 'open', LONG], ['dropped', 'open', SHORT]]);
  assert.ok(doc.lines.every((l) => l.missed || !('missed' in l)) && doc.words.every((w) => w.unheard || !('unheard' in w)));
  assert.equal(summaryOf(doc).left, 0, 'it waits for an answer: it is no cut');
});

test('the slip asks about them first, and "Keep them" promises the length the server makes', () => {
  const { model, rows } = screen(PKG);
  const [q] = model.questions;
  assert.deepEqual([q.kind, q.n, q.ids], ['unheard', 2, rows.map((l) => l.id)]);
  near(q.hear, 15.2 / 1.5, 0.01, 'as long as they take to hear');
  assert.deepEqual([model.scissors.length, model.out.n], [0, 0], 'they are not among the cuts');
  const after = screen(run(PKG, TWO, answerCommands({ keep: q.ids })));
  near(after.model.now, q.left, 1e-6, 'after Keep them');
  assert.deepEqual(after.rows.map((l) => l.missed), ['kept', 'kept']);
  assert.deepEqual(after.model.questions, []);
});

test('cut: they stay out, nothing asks again, and they stand with the lines that are out', () => {
  const before = screen(PKG);
  const after = screen(run(PKG, TWO, answerCommands({ drop: before.model.questions[0].ids })));
  assert.deepEqual(after.rows.map((l) => l.missed), ['out', 'out']);
  assert.deepEqual(after.model.questions, []);
  near(after.model.now, before.model.now, 1e-6, 'the video is as long as before');
  assert.deepEqual(after.model.scissors.flatMap((p) => p.lines.map((l) => [l.text, l.why])), [[LONG, 'you'], [SHORT, 'you']]);
});

test('one take with nothing else to ask has the slip too', () => {
  const { model } = screen(built(ONE, 3), ONE);
  assert.deepEqual([model.takes, model.nothing, model.questions.map((q) => [q.kind, q.n])], [1, false, [['unheard', 1]]]);
});

test('an answered part whose line is gone is no lost question', () => {
  const plan = { marks: [{ lineId: 'a', ask: 'unheard', cut: true }, { lineId: 'b', ask: 'unheard', kept: true }, { lineId: 'c', ask: 'unheard' }] };
  assert.equal(lostMarks(plan, { marks: [] }), 1);
});

test('its line has Listen, Keep and Cut, and says where the part is now', () => {
  const [id] = screen(PKG).rows.map((l) => l.id);
  const kept = run(PKG, TWO, answerCommands({ keep: [id] }));
  const out = run(PKG, TWO, answerCommands({ drop: [id] }));
  assert.deepEqual(acts(rowOf(PKG)), ['one', 'keep1', 'cut1']);
  assert.match(plain(rowOf(PKG)), /^14 s here were not understood\. not in your video yet Listen Keep Cut$/);
  assert.match(rowOf(PKG), /aria-label="Keep: 14 s here were not understood\."/);
  assert.match(rowOf(PKG), new RegExp(`data-lineid="${id}"`), 'the line that plays can be marked');
  assert.doesNotMatch(rowOf(PKG), /data-w=/, 'it is no word to press');
  assert.deepEqual(acts(rowOf(kept)), ['one', 'cut1']);
  assert.match(plain(rowOf(kept)), /^0:\d\d 14 s here were not understood\. Listen Cut$/);
  assert.deepEqual(acts(rowOf(plainPlan(out))), ['one', 'keep1']);
  assert.match(plain(rowOf(plainPlan(out))), /^14 s here were not understood\. left out Listen Keep$/);
});

test('without a preview there is nothing to listen to; a draft of an older version takes no answer', () => {
  assert.deepEqual(acts(rowOf(PKG, TWO, { hear: 'none' })), ['keep1', 'cut1']);
  assert.match(rowOf(PKG, TWO, { hear: 'wait' }), /data-first="one:1"[^>]* aria-disabled="true"/);
  assert.deepEqual(acts(rowOf(PKG, TWO, { locked: true })), ['one']);
});

test('in a video from a script it is in no line: a row of its own between the words that are not used', () => {
  const pkg = plainPlan(built(ONE, 3));
  const [, gone, next] = pkg.takePlan.lines;
  const lines = pkg.takePlan.lines.filter((l) => l !== gone && l !== next);
  const { doc } = screen({ ...pkg, takePlan: { ...pkg.takePlan, marks: [], lines } }, ONE);
  assert.deepEqual(doc.lines.map((l) => [l.kind, l.missed]), [['kept', undefined], ['retake', 'out'], ['retake', undefined], ['kept', undefined]]);
  assert.match(plain(rowOf({ ...pkg, takePlan: { ...pkg.takePlan, marks: [], lines } }, ONE)), /^14 s here were not understood\. left out Listen$/);
});

test('the slip: Listen is the one black button, and Keep where nothing can be heard', () => {
  const { model } = screen(PKG);
  const black = (markup) => [...String(markup).matchAll(/class="btn k" data-first="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(black(slipView(model, { hear: 'on' })), ['hear:unheard']);
  assert.deepEqual(black(slipView(model, { hear: 'none' })), ['keep:unheard']);
  assert.match(plain(slipView(model, { hear: 'on' })), /2 parts were not understood\. They are not in your video yet\. Listen 0:10 Keep them to about 0:\d\d Cut them/);
  assert.match(plain(slipView(screen(built(ONE, 3), ONE).model, { hear: 'on' })), /1 part was not understood\. It is not in your video yet\. Listen 0:09 Keep it to about 0:\d\d Cut it/);
  assert.match(plain(slipView(model, { hearing: { kind: 'unheard', at: 1, n: 2, kept: 0, cuts: true, paused: false } })), /Hearing 1 of 2\. What you do not keep stays out\./);
});

test('heard to the end, what is not kept stays out: the listening ends in an answer', () => {
  assert.equal(endsInCuts(startHearing('unheard', [])), true);
});

test('an answer that changes nothing but the state of the part draws its line again', () => {
  const view = (pkg, more = {}) => { const { doc, clock } = screen(pkg); return { doc, clock, tab: 'all', hear: 'on', ...more }; };
  const open = plainPlan(PKG);
  const out = run(open, TWO, answerCommands({ drop: [screen(open).rows[0].id] }));
  assert.equal(diffDocView(view(open), view(out)), null);
  assert.equal(diffDocView(view(open), view(open, { hear: 'none' })), null, 'the preview is there now');
  assert.deepEqual(diffDocView(view(open), view(open)), []);
});

test('kept, no caption stands on it; what is typed there is its caption', () => {
  const [id] = screen(PKG).rows.map((l) => l.id);
  const words = Object.fromEntries(TWO.map((t) => [t.id, t.words]));
  const kept = run(PKG, TWO, answerCommands({ keep: [id] }));
  const rowsOf = (pkg, heard = false) => captionRows(screen(pkg).doc, captionLinesFor(pkg, words), { heard });
  for (const heard of [false, true]) {
    const row = rowsOf(kept, heard).find((r) => r.id === id);
    assert.deepEqual([row.text, row.said], ['', '']);
    assert.deepEqual(slipsOf([row]), { 1: { kind: 'type', text: 'Type what you said' } });
    const field = onScreenView(row);
    assert.match(String(field), /<textarea id="e-cap-text"[^>]*><\/textarea>/);
    assert.match(plain(field), /Nothing stands on screen here\. Type what you said, then press Save\./);
    assert.doesNotMatch(String(field), /data-cs="(?:hide|earlier|later)"/, 'there is no caption to hide or move');
    const typed = run(kept, TWO, [lineCommand(row, ' Put it in the shade ')]);
    const now = rowsOf(typed, heard).find((r) => r.id === id);
    assert.equal(now.text, 'Put it in the shade');
    assert.equal(slipsOf([now])[1].text, 'On screen: Put it in the shade');
  }
});

test('the tools that read his words are not offered on it', () => {
  const kept = run(PKG, TWO, answerCommands({ keep: screen(PKG).rows.map((l) => l.id) }));
  const { doc, rows } = screen(kept);
  assert.doesNotMatch(String(dockView({ doc, selected: { line: rows[0].k } })), /e-line-actions/);
  assert.match(String(dockView({ doc, selected: { line: 0 } })), /e-line-actions/);
});

const openPage = (t, pkg, takes, over = {}) => open(t, { editorTakes: editorTakes(takes), pkg, video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(takes) }, ...over });
const blacks = (page) => ['#e-head', '#e-first', '#e-doc'].flatMap((x) => page.shown(x).match(/class="btn[^"]* k"/g) ?? []).length;
const statusOf = (page, id) => page.truth().takePlan.lines.find((l) => l.id === id).status;

test('on the page: Keep in the line is one request, the part is in, and the question is about the other one', async (t) => {
  const page = await openPage(t, PKG, TWO);
  const [id] = screen(PKG).rows.map((l) => l.id);
  assert.match(plain(page.shown('#e-first')), /2 parts were not understood\./);
  assert.equal(blacks(page), 1);
  await page.click({ first: 'keep1:1' });
  assert.deepEqual(page.writes.map((w) => [w.body.command.type, w.body.command.lineIds, w.body.command.decision]), [['lines.decision', [id], null]]);
  assert.equal(statusOf(page, id), 'kept');
  assert.equal(page.text('#e-firstsay'), 'This part is in your video now.');
  assert.match(plain(page.shown('#e-first')), /1 part was not understood\./);
  assert.match(plain(page.shown('#e-doc')), /14 s here were not understood\. Listen Cut Type what you said/);
});

test('on the page: "Cut them" answers all of them, and one Undo asks again', async (t) => {
  const page = await openPage(t, PKG, TWO);
  await page.click({ first: 'cut:unheard' });
  assert.equal(page.writes.length, 1);
  assert.match(plain(page.shown('#e-first')), /Not understood: 2 lines out\./);
  assert.equal((page.shown('#e-doc').match(/data-first="open:/g) ?? []).length, 2);
  await page.click({ first: 'open:1' });
  assert.match(plain(page.shown('#e-doc')), /1 line out 0:14 14 s here were not understood\. cut by you Hear Put back/);
  await page.click({ first: 'undo' });
  assert.match(plain(page.shown('#e-first')), /2 parts were not understood\./);
});

test('on the page of a video without a first edit: the line and its answers, no slip', async (t) => {
  const page = await openPage(t, plainPlan(built(ONE, 3)), ONE);
  const [id] = screen(plainPlan(built(ONE, 3)), ONE).rows.map((l) => l.id);
  assert.equal(page.shown('#e-first'), '');
  assert.match(plain(page.shown('#e-doc')), /14 s here were not understood\. not in your video yet Listen Keep Cut/);
  await page.click({ first: 'cut1:1' });
  assert.match(plain(page.shown('#e-doc')), /14 s here were not understood\. left out Listen Keep/);
  await page.click({ first: 'keep1:1' });
  assert.equal(statusOf(page, id), 'kept');
});

test('on the page: the arrow keys reach the line, and Listen plays that part only', async (t) => {
  const page = await openPage(t, PKG, TWO);
  await page.key('ArrowDown'); // from the first sentence, which is chosen when the page opens
  assert.match(page.shown('#e-doc'), /<p class="ln[^"]* focus" data-line="1"/);
  await page.click({ first: 'one:1' });
  const from = TWO[0].words.find((w) => w.unheard).start; // the first take stands at the start of the preview
  assert.equal(page.video.paused, false);
  near(page.video.currentTime, from, 0.05, 'the player is at the part');
});
