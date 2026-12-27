// One contract for every recipe, at its smallest and largest settings, and 200 seeded random stacks. A new recipe is
// checked here without a new test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECTS, EFFECT_IDS, readEffect } from '../src/footage-fx/registry.js';
import { planFootage } from '../src/footage-fx/index.js';
import { MOTIONS } from '../src/footage-fx/core/motions.js';
import { PLACES } from '../src/footage-fx/core/places.js';
import { sourceFrame } from '../src/footage-fx/core/frames.js';
import { cameraAt } from '../src/footage-fx/blocks/camera.js';
import { slideAt } from '../src/footage-fx/blocks/join.js';
import { frameState, gone, travel, viewAt } from '../src/footage-fx/runtime/state.js';
import { ON_PAGE, ON_SCREEN, WORDS, clip, anchor, given } from './footage-fx-helpers.js';
import { HIM } from './footage-fx-behind.js';

const SIZE = { width: 1080, height: 1920 };

/** Every value of a control that could break a picture: each option, each end of a range. */
function valuesOf(control) {
  if (control.kind === 'choice') return Object.keys(control.options);
  if (control.kind === 'point') return [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  if (control.kind === 'toggle') return [false, true];
  if (control.kind === 'text') return ['OK', 'FOURTEEN CHARS'];
  return [control.min, control.max];
}
// a page control is read by the app, which hands the engine the page and its boxes: the engine itself never sees it
const drawnBy = (controls) => Object.fromEntries(Object.entries(controls).filter(([, c]) => c.kind !== 'page'));
/** The defaults, all smallest, all largest, and every single value of every control. */
function settingsFor(recipe) {
  const controls = drawnBy(recipe.controls);
  const all = (pick) => Object.fromEntries(Object.entries(controls).map(([name, c]) => [name, pick(valuesOf(c))]));
  return [{}, all((v) => v[0]), all((v) => v.at(-1)), ...Object.entries(controls).flatMap(([name, c]) => valuesOf(c).map((value) => ({ [name]: value })))];
}

const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
const REST = [1, 0, 0, 0];

/** What must hold for any part of any video. */
function checkPart(part, facts, pages = []) {
  assert.ok(Number.isInteger(part.startFrame) && Number.isInteger(part.frames) && part.frames >= 1, 'whole frames');
  assert.ok(part.startFrame >= 1 && part.startFrame + part.frames <= facts.frames, 'inside the video, never on its first frame');
  const view = (t) => [...cameraAt(part.scene.camera, t, part.scene.room), gone(part.scene, t)];
  // nothing moves within a full shutter of the first and last frame: they are the neighbours' pictures
  for (const t of [-0.5, 0, 0.5]) assert.ok(same(view(t), REST), `${part.id} moves on its first frame: ${view(t)}`);
  const last = part.frames - 1;
  const after = part.scene.join ? [1, 0, 0, 1] : REST;
  for (const t of [last - 0.5, last, last + 0.5]) assert.ok(same(view(t), after), `${part.id} is not at rest on its last frame: ${view(t)}`);
  for (let t = 0; t <= last; t += 0.25) {
    const [s, tx, ty, slide] = view(t);
    assert.ok(1 / s <= part.scene.room + 1e-9 && s <= 1 + 1e-9, `${part.id} zooms ${1 / s} where ${part.scene.room} is allowed`);
    assert.ok(tx >= -1e-9 && ty >= -1e-9 && tx + s <= 1 + 1e-9 && ty + s <= 1 + 1e-9, `${part.id} looks outside the picture`);
    assert.ok(slide >= 0 && slide <= 1);
  }
  for (const role of Object.keys(part.inputs)) {
    const input = part.inputs[role];
    if (role === 'page') { assert.ok(input.ref === part.inputs.page.ref && (part.scene.page || part.scene.behind?.kind === 'sheet'), 'a page part names its page'); continue; }
    if (role === 'him') { assert.ok(part.scene.behind || part.scene.print, 'he is cut out only for what goes behind him'); continue; }
    assert.ok(input.count >= 1 && input.first >= 0 && input.first + input.count <= facts.frames, `${role} stays inside the video`);
    for (let k = 0; k < part.frames; k += 1) assert.ok(sourceFrame(part, role, k) >= input.first && sourceFrame(part, role, k) < input.first + input.count);
  }
  if (part.hook === 'under') {
    assert.equal(part.scene.join, null);
    // a page fills the frame for the whole part, so what changes under it is not seen
    if (part.scene.page) { assert.deepEqual([part.scene.page.at, part.scene.page.frames, part.scene.camera.length], [0, part.frames, 0]); return; }
    assert.ok(!facts.cuts.some((c) => c > part.startFrame && c < part.startFrame + part.frames), `${part.id} runs across a change of picture`);
    // a zoom is back before the automatic zoom changes, and keeps to the room left under it (marker lines may stay)
    for (const layer of part.scene.camera) {
      const [from, to] = [part.startFrame + layer.rise.at, part.startFrame + layer.fall.at + layer.fall.frames];
      for (const z of facts.zooms) {
        for (const edge of [z.startFrame, z.startFrame + z.frames]) assert.ok(!(edge > from && edge < to), 'across the automatic zoom');
        if (from >= z.startFrame && to <= z.startFrame + z.frames) assert.ok(layer.room * z.scale <= 1.3 + 1e-9);
      }
    }
  } else {
    assert.equal(part.scene.camera.length, 0);
    assert.equal(part.inputs.b.first, part.inputs.a.first + part.inputs.a.count, 'b starts where a ends');
    const edges = pages.flatMap((p) => [p.startFrame, p.startFrame + p.frames]); // a page close-up is a change of picture too
    assert.ok(facts.cuts.includes(part.inputs.b.first) || edges.includes(part.inputs.b.first), 'a join is at a change of picture');
  }
}

// a stamp and a word on the wall have no word until he types one
const typed = (name, params) => (['stamp', 'wallword'].includes(name) ? { word: 'NEVER', ...params } : params);
const BEHIND = (def) => def.recipe.needs.includes('him');
const behind = (def) => (BEHIND(def) ? { cutOut: true, him: { boxes: HIM } } : {});
const effectOf = (id, name, first, last, params) => ({ id, effect: name, v: 1, anchor: anchor(first, last), params: typed(name, params), by: 'owner', ...given(name) });
// a zoom stands on word 10; a join beside the change of picture
const wordFor = (def) => (def.recipe.hook === 'over' ? 33 : 10);

test('the registry: every recipe under its own id, with a name, a version, settings and places that exist', () => {
  assert.deepEqual(EFFECT_IDS, ['zoom', 'push', 'snap', 'whip', 'tear', 'roll', 'page', 'marker', 'circle', 'stamp', 'tag', 'tilt', 'wallword', 'wallpage', 'freeze']);
  for (const [id, def] of Object.entries(EFFECTS)) {
    const { recipe } = def;
    assert.equal(def.id, id);
    assert.ok(Number.isInteger(def.version) && def.version >= 1);
    assert.ok(def.name && ['under', 'over'].includes(recipe.hook));
    assert.ok(recipe.tracks.every((t) => Object.hasOwn(PLACES, t.place)));
    assert.ok(Object.keys(recipe.controls).length <= 8, `${id} has at most 8 controls`);
    // behind him nothing moves by a motion: there `feel` is paint or paper
    for (const value of Object.values((BEHIND(def) ? null : recipe.controls.feel?.options) ?? {})) assert.ok(typeof value === 'number' || value in MOTIONS);
    assert.ok(recipe.saved.every((name) => Object.hasOwn(recipe.controls, name)));
    assert.deepEqual(readEffect({ effect: id, v: def.version }).params, def.defaults);
  }
});

for (const def of Object.values(EFFECTS)) {
  test(`contract: ${def.name} obeys the rules at every setting, with and without the automatic zoom`, () => {
    for (const params of settingsFor(def.recipe)) {
      for (const scale of [1, 1.12]) {
        const facts = clip({ zooms: scale === 1 ? [] : [{ startFrame: 0, frames: 450, scale }], pages: [], splits: [], ...behind(def) });
        const result = planFootage({ clip: facts, words: WORDS, effects: [effectOf('fx1', def.id, wordFor(def), wordFor(def), params)] });
        assert.equal(result.parts.length, 1, `${def.id} ${JSON.stringify(params)}: ${JSON.stringify(result.notes)}`);
        checkPart(result.parts[0], { ...facts, zooms: [] });
        assert.ok(result.parts[0].scene.room * scale <= 1.3 + 1e-9);
      }
    }
  });

  test(`contract: ${def.name} is blurred whenever it moves fast, and drawn once when still`, () => {
    for (const params of settingsFor(def.recipe)) {
      if (params.feel === 'steps' || def.id === 'stamp') continue; // held poses jump on purpose (the stamp's press: its own test)
      const [part] = planFootage({ clip: clip(behind(def)), words: WORDS, effects: [effectOf('fx1', def.id, wordFor(def), wordFor(def), params)] }).parts;
      const size = { ...SIZE, axis: part.scene.cards ? [0.1, 0.1] : part.scene.join?.axis };
      for (let k = 0; k < part.frames; k += 1) {
        const moved = travel(viewAt(part.scene, k - 0.5), viewAt(part.scene, k + 0.5), size);
        const { n } = frameState(part.scene, k, { ...SIZE, max: part.moments });
        assert.ok(moved < 5 || n >= 2, `${def.id} ${JSON.stringify(params)} frame ${k} moves ${moved.toFixed(1)} px without blur`);
        if (k === 0 || k === part.frames - 1) assert.equal(n, 1);
      }
    }
  });
}

function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('200 random stacks of recipes, settings, changes and overlaps: every part holds the rules, none is lost silently', () => {
  const tally = { parts: 0, merged: 0, joins: 0, pages: 0, marked: 0, strokes: 0 };
  for (let seed = 1; seed <= 200; seed += 1) {
    const rnd = random(seed);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const upTo = (n) => Math.floor(rnd() * n);
    const cuts = Array.from({ length: upTo(5) }, () => 20 + upTo(410)).sort((a, b) => a - b);
    const facts = clip({
      cuts,
      zooms: rnd() < 0.5 ? [{ startFrame: upTo(300), frames: 30 + upTo(150), scale: pick([1.05, 1.12, 1.3]) }] : [],
      pages: rnd() < 0.3 ? [{ startFrame: upTo(400), frames: 30 + upTo(50) }] : [],
      splits: rnd() < 0.2 ? [{ startFrame: upTo(400), frames: 30 + upTo(50) }] : [],
    });
    const effects = Array.from({ length: 1 + upTo(8) }, (_, i) => {
      const def = pick(Object.values(EFFECTS).filter((d) => !BEHIND(d))); // those have their own stacks (footage-fx-behind-plan)
      const near = def.recipe.hook === 'over' && cuts.length ? Math.round(pick(cuts) / 9) : upTo(49);
      const first = Math.min(48, Math.max(0, near));
      const params = Object.fromEntries(Object.entries(drawnBy(def.recipe.controls)).filter(() => rnd() < 0.4).map(([name, c]) => [name, pick(valuesOf(c))]));
      const made = effectOf(`fx${i + 1}`, def.id, first, Math.min(49, first + upTo(6)), params);
      // half the markers lie on the page, on some of its words
      return def.id === 'marker' && rnd() < 0.5 ? { ...made, page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(upTo(8), 9 + upTo(11)) } } : made;
    });
    // and often the page that such a marker needs is there, on the same words
    const onPage = effects.find((e) => e.effect === 'marker' && e.page);
    if (onPage && rnd() < 0.7) effects.push({ ...effectOf('fx99', 'page', 0, 0, {}), anchor: onPage.anchor });
    const result = planFootage({ clip: facts, words: WORDS, effects });
    const where = `seed ${seed}`;
    for (const effect of effects) {
      const drawnIn = result.parts.filter((p) => p.id.split('+').includes(effect.id)).length;
      const told = result.notes.filter((n) => n.id === effect.id && !n.drawn).length;
      assert.equal(drawnIn + told, 1, `${where}: ${effect.id} is in one part or says why not`);
    }
    for (const part of result.parts) {
      try { checkPart(part, facts, result.parts.filter((p) => p.scene.page)); } catch (err) { throw new Error(`${where}: ${err.message}`); }
      const clash = result.parts.find((o) => o !== part && o.hook === part.hook && o.startFrame < part.startFrame + part.frames && part.startFrame < o.startFrame + o.frames);
      assert.equal(clash, undefined, `${where}: two parts of one hook on the same frames`);
    }
    tally.parts += result.parts.length;
    tally.merged += result.parts.filter((p) => p.id.includes('+')).length;
    tally.joins += result.parts.filter((p) => p.hook === 'over').length;
    tally.pages += result.parts.filter((p) => p.scene.page).length;
    tally.marked += result.parts.filter((p) => p.scene.page && p.scene.marks).length;
    tally.strokes += result.parts.filter((p) => !p.scene.page && p.scene.marks).length;
    assert.deepEqual(planFootage({ clip: facts, words: WORDS, effects }), result, `${where}: the same every time`);
  }
  assert.ok(tally.parts > 300 && tally.merged > 20 && tally.joins > 40 && tally.pages > 60 && tally.marked > 12 && tally.strokes > 30, `the stacks reach every case: ${JSON.stringify(tally)}`);
});
