// Effects on the Edit screen, pure: which words an effect goes on, what a press sends, and what the server makes of it.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PKG, TAKE, RULES, withPlan, deepFreeze } from './v5-edit-fixture.js';
import { buildDoc, visibleLines } from '../public/v5/features/edit/doc.model.js';
import {
  addCommand, changeCommand, labelOf, limitReason, lineTarget, moveCommand, removeCommand, resetCommand, shifted, stampWord,
  targetOf, wordsText,
} from '../public/v5/features/edit/fx.model.js';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { clearEffect, moveEffect, setEffect } from '../src/content/edit-effects.js';

const docOf = (pkg) => buildDoc({ pkg, take: TAKE, rules: RULES });
const fx = (id, effect, firstWord, lastWord = firstWord, params = {}) => ({ id, effect, v: 1, anchor: { sceneId: 's1', takeId: TAKE.id, firstWord, lastWord }, params, by: 'owner' });
const withEffects = (effects) => deepFreeze({ ...PKG, editSettings: { ...PKG.editSettings, effects } });
const doc = docOf(PKG);

test('the draft effects are in the document, counted, and listed under their own tab', () => {
  const d = docOf(withEffects([fx('fx1', 'zoom', 4, 5, { size: 'big' }), fx('fx2', 'whip', 14)]));
  assert.deepEqual(d.effects.map((e) => [e.id, e.fromWord, e.toWord]), [['fx1', 4, 5], ['fx2', 14, 14]]);
  assert.equal(d.counts.effects, 2);
  assert.equal(d.counts.all, doc.counts.all + 2);
  assert.deepEqual(visibleLines(d, 'effects').map((l) => l.id), ['l1', 'l3']);
  assert.equal(labelOf(d.effects[0]), 'Zoom in, big');
  assert.equal(labelOf(d.effects[1]), 'Whip');
  assert.equal(labelOf({ effect: 'sparkle', params: {} }), 'Newer effect');
});

test('words numbered past the take (an older take) stay inside it', () => {
  const d = docOf(withEffects([fx('fx1', 'zoom', 400, 500)]));
  assert.deepEqual([d.effects[0].fromWord, d.effects[0].toWord], [17, 17]);
});

test('a range gives the kept words of one point; cut ends are left off', () => {
  assert.deepEqual(targetOf(doc, PKG, { from: 5, to: 2 }), { takeId: TAKE.id, firstWord: 3, lastWord: 5, sceneId: 's1' });
  assert.ok(targetOf(doc, PKG, { from: 0, to: 2 }).error, 'all cut');
  assert.ok(targetOf(doc, PKG, { from: 6, to: 9 }).error, 'the retake words are between');
  const two = withPlan((p) => ({ ...p, lines: p.lines.map((l) => (l.id === 'l3' ? { ...l, sceneId: 's2' } : l)) }));
  assert.ok(targetOf(docOf(two), two, { from: 12, to: 14 }).error, 'two points');
  assert.deepEqual(lineTarget(doc, PKG, doc.lines.findIndex((l) => l.id === 'l3')), { takeId: TAKE.id, firstWord: 13, lastWord: 17, sceneId: 's1' });
  assert.equal(wordsText(doc, 15, 17), 'one likho.');
});

test('one word earlier or later skips cut words and stops at the ends', () => {
  assert.deepEqual(shifted(doc, PKG, { fromWord: 15, toWord: 15 }, 1), { takeId: TAKE.id, firstWord: 17, lastWord: 17, sceneId: 's1' });
  assert.equal(shifted(doc, PKG, { fromWord: 3, toWord: 4 }, -1), null);
  assert.deepEqual(shifted(doc, PKG, { fromWord: 3, toWord: 4 }, 1).firstWord, 4);
});

test('every command is one the server takes', () => {
  const target = targetOf(doc, PKG, { from: 3, to: 5 });
  const commands = [addCommand(doc, 'zoom', target), addCommand(doc, 'stamp', target), changeCommand('fx1', { size: 'big' }), resetCommand('fx1', ['size']),
    moveCommand('fx1', target), removeCommand('fx1')];
  const run = { 'effect.set': setEffect, 'effect.move': moveEffect, 'effect.clear': clearEffect };
  let pkg = { takePlan: PKG.takePlan };
  for (const command of commands) {
    pkg = run[command.type](pkg, parseEditorCommand(command), { takeWords: TAKE.words });
    if (command.reset) assert.deepEqual(pkg.editSettings.effects[0].params, { size: 'medium' });
  }
  assert.deepEqual(pkg.editSettings.effects.map((e) => e.effect), ['stamp']);
  assert.equal(stampWord(doc, target), 'CHATGPT');
  assert.equal(pkg.editSettings.effects[0].params.word, 'CHATGPT');
});

test('a new stamp prints the word his caption shows there, not the one he was heard saying', () => {
  // he says "Fix number one likho." (words 13 to 17, 16 is cut)
  const shownAs = (row) => buildDoc({ pkg: PKG, take: TAKE, rules: RULES, captionLines: { lines: [{ id: 'l3', said: 'Fix number one likho.', ...row }] } });
  const one = shownAs({ text: 'Fix 28 September likho.', mark: '28 September' });
  const over = (first, last) => targetOf(one, PKG, { from: first, to: last });
  assert.equal(stampWord(one, over(13, 17)), 'SEPTEMBER');
  assert.equal(stampWord(one, over(14, 14)), '28');
  assert.equal(addCommand(one, 'stamp', over(15, 15)).params.word, 'SEPTEMBER');
  assert.equal(addCommand(one, 'wallword', over(15, 15)).params.word, 'SEPTEMBER');
  assert.equal(wordsText(one, 13, 15), 'Fix number one', 'the text of the talk stays as heard');
  // the server names the times where the words do not stand one for one: "140 bugs" is said on "number"
  const [a, b] = [TAKE.words[14], TAKE.words[15]];
  const two = shownAs({ text: 'Fix 140 bugs likho.', mark: '140 bugs', at: [[TAKE.words[13].start, TAKE.words[13].end], [a.start, a.start + 0.14], [a.start + 0.14, b.end], [TAKE.words[17].start, TAKE.words[17].end]] });
  assert.equal(stampWord(two, targetOf(two, PKG, { from: 14, to: 14 })), 'BUGS');
  assert.equal(stampWord(two, targetOf(two, PKG, { from: 15, to: 15 })), 'BUGS', 'a word that is still being said there');
  assert.equal(stampWord(shownAs({ text: 'Fix 28 September likho.', mark: '28 September', hide: true }), over(14, 15)), 'NUMBER', 'a hidden caption shows nothing');
});

test('the same effect on the same words, and a thirteenth, are refused with a sentence', () => {
  const pkg = withEffects([fx('fx1', 'zoom', 4, 5)]);
  const target = targetOf(doc, pkg, { from: 5, to: 6 });
  assert.equal(limitReason(doc, pkg, 'zoom', target), 'These words already have Zoom in.');
  assert.equal(limitReason(doc, pkg, 'whip', target), '');
  const full = withEffects(Array.from({ length: 12 }, (_, k) => fx(`fx${k}`, 'whip', 13)));
  assert.match(limitReason(doc, full, 'zoom', target), /at most 12/);
});
