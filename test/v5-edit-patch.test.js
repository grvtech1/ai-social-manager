// UI3 step 8 S3: the transcript patch (public/v5/features/edit/doc.patch.js). When only cuts changed, the page changes only the words, pause chips, times and counts that
// changed, instead of drawing the whole transcript again: the focus, the selection and the scroll stay where they are. Anything else (a tab, a selected sentence,
// a question, an error, a different sentence structure, an insert that is now all cut) is not patched: the whole transcript is drawn as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { predict } from '../public/v5/features/edit/optimistic.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { diffDocView, applyOps } from '../public/v5/features/edit/doc.patch.js';
import { PKG, TAKE, TAKE_ID, RULES } from './v5-edit-fixture.js';

const FIX = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const cut = (ranges, flag = true) => ({ type: 'words.cut', takeId: TAKE_ID, ranges, cut: flag });
const one = (i) => ({ firstWord: i, lastWord: i });
const args = (doc, over = {}) => ({ doc, clock: outputClock(doc, { rules: RULES, speed: 1 }), tab: 'all', selected: { line: 0 }, focusLine: 0, offer: null, error: '', locked: false, ...over });
const A = args(FIX);

test('the same document gives no operations', () => {
  assert.deepEqual(diffDocView(A, args(FIX)), []);
});

test('one cut: that word, the counts, and the times of the sentences after it; nothing for words that did not change', () => {
  const next = args(predict(FIX, cut([one(4)])));
  const ops = diffDocView(A, next);
  assert.deepEqual(ops.filter((o) => o.op === 'word'), [{ op: 'word', i: 4, cut: true }]);
  assert.deepEqual(ops.filter((o) => o.op === 'count').map((o) => o.tab).sort(), ['all', 'cuts']);
  assert.ok(ops.filter((o) => o.op === 'time').every((o) => o.k >= 0 && typeof o.text === 'string'));
  assert.equal(ops.filter((o) => o.op === 'word').length, 1);
});

test('cutting kept words moves the times of the sentences after them', () => {
  const ops = diffDocView(A, args(predict(FIX, cut([{ firstWord: 3, lastWord: 5 }]))));
  assert.deepEqual(ops.filter((o) => o.op === 'time').map((o) => o.k), [2, 3]);
});

test('pause chips: one that goes away, one that comes back, and the time on a chip that changes', () => {
  const gone = args(predict(FIX, cut([one(5)])));
  assert.deepEqual(diffDocView(A, gone).filter((o) => o.op.startsWith('pause')), [{ op: 'pauseOff', after: 5 }]);
  assert.deepEqual(diffDocView(gone, A).filter((o) => o.op.startsWith('pause')), [{ op: 'pauseOn', after: 5, text: 'pause 1.2 s' }]);
  const merged = args(predict(FIX, cut([one(6)])));
  const longer = diffDocView(A, merged).filter((o) => o.op.startsWith('pause'));
  assert.ok(longer.length <= 1, 'cutting the word after a gap changes that gap at most');
});

test('a range of cuts and a restore are patched too', () => {
  const ranged = args(predict(FIX, cut([{ firstWord: 3, lastWord: 5 }])));
  assert.deepEqual(diffDocView(A, ranged).filter((o) => o.op === 'word').map((o) => [o.i, o.cut]), [[3, true], [4, true], [5, true]]);
  const back = args(predict(FIX, cut([one(16)], false)));
  assert.deepEqual(diffDocView(A, back).filter((o) => o.op === 'word'), [{ op: 'word', i: 16, cut: false }]);
});

test('moving the focused sentence is a class change on two sentences, not a redraw', () => {
  const ops = diffDocView(A, args(FIX, { focusLine: 2 }));
  assert.deepEqual(ops, [{ op: 'focus', from: 0, to: 2 }]);
});

test('anything but cuts changing is not patched (null: draw the whole transcript)', () => {
  const next = args(predict(FIX, cut([one(4)])));
  assert.equal(diffDocView(null, next), null, 'nothing drawn before');
  for (const [name, over] of [['tab', { tab: 'cuts' }], ['selected', { selected: { line: 2 } }], ['offer', { offer: { lineId: 'l2' } }], ['error', { error: 'x' }], ['locked', { locked: true }]]) {
    assert.equal(diffDocView(A, { ...next, ...over }), null, name);
  }
  const retext = buildDoc({ pkg: PKG, take: { ...TAKE, words: TAKE.words.map((w, i) => (i === 3 ? { ...w, text: 'other' } : w)) }, rules: RULES });
  assert.equal(diffDocView(A, args(retext)), null, 'a word with other text');
  const fewer = buildDoc({ pkg: PKG, take: { ...TAKE, words: TAKE.words.slice(0, 10) }, rules: RULES });
  assert.equal(diffDocView(A, args(fewer)), null, 'other words');
});

test('an insert whose words are all cut now shows the "all cut" note: that is drawn, not patched', () => {
  const plan = (ranges) => ({ ...PKG, takePlan: { ...PKG.takePlan, wordCuts: ranges.length ? [{ takeId: TAKE_ID, ranges }] : [] } });
  const all = buildDoc({ pkg: plan([{ firstWord: 13, lastWord: 15, from: TAKE.words[13].start, to: TAKE.words[15].end }]), take: TAKE, rules: RULES });
  const none = buildDoc({ pkg: plan([]), take: TAKE, rules: RULES });
  assert.equal(all.inserts[1].allCut, true);
  assert.equal(diffDocView(args(none), args(all)), null);
});

test('in the Cuts tab a cut that adds or removes a sentence from the list is drawn, one that does not is patched', () => {
  const inCuts = (doc) => args(doc, { tab: 'cuts' });
  const base = inCuts(FIX);
  assert.equal(diffDocView(base, inCuts(predict(FIX, cut([one(10)])))), null, 'a sentence with a cut joins the list');
  const more = diffDocView(base, inCuts(predict(FIX, cut([one(4)]))));
  assert.ok(Array.isArray(more), 'line 1 was in the list already');
});

test('the transcript markup carries the hooks the patch uses: data-w, data-pz, data-line and .ts, .ct', () => {
  const markup = String(docView(FIX, { tab: 'all', clock: A.clock, selected: A.selected, focusLine: 0 }));
  assert.match(markup, /data-w="4"/);
  assert.match(markup, /<span class="pz" data-pz="5">pause 1\.2 s<\/span>/);
  assert.match(markup, /<p class="ln focus" data-line="0">/);
  assert.match(markup, /<button type="button" class="ts" data-goline="0">/);
  assert.match(markup, /data-tab="cuts"[^>]*>Cuts <span class="ct">3<\/span>/);
});

// ---- applying the operations to a page (a small stand-in for the elements) ----
function node(attrs = {}, text = '') {
  const classes = new Set((attrs.class ?? '').split(' ').filter(Boolean));
  const made = {
    attrs: { ...attrs }, text, removed: false, after: [],
    classList: { toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); }, contains: (c) => classes.has(c), has: (c) => classes.has(c) },
    hasAttribute: (k) => k in made.attrs,
    setAttribute: (k, v) => { made.attrs[k] = String(v); },
    get textContent() { return made.text; },
    set textContent(v) { made.text = String(v); },
    remove: () => { made.removed = true; },
    insertAfter: [],
  };
  made.after = (...kids) => { made.insertAfter = [...made.insertAfter, ...kids]; };
  return made;
}
function page() {
  const els = new Map();
  const slot = {
    ownerDocument: { createElement: () => node(), createTextNode: (t) => ({ data: t }) },
    querySelector: (sel) => els.get(sel) ?? null,
  };
  return { slot, put: (sel, n) => { els.set(sel, n); return n; } };
}

test('applying: a word class and aria-pressed, a chip removed, a chip added after its word, times and counts', () => {
  const p = page();
  const w4 = p.put('[data-w="4"]', node({ class: 'w', 'aria-pressed': 'false' }));
  const chip = p.put('[data-pz="5"]', node({ class: 'pz' }, 'pause 1.2 s'));
  const w9 = p.put('[data-w="9"]', node({ class: 'w cut', 'aria-pressed': 'true' }));
  const w2 = p.put('[data-w="2"]', node({ class: 'w' }));
  const ts = p.put('.ln[data-line="2"] .ts', node({ class: 'ts' }, '0:03'));
  const ct = p.put('[data-tab="cuts"] .ct', node({ class: 'ct' }, '3'));
  const l0 = p.put('.ln[data-line="0"]', node({ class: 'ln focus' }));
  const l2 = p.put('.ln[data-line="2"]', node({ class: 'ln' }));
  assert.equal(applyOps(p.slot, [
    { op: 'word', i: 4, cut: true }, { op: 'word', i: 9, cut: false }, { op: 'pauseOff', after: 5 }, { op: 'pauseOn', after: 2, text: 'pause 0.9 s' },
    { op: 'time', k: 2, text: '0:02' }, { op: 'count', tab: 'cuts', n: 4 }, { op: 'focus', from: 0, to: 2 },
  ]), true);
  assert.equal(w4.classList.has('cut'), true);
  assert.equal(w4.attrs['aria-pressed'], 'true');
  assert.equal(w9.classList.has('cut'), false);
  assert.equal(w9.attrs['aria-pressed'], 'false');
  assert.equal(chip.removed, true);
  assert.equal(w2.insertAfter.length, 2, 'a space and the chip');
  assert.equal(w2.insertAfter[1].text, 'pause 0.9 s');
  assert.equal(w2.insertAfter[1].attrs['data-pz'], '2');
  assert.equal(ts.text, '0:02');
  assert.equal(ct.text, '4');
  assert.equal(l0.classList.has('focus'), false);
  assert.equal(l2.classList.has('focus'), true);
});

test('applying changes nothing and says so when one element is not on the page (the caller then draws the whole transcript)', () => {
  const p = page();
  const w4 = p.put('[data-w="4"]', node({ class: 'w', 'aria-pressed': 'false' }));
  assert.equal(applyOps(p.slot, [{ op: 'word', i: 4, cut: true }, { op: 'word', i: 5, cut: true }]), false);
  assert.equal(w4.classList.has('cut'), false, 'the first word was not touched either');
  assert.equal(applyOps(p.slot, []), true);
});

test('a word that is plain text (an older version: locked) has no aria-pressed to set, and still takes the class', () => {
  const p = page();
  const w = p.put('[data-w="4"]', node({ class: 'w' }));
  assert.equal(applyOps(p.slot, [{ op: 'word', i: 4, cut: true }]), true);
  assert.equal('aria-pressed' in w.attrs, false);
  assert.equal(w.classList.has('cut'), true);
});

test('the dock, the selection bar and the marked words are part of what is drawn: when one changes the transcript is drawn whole, not patched (S4)', () => {
  const next = args(predict(FIX, cut([one(4)])));
  assert.ok(Array.isArray(diffDocView({ ...A, after: { 0: 'x' }, marked: [] }, { ...next, after: { 0: 'x' }, marked: [] })), 'the same dock and marks: patched');
  assert.equal(diffDocView({ ...A, after: { 0: 'x' } }, { ...next, after: { 0: 'y' } }), null, 'a dock that differs');
  assert.equal(diffDocView({ ...A, after: {} }, { ...next, after: { 2: 'bar' } }), null, 'a bar that appears');
  assert.equal(diffDocView({ ...A, marked: [3] }, { ...next, marked: [3, 4] }), null, 'more words marked');
});

test('marked words are drawn with the sel class; a dock under the chosen sentence goes in the same markup (S4)', () => {
  const out = String(docView(FIX, { tab: 'all', clock: A.clock, selected: null, focusLine: 0, marked: [3, 4] }));
  assert.match(out, /class="w sel" data-w="3"/);
  assert.match(out, /class="w sel" data-w="4"/);
  assert.doesNotMatch(out, /class="w sel" data-w="5"/);
});
