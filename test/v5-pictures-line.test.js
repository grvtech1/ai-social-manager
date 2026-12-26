// Another line for the cover: which lines are offered, one press = one request on the version he saw, what is not saved goes out first, nothing while the app
// draws, a lost reply is never sent twice (the app is asked which line it holds), and the markup escapes every word. A fake editor and a fake app only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLine, otherLines, partsOf } from '../public/v5/features/pictures/line.flow.js';
import { linesView } from '../public/v5/features/pictures/line.view.js';
import { useLine } from '../public/v5/features/pictures/pictures.api.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';

const L = MAKE.line;
const LINES = ['A second made up line', 'A *third* made up line'];
const docWith = (hook) => ({ slides: [{ type: 'cover', hook }, { type: 'cta', headline: 'Save it' }] });

test('the other lines: at most three, never the one on the cover now, never one twice, nothing for a post without them', () => {
  const raw = (hookOptions) => ({ spec: { hookOptions } });
  assert.deepEqual(otherLines(raw(['One line', 'Now', 'Two lines', 'One line', 'Three lines', 'Four lines']), docWith('Now ')), ['One line', 'Two lines', 'Three lines']);
  for (const odd of [null, {}, raw(undefined), raw('text'), raw([null, 7, '  '])]) assert.deepEqual(otherLines(odd, docWith('Now')), []);
  assert.deepEqual(partsOf('A *third* line'), [{ text: 'A ', star: false }, { text: 'third', star: true }, { text: ' line', star: false }]);
  assert.deepEqual(partsOf('5 * 3 is 15'), [{ text: '5  3 is 15', star: false }], 'one star alone marks nothing');
});

/** A page on a fake app: `app.hook` = the line it holds; `answers` = what the next sends do (an Error = refused, 'lost' = the reply never comes back). */
function rig({ saved = true, phase = 'idle', drawing = false, readable = true, takes = true } = {}) {
  const app = { hook: 'The first line', sent: [], answers: [], reads: 0 };
  let doc = docWith(app.hook);
  let draws = drawing;
  const editor = { saveNow: async () => saved, hash: () => 'h7', doc: () => doc, state: () => ({ phase }) };
  const flow = createLine({
    editor, drawing: () => draws,
    send: async (body) => {
      app.sent.push(body);
      const verdict = app.answers.shift();
      if (verdict instanceof Error) throw verdict;
      if (takes) app.hook = body.hook;
      if (verdict === 'lost') throw Object.assign(new Error('no reply'), { status: 0, code: 'network' });
      draws = true;
    },
    reload: async () => { app.reads += 1; if (!readable) throw new Error('offline'); doc = docWith(app.hook); },
  });
  return { app, flow };
}

test('one press is one request with the version he saw; a second press while it is on its way sends nothing', async () => {
  const { app, flow } = rig();
  const going = flow.use(LINES[0]);
  assert.equal(flow.state().busy, LINES[0]);
  await flow.use(LINES[1]);
  await going;
  assert.deepEqual(app.sent, [{ hook: LINES[0], expectedHash: 'h7' }]);
  assert.deepEqual(flow.state(), { busy: '', say: L.done, bad: false });
  assert.equal(app.reads, 1, 'the page reads the post again');
  await flow.use(LINES[1]);
  assert.equal(app.sent.length, 1, 'the app draws now and takes no other line');
});

test('what is not saved goes out first; when that fails, or the slides are being drawn for it, no line is sent', async () => {
  const failed = rig({ saved: false });
  await failed.flow.use(LINES[0]);
  assert.deepEqual([failed.app.sent.length, failed.flow.state().say, failed.flow.state().bad], [0, L.notSaved, true]);
  const drawing = rig({ phase: 'drawing' });
  await drawing.flow.use(LINES[0]);
  assert.deepEqual([drawing.app.sent.length, drawing.flow.state().say, drawing.flow.state().bad], [0, L.wait, false]);
  const busy = rig({ drawing: true });
  await busy.flow.use(LINES[0]);
  assert.equal(busy.app.sent.length, 0);
});

test('a refusal says why and shows the newest version; a lost reply is asked about, not sent again', async () => {
  const old = rig();
  old.app.answers.push(Object.assign(new Error('This post changed since you looked at it'), { status: 409, code: 'conflict' }));
  await old.flow.use(LINES[0]);
  assert.match(old.flow.state().say, /^The line is not changed\. This post changed/);
  assert.deepEqual([old.flow.state().bad, old.app.reads, old.app.sent.length], [true, 1, 1]);

  const lost = async (over) => { const r = rig(over); r.app.answers.push('lost'); await r.flow.use(LINES[0]); return [r.flow.state().say, r.flow.state().bad, r.app.sent.length]; };
  assert.deepEqual(await lost({}), [L.done, false, 1], 'it was there after all');
  assert.deepEqual(await lost({ takes: false }), [L.lost, true, 1]);
  assert.deepEqual(await lost({ readable: false }), [L.unknown, true, 1]);
});

test('the markup: the cover with each line on it, one button each, words escaped, grey while the app draws; nothing without lines', () => {
  assert.equal(String(linesView({ lines: [] })), '');
  const html = String(linesView({ lines: [...LINES, '<img src=x> & *you*'], src: '/files/x/slide-1.jpg' }));
  assert.equal((html.match(/<img src="\/files\/x\/slide-1\.jpg"/g) ?? []).length, 3);
  assert.equal((html.match(/>Use this line</g) ?? []).length, 3);
  assert.match(html, /A <span class="pic-ln-star">third<\/span> made up line/);
  assert.match(html, /&lt;img src=x&gt; &amp; <span class="pic-ln-star">you</);
  assert.doesNotMatch(html, / disabled| style=/);
  const off = String(linesView({ lines: LINES, drawing: true }));
  assert.equal((off.match(/ disabled/g) ?? []).length, 2);
  assert.ok(off.includes(L.wait));
  const busy = String(linesView({ lines: LINES, st: { busy: LINES[1], say: '', bad: false } }));
  assert.equal((busy.match(/aria-busy="true"/g) ?? []).length, 1);
  assert.ok(busy.includes(L.using));
});

test('the call: the line and the version he saw, to the route that exists', async () => {
  const calls = [];
  await useLine(async (...a) => { calls.push(a); }, 'ip_a1', { hook: 'A line', expectedHash: 'h1' });
  await useLine(async (...a) => { calls.push(a); }, 'ip_a1', { hook: 'A line', expectedHash: null });
  assert.deepEqual(calls, [['POST', '/api/image-posts/ip_a1/hook', { hook: 'A line', expectedHash: 'h1' }], ['POST', '/api/image-posts/ip_a1/hook', { hook: 'A line' }]]);
});
