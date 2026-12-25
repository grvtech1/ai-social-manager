// UI3 step 8 S4: the tools of the chosen sentence sit ON that sentence (a small dock right under it in the transcript), not in a column on the right or above the words.
// The dock holds: Speed of this part, a compact row "Show over these words" (the one in use marked), the AI note of an insert, and the sentence tools (Compare takes, Suggest cuts).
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

test('dockView for a sentence: speed buttons, the five looks as a compact row with the one in use pressed, the slot of the sentence tools; no times, no quote, no pictures', () => {
  const out = String(dockView({ doc, selected: { line: 0 } }));
  assert.match(out, /^<div class="edock"/);
  for (const part of ['data-speed="1.15"', 'data-speed="normal"', 'data-look="text"', 'data-look="3d"', 'data-look="screen"', 'data-look="paper"', 'data-look="none"', 'id="e-line-actions"']) assert.ok(out.includes(part), part);
  assert.match(out, /data-look="none" aria-pressed="true"/, 'a sentence with no insert: No insert is the one in use');
  assert.equal((out.match(/aria-pressed="true"/g) ?? []).length, 2, 'Normal speed and No insert');
  assert.match(out, /In use/);
  assert.doesNotMatch(out, /class="fr|class="quote|Sentence at|\d:\d\d/, 'no thumbnails, no quote of the words, no times');
  noStyle(out);
});

test('dockView for an insert: its look is the one in use; the AI note and its Undo show for an AI insert; 3D says what it waits for', () => {
  const ai = String(dockView({ doc, selected: { insert: 1 } }));
  assert.match(ai, /data-look="text" aria-pressed="true"/);
  assert.match(ai, /You name a tool here, so a card names it\./);
  assert.match(ai, /id="e-line-actions"/);
  const mine = String(dockView({ doc, selected: { insert: 2 } }));
  assert.match(mine, /data-look="3d" aria-pressed="true"/);
  assert.match(mine, /Waits for the 3D engine/);
  assert.doesNotMatch(mine, /AI PICK/i);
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

test('each look is a small picture with its name; a look that waits says why on itself; "In use" is a small tag on the one in use, not a bar', () => {
  const out = String(dockView({ doc, selected: { insert: 1 } }));
  const btn = (look) => out.match(new RegExp(`<button[^>]*data-look="${look}"[^>]*>.*?</button>`))?.[0] ?? '';
  for (const look of ['text', '3d', 'screen', 'paper', 'none']) assert.match(btn(look), /<span class="pic[ "]/, `${look} has its picture`);
  assert.match(btn('3d'), /look-3d/);
  assert.match(btn('screen'), /look-screen/);
  assert.match(btn('3d'), /<span class="why">Waits for the 3D engine<\/span>/, 'the reason shows even when this look is not the one in use');
  assert.match(btn('screen'), /<span class="why">Waits for screen capture<\/span>/);
  assert.doesNotMatch(btn('text'), /class="why"/, 'a look that works has no reason');
  assert.match(btn('text'), /<span class="use">In use<\/span>/);
  assert.equal((out.match(/class="use"/g) ?? []).length, 1, 'one tag only');
  assert.doesNotMatch(out, /class="enote"/, 'no full-width note under the row');
});

test('the dock has a Close button, and the sentence tools row comes after the speed and the looks', () => {
  const out = String(dockView({ doc, selected: { line: 0 } }));
  assert.match(out, /<button[^>]*data-dock="close"[^>]*>Close<\/button>/);
  assert.ok(out.indexOf('data-speed') < out.indexOf('data-look') && out.indexOf('data-look') < out.indexOf('id="e-line-actions"'));
});
