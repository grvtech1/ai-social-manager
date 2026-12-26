// Effects in his words on the Edit screen: tags, the ink line, the tab, the selection bar, the dock row, the timeline
// marks, and a word for every recipe, control and option.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PKG, TAKE, RULES, deepFreeze } from './v5-edit-fixture.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { diffDocView } from '../public/v5/features/edit/doc.patch.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';
import { selectionBarView } from '../public/v5/features/edit/selection.view.js';
import { selectionOf } from '../public/v5/features/edit/selection.model.js';
import { timelineView } from '../public/v5/features/edit/timeline.view.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { plainProblems } from './v5-strings-scan.js';

const fx = (id, effect, firstWord, lastWord, params = {}) => ({ id, effect, v: 1, anchor: { sceneId: 's1', takeId: TAKE.id, firstWord, lastWord }, params, by: 'owner' });
const pkg = deepFreeze({ ...PKG, editSettings: { ...PKG.editSettings, effects: [fx('fx1', 'zoom', 4, 5, { size: 'medium' }), fx('fx2', 'whip', 4, 5), fx('fx3', 'sparkle', 14, 14)] } });
const doc = buildDoc({ pkg, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES });
const NOTES = [{ id: 'fx3', effect: 'sparkle', drawn: false, message: 'This app does not know this effect, so it is not drawn.' }];

test('words of an effect carry the ink line; after them one tag for each effect, name and size', () => {
  const out = String(docView(doc, { clock, fxNotes: NOTES }));
  for (const i of [4, 5, 14]) assert.match(out, new RegExp(`class="w[^"]* fxw"[^>]*data-w="${i}"`));
  assert.doesNotMatch(out, /class="w[^"]* fxw"[^>]*data-w="6"/);
  assert.match(out, /data-w="5"[^>]*>PDF<\/button>[\s\S]{0,200}?data-fx="fx1"[^>]*>Zoom in, medium<\/button>\s*<button[^>]*data-fx="fx2"[^>]*>Whip</);
  assert.match(out, /class="fxtag look" data-fx="fx3"[^>]*does not know this effect[^>]*>Newer effect <b>Not in video<\/b>/);
  assert.match(out, /aria-label="Change Zoom in, medium on &quot;se PDF&quot;. Arrow keys move it one word. Delete removes it."/);
  assert.match(out, /data-tab="effects"[^>]*>Effects <span class="ct">3</);
  assert.doesNotMatch(out, / style=/);
  assert.match(String(docView(doc, { clock, tab: 'effects' })), /data-fx="fx1"/);
  assert.doesNotMatch(String(docView(doc, { clock, locked: true })), /data-fx=/, 'an older draft: tags are plain text');
});

test('the patch draws all again when effects or their notes change', () => {
  const a = { doc, clock, tab: 'all', fxNotes: [] };
  assert.deepEqual(diffDocView(a, a), []);
  assert.equal(diffDocView(a, { ...a, fxNotes: NOTES }), null);
  const other = buildDoc({ pkg: { ...pkg, editSettings: { ...pkg.editSettings, effects: [] } }, take: TAKE, rules: RULES });
  assert.equal(diffDocView(a, { ...a, doc: other }), null);
});

test('the dock has one Effects row with this sentence\'s tags and Add effect; the selection bar has Add effect only for kept words', () => {
  const k = doc.words[4].line;
  const dock = String(dockView({ doc, selected: { line: k } }));
  assert.match(dock, /data-fx="fx1"/);
  assert.doesNotMatch(dock, /data-fx="fx3"/);
  assert.match(dock, new RegExp(`data-fxline="${k}"[^>]*>Add effect<`));
  assert.match(String(selectionBarView(selectionOf(doc, { from: 3, to: 5 }))), /data-sel="fx">Add effect</);
  assert.doesNotMatch(String(selectionBarView(selectionOf(doc, { from: 0, to: 2 }))), /data-sel="fx"/);
});

test('the timeline has a mark for each effect, a button for keyboard and screen reader', () => {
  const out = String(timelineView({ doc, seconds: 12, takeId: TAKE.id }));
  assert.equal(out.match(/class="fxm"/g).length, 3);
  assert.match(out, /data-fx="fx1"[^>]*role="button" tabindex="0" aria-label="Zoom in, medium"/);
});

test('every recipe has its name, its sentence and its pack; every control and option has words', () => {
  for (const [id, recipe] of Object.entries(RECIPES)) {
    assert.equal(FX.effects[id]?.name, recipe.name, id);
    assert.ok(FX.effects[id].does, `${id} says what it does`);
    assert.ok(FX.packs[recipe.pack], `pack ${recipe.pack}`);
    for (const [name, control] of Object.entries(recipe.controls)) {
      assert.ok(FX.controls[name]?.label, `${id}.${name} has a label`);
      for (const option of Object.keys(control.options ?? {})) assert.ok(FX.controls[name].options?.[option], `${id}.${name}.${option}`);
    }
  }
});

test('the words are plain: no dash characters, no tool names', () => {
  const walk = (node) => (typeof node === 'string' ? [node] : Object.values(node).flatMap(walk));
  for (const text of walk(FX)) {
    assert.doesNotMatch(text, /[–—]|\s-\s/, text);
    assert.deepEqual(plainProblems(text, /\s/.test(text)), [], text);
  }
});
