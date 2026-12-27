// UI3 step 8 S4: the tools of the chosen sentence sit ON that sentence (a small dock right under it in the transcript), not in a column on the right or above the words.
// The dock holds: Speed of this part, the row "Show over these words" (his clip or picture: over.tags.view.js), the AI note of an insert, and the sentence tools (Compare takes, Suggest cuts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { dockView, dockLine } from '../public/v5/features/edit/dock.view.js';
import { lineActionsView } from '../public/v5/features/edit/line-actions.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES, speed: 1 });
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle\s*=/);

test('dockView for a sentence: speed buttons, one way to put something over the words, the slot of the sentence tools; no times, no quote, no pictures', () => {
  const out = String(dockView({ doc, selected: { line: 0 } }));
  assert.match(out, /^<div class="edock"/);
  for (const part of ['data-speed="1.15"', 'data-speed="normal"', 'data-ov-open="line 0"', 'Your clip or picture', 'id="e-line-actions"']) assert.ok(out.includes(part), part);
  assert.equal((out.match(/aria-pressed="true"/g) ?? []).length, 1, 'Normal speed');
  assert.doesNotMatch(out, /data-look=/, 'nothing that is never drawn, and no text card while they are off');
  assert.doesNotMatch(out, /class="fr|class="quote|Sentence at|\d:\d\d/, 'no thumbnails, no quote of the words, no times');
  noStyle(out);
});

test('dockView for a card from before: a text card keeps its words and the note of the AI with its Undo; a 3D card says it is not in the video; both can go or give their place to a file', () => {
  const ai = String(dockView({ doc, selected: { insert: 1 } }));
  assert.match(ai, /<b>Text card<\/b>/);
  assert.match(ai, /You name a tool here, so a card names it\./);
  assert.match(ai, /id="e-line-actions"/);
  const mine = String(dockView({ doc, selected: { insert: 2 } }));
  assert.match(mine, /The app never drew this card, so it is not in the video\./);
  assert.doesNotMatch(mine, /AI PICK|Waits for/i);
  for (const [n, out] of [[1, ai], [2, mine]]) {
    assert.match(out, new RegExp(`data-ov-open="card ${n}"`));
    assert.match(out, /data-look="none">Take it off</);
  }
});

test('dockLine: the sentence that carries the dock (the chosen sentence, or the sentence of the chosen insert); none for nothing chosen or a sentence that is left out', () => {
  const kept = doc.lines.filter((l) => l.kind === 'kept');
  assert.equal(dockLine(doc, { line: kept[1].k }), kept[1].k);
  assert.equal(dockLine(doc, { insert: 2 }), doc.words[doc.inserts[1].fromWord].line);
  assert.equal(dockLine(doc, null), null);
  const dropped = doc.lines.find((l) => l.kind !== 'kept');
  if (dropped) assert.equal(dockLine(doc, { line: dropped.k }), null);
});

test('docView puts what it is given right after the chosen sentence only: no right column, no speed row of its own', () => {
  const K = doc.lines.filter((l) => l.kind === 'kept')[1].k;
  const out = String(docView(doc, { tab: 'all', clock, selected: { line: K }, after: { [K]: '<div class="edock" id="probe"></div>' } }));
  const probe = out.indexOf('id="probe"');
  assert.ok(probe > out.indexOf(`data-line="${K}"`) && probe < out.indexOf(`data-line="${K + 1}"`), 'between the chosen sentence and the next');
  assert.equal((out.match(/id="probe"/g) ?? []).length, 1);
  assert.ok(!out.includes('spd-inline'));
  assert.ok(!String(docView(doc, { tab: 'all', clock, selected: { line: 1 } })).includes('edock'));
});

test('the sentence tools have no sentence picker and no heading of their own: the chosen sentence is the one; Close preview shows only when something is open', () => {
  const base = { lines: [{ id: 'l1', text: 'Hi' }, { id: 'l2', text: 'Bye' }], lineId: 'l1' };
  const closed = String(lineActionsView(base));
  assert.doesNotMatch(closed, /<select|<h3|>\s*Sentence tools\s*</);
  assert.match(closed, /data-line-action="compare"/);
  assert.match(closed, /data-line-action="suggest"/);
  assert.doesNotMatch(closed, /Close preview|data-line-action="cancel"/);
  const withOffer = String(lineActionsView({ ...base, suggestions: [{ id: 'p1', text: 'umm', why: 'filler' }] }));
  assert.match(withOffer, /data-line-action="cancel"[^>]*>Close preview/);
  assert.match(String(lineActionsView({ ...base, open: true })), /Close preview/, 'a take that is playing for him');
  noStyle(closed + withOffer);
});

test('a text card is offered for a new sentence only while the app draws them', () => {
  assert.match(String(dockView({ doc, selected: { line: 0 }, over: { cards: true } })), /data-look="text">Text card</);
  assert.doesNotMatch(String(dockView({ doc, selected: { line: 0 }, over: { cards: false } })), /Text card/);
});

test('the dock has a Close button, and the sentence tools row comes after the speed and "Show over these words"', () => {
  const out = String(dockView({ doc, selected: { line: 0 } }));
  assert.match(out, /<button[^>]*data-dock="close"[^>]*>Close<\/button>/);
  assert.ok(out.indexOf('data-speed') < out.indexOf('data-ov-open') && out.indexOf('data-ov-open') < out.indexOf('id="e-line-actions"'));
});
