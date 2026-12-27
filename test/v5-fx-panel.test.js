// The effects panel, pure: the library with greyed reasons, controls built from a recipe alone, and a newer app's effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { changedOf, controlsView } from '../public/v5/features/edit/fx.controls.view.js';
import { adjustView, libraryView, panelView, wordPicker } from '../public/v5/features/edit/fx.panel.view.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const clean = (markup) => { assert.doesNotMatch(markup, / style=| on[a-z]+=/); return markup; };

test('the library lists every effect in its pack; one that cannot be here is greyed, with the reason and the nearest place', () => {
  const items = Object.values(RECIPES).map((r) => ({ id: r.id, pack: r.pack, reason: r.id === 'whip' ? 'No change of picture here' : '', place: r.id === 'whip' ? 7 : null }));
  const out = clean(String(libraryView(items)));
  assert.deepEqual([...out.matchAll(/<h3 class="fxp-pack">([^<]+)</g)].map((m) => m[1]), ['Camera', 'Joins', 'Marks', 'Page', 'Behind you']);
  for (const id of Object.keys(RECIPES)) assert.match(out, new RegExp(`data-fx-lib="${id}"`));
  assert.match(out, /data-fx-lib="whip" aria-disabled="true" aria-describedby="fxr-whip"/);
  assert.match(out, /id="fxr-whip">No change of picture here</);
  assert.match(out, /data-fx-place="7">Use that place</);
  assert.match(out, /src="\/v5\/features\/edit\/fx-strips\/zoom\.webp"/);
  assert.doesNotMatch(out, /data-fx-lib="zoom" aria-disabled/);
});

test('my looks stand first', () => {
  const out = String(libraryView([{ id: 'zoom', pack: 'camera' }], [{ id: 'lk1', name: 'Hard zoom', effect: 'zoom' }]));
  assert.ok(out.indexOf('data-fx-look="lk1"') < out.indexOf('data-fx-lib="zoom"'));
  assert.match(out, /data-fx-unlook="lk1" aria-label="Remove look Hard zoom">Remove</);
});

test('controls come from the recipe: simple ones open, the rest under Fine tune, closed', () => {
  const out = clean(String(controlsView(RECIPES.zoom, { size: 'medium' })));
  const [open, fine] = out.split('<details class="fxp-fine">');
  assert.match(open, /data-fx-set="size" data-v="medium" aria-pressed="true">Medium</);
  assert.match(open, /data-fx-set="feel" data-v="snappy" aria-pressed="true"/);
  assert.doesNotMatch(open, /data-fx-range/);
  assert.match(fine, /data-fx-range="blur" min="0" max="1" step="0\.05" value="0\.7" aria-valuetext="70 percent"/);
  assert.match(fine, /data-fx-range="hold"[^>]*aria-valuetext="As long as the words"/);
  assert.match(fine, /data-fx-check="sound">/);
  assert.match(fine, /data-fx-set="focus" data-v="face" aria-pressed="true"/);
  assert.doesNotMatch(out, /data-fx-reset/, 'nothing changed, nothing to reset');
});

test('a changed control has its own Reset, and there is Reset all', () => {
  const values = { size: 'big', blur: 0.2, focus: { x: 0.4, y: 0.3 } };
  assert.deepEqual(changedOf(RECIPES.zoom, values), ['size', 'focus', 'blur']);
  const out = String(controlsView(RECIPES.zoom, values, { fine: true }));
  assert.match(out, /data-fx-reset="size" aria-label="Reset Size"/);
  assert.match(out, /data-fx-reset="blur"/);
  assert.match(out, /data-fx-reset="\*">Reset all</);
  assert.match(out, /<details class="fxp-fine" open>/);
  assert.match(out, /data-fx-nudge="left" data-name="focus">Left</);
});

test('the stamp word is open, with the letters left; colours are ink with a name', () => {
  const out = String(controlsView(RECIPES.stamp, { word: 'GROW' }));
  assert.match(out.split('<details')[0], /data-fx-text="word" maxlength="14" value="GROW"[\s\S]*10 letters left/);
  assert.match(out, /class="fxp-op fxp-ink red" data-fx-set="colour" data-v="red" aria-pressed="true">Red</);
});

test('every recipe draws every control', () => {
  for (const recipe of Object.values(RECIPES)) {
    const out = String(controlsView(recipe, {}));
    for (const name of Object.keys(recipe.controls)) assert.match(out, new RegExp(`data-fx-c="${name}"`), `${recipe.id}.${name}`);
  }
});

test('an effect of a newer app: its reason, move and remove, no controls', () => {
  const out = clean(String(adjustView({ e: { id: 'fx1', effect: 'sparkle' }, recipe: null, values: {}, note: 'This app does not know this effect, so it is not drawn.', siblings: [], canEarlier: true, canLater: false })));
  assert.match(out, /does not know this effect/);
  assert.match(out, /data-fx-do="remove">Remove effect</);
  assert.match(out, /data-fx-move="-1">Move one word earlier</);
  assert.match(out, /data-fx-move="1" aria-disabled="true"/);
  assert.doesNotMatch(out, /data-fx-do="play"|data-fx-set|data-fx-do="name"/);
});

test('the panel is a named region with a live line; the word picker offers only words that can carry an effect', () => {
  const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
  const picker = String(wordPicker(doc, [doc.lines[0]], { from: 3, to: 4 }, 'Choose'));
  assert.doesNotMatch(picker, /data-fx-word="0"/);
  assert.match(picker, /data-fx-word="3" aria-pressed="true"/);
  assert.match(picker, /data-fx-word="5" aria-pressed="false"/);
  const out = String(panelView({ title: 'Add an effect', on: 'se PDF', say: 'Moved.' }));
  assert.match(out, /aria-label="Effects"/);
  assert.match(out, /class="fxp-say">Moved\.</);
});

const zoomPanel = (extra) => String(adjustView({ e: { id: 'fx1', effect: 'zoom' }, recipe: RECIPES.zoom, values: {}, note: '', siblings: [], playing: false, ...extra }));

test('Play it is off with its reason on an effect the video leaves out, and where there is no live picture', () => {
  assert.doesNotMatch(zoomPanel({}), /data-fx-do="play" aria-disabled/);
  const left = zoomPanel({ note: 'No room for it here', left: true });
  assert.match(left, /<p class="fxp-note" id="fxp-why"><b>Not in video\.<\/b> No room for it here<\/p>/);
  assert.match(left, /data-fx-do="play" aria-disabled="true" aria-describedby="fxp-why"/);
  assert.match(zoomPanel({ noLive: true }), /data-fx-do="play" aria-disabled="true" aria-describedby="fxp-live"/);
});

test('one still on a phone and a stamp that can move a little are said under the buttons', () => {
  assert.doesNotMatch(zoomPanel({}), /One still on a phone|The place can move/);
  assert.match(zoomPanel({ oneStill: true }), /<p class="fxp-help">One still on a phone\.<\/p>/);
  assert.match(zoomPanel({ moves: true }), /<p class="fxp-help">The place can move a little in the video\.<\/p>/);
});

test('the panel keeps saying why there is no live picture, and that effects are off in Settings', () => {
  const out = String(panelView({ title: 'Add an effect', live: 'The live picture cannot run here.', off: true }));
  assert.match(out, /<p class="fxp-note" id="fxp-live">The live picture cannot run here\.<\/p>/);
  assert.match(out, /<p class="fxp-note">Effects are switched off in this copy of the app, so the video has none of them\.<\/p>/);
});

test('with the panel open on a narrow screen Play and Pause stay: only the rest of the bar goes', () => {
  const css = fs.readFileSync(new URL('../public/v5/css/effects.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.epv \.vbar[^>{]*\{ display: none/);
  assert.match(css, /\.edit-page:is\(\.fxopen, \.csopen, \.ovopen, \.askopen\) \.epv \.vbar > :not\(#e-vplay\) \{ display: none; \}/);
});
