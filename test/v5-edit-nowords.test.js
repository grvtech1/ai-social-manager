// UI3: Edit when some of his files have no words: they are named at the top with the reason, "Hear it again" and "Leave it out".
// While the app hears them the row says so without a button; afterwards the edit made again is opened, or his own edit stays and he
// is told. Pure views and fake calls: nothing is heard or sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandsView } from '../public/v5/features/edit/edit.view.js';
import { createNoWords } from '../public/v5/features/edit/nowords.route.js';
import { noWordsRow } from '../public/v5/features/edit/nowords.view.js';

const text = (markup) => String(markup).replace(/<svg[\s\S]*?<\/svg>|<\/a>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const buttons = (markup) => [...String(markup).matchAll(/data-nowords="(\w+)"/g)].map((m) => m[1]);
const B = { id: 'ast_b', name: 'clip-b.mp4', why: 'Finding its words took too long.' };
const C = { id: 'ast_c', name: 'clip-c.mp4', why: 'It has no sound.' };
const one = { files: 3, without: [B] };
const two = { files: 3, without: [B, C] };

test('one file without words: how many, its name, why, and two ways on', () => {
  const row = noWordsRow({ info: one });
  assert.match(text(row), /^1 of 3 files has no words, so it is not in your edit: clip-b\.mp4\. Finding its words took too long\. Hear it again Leave it out$/);
  assert.deepEqual(buttons(row), ['again', 'out']);
  assert.match(String(bandsView({ files: row })), /<section class="band eband" role="status">/);
});

test('two files: one row, each with its reason; the buttons are for both', () => {
  assert.match(text(noWordsRow({ info: two })), /^2 of 3 files have no words, so they are not in your edit: clip-b\.mp4 \(finding its words took too long\) and clip-c\.mp4 \(it has no sound\)\. Hear them again Leave them out$/);
});

test('every file has words, or there are none: no row at all', () => {
  assert.equal(String(noWordsRow({ info: null })), '');
  assert.equal(String(bandsView({ files: '' })), '');
});

test('while the app hears it there is no button to press twice, and the row says what comes after', () => {
  const now = noWordsRow({ info: one, job: { status: 'running' } });
  assert.match(text(now), /^The app is finding the words in clip-b\.mp4 now\. If you have not changed your edit, it is made again with them, but not while its video is being made\.$/);
  assert.deepEqual(buttons(now), []);
  assert.match(text(noWordsRow({ info: two, job: { status: 'queued' } })), /^The app finds the words in clip-b\.mp4 and clip-c\.mp4 next\./);
});

test('he paused background work: the row does not say that the app does it next', () => {
  const p = page({ takes: takesWith(one, { status: 'queued' }) });
  p.set({ reason: '', raw: { takes: takesWith(one, { status: 'queued' }), detail: { making: { state: 'notMade', paused: true } } } });
  assert.equal(text(p.part.row()), 'Background work is paused. The app finds the words in clip-b.mp4 when you switch it back on in Settings, under Stop and pause.');
  p.stop.abort();
});

test('a name of his is text, never markup', () => {
  const row = String(noWordsRow({ info: { files: 2, without: [{ ...B, name: '<img src=x>.mp4' }] } }));
  assert.doesNotMatch(row, /<img/);
});

/** The page's part with a clock the test moves: each look at the server is one step. */
function page({ takes, answers = [], fail = null }) {
  const log = [];
  let s = { reason: '', raw: { takes } };
  const waits = [];
  const timers = { setTimeout: (go) => { waits.push(go); return 1; } };
  const stop = new AbortController();
  const calls = {
    hear: async (id, again) => { log.push(['hear', id, again]); if (fail) throw fail; return { id: 'job_1' }; },
    exclude: async (takeId, ranges) => { log.push(['exclude', takeId, ranges]); if (fail) throw fail; },
    takes: async () => { log.push(['look']); return answers.shift() ?? null; },
  };
  const part = createNoWords({ calls, id: 'cnt_1', state: () => s, draw: () => log.push(['draw']), signal: stop.signal, timers,
    load: async () => { log.push(['load']); if (part.next) s = part.next; }, reopen: async () => { log.push(['reopen']); if (part.next) s = part.next; } });
  const settle = () => new Promise((r) => setTimeout(r, 2));
  return { part, log, stop, settle, set: (next) => { s = next; }, step: async () => { waits.shift()?.(); await settle(); }, did: (name) => log.filter(([n]) => n === name) };
}
const takesWith = (info, job = null) => ({ takes: [{ id: 'ast_a', seconds: 20, exclude: [] }, { id: 'ast_b', seconds: 65, exclude: [{ from: 3, to: 4 }] }, { id: 'ast_c', seconds: null, exclude: [] }], withoutWords: info, jobs: { transcribe: job } });

test('Hear it again: asked once for that file, followed until it is done, and the edit made again is opened', async () => {
  const p = page({ takes: takesWith(one), answers: [takesWith(one, { status: 'running' }), takesWith(null, { status: 'succeeded', result: { editReady: true } })] });
  p.part.click({ nowords: 'again' });
  p.part.click({ nowords: 'again' }); // a second quick press
  await p.settle();
  assert.deepEqual(p.did('hear'), [['hear', 'cnt_1', ['ast_b']]]);
  assert.deepEqual(buttons(p.part.row()), [], 'while it is heard there is nothing to press');
  p.part.look(); // the page was read again meanwhile: still one watch
  await p.step();
  assert.equal(p.did('reopen').length, 0);
  p.set({ reason: 'Your edit is ready', raw: { takes: takesWith(null, { status: 'succeeded' }) } });
  await p.step();
  assert.equal(p.did('look').length, 2);
  assert.equal(p.did('reopen').length, 1);
  assert.match(text(p.part.row()), /^Your edit is made again with clip-b\.mp4\.$/);
});

test('his own edit stays: the page is read again and says that new tellings are there', async () => {
  const p = page({ takes: takesWith(one), answers: [takesWith(null, { status: 'succeeded', result: { editExists: true } })] });
  p.part.click({ nowords: 'again' });
  await p.settle();
  p.set({ reason: 'New take: 2 lines have a new telling.', raw: { takes: takesWith(null, { status: 'succeeded' }) } });
  await p.step();
  assert.deepEqual([p.did('reopen').length, p.did('load').length], [0, 1]);
  assert.match(text(p.part.row()), /^New take: 2 lines have a new telling\. Your own edit stays as it is\. You can choose them on Your takes\.$/);
  assert.match(String(p.part.row()), /href="#\/takes\/cnt_1"/);
});

test('something changed since the page was read: refused, the page is read again, and the next press is about what is there now', async () => {
  const refused = Object.assign(new Error('Who reads your words has changed since you asked'), { status: 409 });
  const asked = [];
  let s = { reason: '', raw: { takes: { ...takesWith(one), reader: 'google', asks: 'before' } } };
  const calls = { hear: async (...args) => { asked.push(args.slice(2)); if (asked.length === 1) throw refused; }, takes: async () => null };
  const stop = new AbortController();
  const part = createNoWords({ calls, id: 'cnt_1', state: () => s, draw() {}, signal: stop.signal, timers: { setTimeout: () => 1 }, reopen: async () => {},
    load: async () => { s = { reason: '', raw: { takes: { ...takesWith(one), reader: 'here', asks: 'now' } } }; } });
  const settle = () => new Promise((r) => setTimeout(r, 2));
  part.click({ nowords: 'again' });
  await settle();
  assert.match(text(part.row()), /Who reads your words has changed/);
  part.click({ nowords: 'again' });
  await settle();
  assert.deepEqual(asked, [['google', null, 'before'], ['here', null, 'now']]);
  stop.abort();
});

test('it still has no words: the row is back with the new reason and its buttons', async () => {
  const p = page({ takes: takesWith(one), answers: [takesWith(one, { status: 'succeeded', result: { editReady: true, unchanged: true } })] });
  p.part.click({ nowords: 'again' });
  await p.settle();
  p.set({ reason: '', raw: { takes: takesWith({ files: 3, without: [{ ...B, why: 'No words were heard in it.' }] }, { status: 'succeeded' }) } });
  await p.step();
  assert.match(text(p.part.row()), /No words were heard in it\. The sound is heard on this laptop to find your words\. Hear it again Leave it out$/);
  assert.equal(p.did('reopen').length, 0, 'nothing changed in the edit: it is not opened anew under his hands');
});

test('Leave it out: the whole file, his own marks kept; a file that was never measured too; and where to put it back', async () => {
  const p = page({ takes: takesWith(two) });
  p.part.click({ nowords: 'out' });
  await p.settle();
  assert.deepEqual(p.did('exclude'), [['exclude', 'ast_b', [{ from: 3, to: 4 }, { from: 0, to: 65 }]], ['exclude', 'ast_c', [{ from: 0, to: 86400 }]]]);
  assert.equal(p.did('load').length, 1);
  p.set({ reason: '', raw: { takes: takesWith(null) } });
  assert.match(text(p.part.row()), /^Left out: clip-b\.mp4 and clip-c\.mp4\. You can put them back on Your takes\.$/);
  assert.match(String(p.part.row()), /<a class="tlink" href="#\/takes\/cnt_1">Your takes<\/a>/);
});

test('a refusal is said in the row, and he may press again', async () => {
  const p = page({ takes: takesWith(one), fail: Object.assign(new Error('Only on the laptop.'), { status: 403 }) });
  p.part.click({ nowords: 'again' });
  await p.settle();
  assert.match(text(p.part.row()), /It did not start: Only on the laptop\. Hear it again Leave it out$/);
  assert.equal(p.did('look').length, 0);
});

test('a job that was already hearing his files when the page opened is followed too; leaving the page ends it', async () => {
  const p = page({ takes: takesWith(one, { status: 'running' }), answers: [takesWith(one, { status: 'running' })] });
  p.part.look();
  await p.step();
  assert.equal(p.did('look').length, 1);
  p.stop.abort();
  await p.step();
  assert.equal(p.did('look').length, 1);
  assert.equal(p.did('load').length + p.did('reopen').length, 0);
});

test('another press on the page is not this part\'s', () => {
  assert.equal(page({ takes: takesWith(one) }).part.click({ next: 'confirm' }), false);
});
