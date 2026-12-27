// The slip on the Edit screen for a kept sentence that leans on a cut one: which slips stand at a time, what they say,
// and that the document puts them under their sentence without being drawn whole again. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { looseSlip, looseSlips } from '../public/v5/features/edit/loose.view.js';
import { screenState, withDraft } from '../public/v5/features/edit/edit.data.js';
import { diffDocView } from '../public/v5/features/edit/doc.patch.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';

const found = (n) => ({ lineId: `s1:${n}`, word: 'इसलिए', cutLineId: `s1:${n - 1}` });
const docOf = (kinds) => ({ lines: kinds.map((kind, k) => ({ k, id: `s1:${k + 1}`, kind })) });

test('at most three slips at a time, the first ones in the video', () => {
  const doc = docOf(['dropped', 'kept', 'kept', 'kept', 'kept', 'kept']);
  const slips = looseSlips(doc, [found(6), found(2), found(3), found(4), found(5)]);
  assert.deepEqual(Object.keys(slips), ['1', '2', '3']);
  assert.equal(slips[1].cutLineId, 's1:1');
});

test('a slip he put away makes room for the next one', () => {
  const doc = docOf(['dropped', 'kept', 'kept', 'kept', 'kept']);
  const all = [found(2), found(3), found(4), found(5)];
  assert.deepEqual(Object.keys(looseSlips(doc, all, { gone: new Set(['s1:2']) })), ['2', '3', '4']);
});

test('no slip under a sentence that is not kept here, or that this video does not show', () => {
  assert.deepEqual(looseSlips(docOf(['kept', 'dropped']), [found(2), found(9)]), {});
  assert.deepEqual(looseSlips(docOf(['kept']), undefined), {});
});

test('the slip says the leaning word and offers the two answers, main one first', () => {
  const s = String(looseSlip({ ...found(2), word: 'उसके बाद' }));
  assert.ok(s.includes('Starts with &quot;उसके बाद&quot;, but the line before it is cut.'), s);
  assert.match(s, /class="btn sm lb" data-looseback="s1:1">Put it back<.*class="btn sm" data-loosefine="s1:2">Fine as it is</s);
  assert.equal(s.includes('role="alert"'), false, 'quiet');
  assert.ok(String(looseSlip({ ...found(2), word: '<b>' })).includes('&lt;b&gt;'));
  assert.ok(String(looseSlip({ ...found(2), error: 'It did not save.' })).includes('It did not save.'));
});

const words = ['dukaan', 'band.', 'इसलिए', 'chalo.'].map((text, i) => ({ text, start: i, end: i + 0.5 }));
const pkg = { scenes: [], takePlan: { engine: 'lines', lines: [
  { id: 's1:1', takeId: 't', status: 'dropped', start: 0, end: 1.5 },
  { id: 's1:2', takeId: 't', status: 'kept', start: 2, end: 3.5 },
] } };
const doc = buildDoc({ pkg, take: { id: 't', words }, rules: { long: 1, keep: 0.3 } });
const args = (loose) => ({ doc, clock: outputClock(doc, { rules: doc.rules, speed: 1 }), tab: 'all', loose });

test('the slip stands inside its sentence, where the other notes of a sentence stand', () => {
  const page = String(docView(doc, args({ 1: found(2) })));
  assert.match(page, /data-line="1">(?:(?!<\/p>).)*class="loose"(?:(?!<\/p>).)*<\/p>/s);
  assert.equal(String(docView(doc, args({}))).includes('class="loose"'), false);
});

test('a slip that comes or goes changes only its sentence: the document is not drawn whole again', () => {
  const on = diffDocView(args({}), args({ 1: found(2) }));
  assert.deepEqual(on.map((o) => [o.op, o.k]), [['loose', 1]]);
  assert.ok(on[0].markup.includes('class="loose"'));
  assert.deepEqual(diffDocView(args({ 1: found(2) }), args({})), [{ op: 'loose', k: 1, markup: '' }]);
  assert.deepEqual(diffDocView(args({ 1: found(2) }), args({ 1: found(2) })), []);
});

test('the screen takes the draft’s loose ends, none of a stale draft, and none left over from the step before', () => {
  const raw = (editor) => ({ detail: { item: { id: 'x' } }, editor, takes: null, preflight: null });
  const state = screenState(raw({ looseEnds: [found(2)] }));
  assert.deepEqual(state.draft.looseEnds, [found(2)]);
  assert.deepEqual(screenState(raw({ looseEnds: [found(2)], stale: true })).draft.looseEnds, []);
  assert.deepEqual(withDraft(state, { rev: 3 }).draft.looseEnds, []);
});
