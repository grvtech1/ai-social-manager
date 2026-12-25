// Slice 5: random sequences of editor commands on the synthetic recording. After every command the package is joined again
// by the app's planner and every anchored caption must stand on its word as the join places it (within one frame), or be
// marked and named for review; none disappears unless its point was removed or its words are gone from the video; none overlap.
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { RANGE_SPEEDS } from '../src/edit/speed-ranges.js';
import { TAKE, WORDS, anchoredProject, assertCuesStandOnWords, context, cuesOf, openDb } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-property'));

/** A small deterministic random source (mulberry32): a failing sequence can be run again from its seed. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const between = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

/** One random command that makes sense for this package (it may still be refused by the editor's own rules). */
function commandFor(rand, pkg) {
  const scenes = pkg.scenes;
  const middle = scenes.slice(1, -1);
  const kind = pick(rand, ['move', 'move', 'remove', 'split', 'split', 'duplicate', 'speed', 'speed', 'cut', 'cut', 'leave']);
  if (kind === 'leave') return { type: 'line.decision', lineId: pick(rand, pkg.takePlan.lines).id, decision: pick(rand, ['drop', null]) };
  if (kind === 'move') return { type: 'point.move', sceneId: pick(rand, middle).id, toIndex: between(rand, 1, scenes.length - 2) };
  if (kind === 'remove') return { type: 'point.remove', sceneId: pick(rand, middle).id };
  if (kind === 'duplicate') return { type: 'point.duplicate', sceneId: pick(rand, middle).id };
  if (kind === 'split') {
    const scene = pick(rand, middle);
    return { type: 'point.split', sceneId: scene.id, wordIndex: between(rand, 1, Math.max(1, scene.narration.split(' ').length - 1)) };
  }
  const first = between(rand, 0, WORDS.length - 8);
  if (kind === 'speed') return { type: 'speed.range', takeId: TAKE, firstWord: first, lastWord: first + between(rand, 2, 6), speed: pick(rand, [...RANGE_SPEEDS, null]) };
  const one = between(rand, 0, WORDS.length - 1);
  return { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: one, lastWord: one }], cut: true };
}

const SEQUENCES = 80;
const STEPS = 8;

test(`property: ${SEQUENCES} random sequences of ${STEPS} commands keep every anchored caption on its word`, async (t) => {
  const stats = { applied: new Map(), refused: 0, checked: 0, review: 0 };
  for (let seed = 1; seed <= SEQUENCES; seed += 1) {
    const rand = random(seed * 7919);
    let { project } = await anchoredProject();
    for (let step = 1; step <= STEPS; step += 1) {
      const command = commandFor(rand, project.package);
      let next;
      try { next = applyEditorCommand(project, command, context()).project; } catch (error) {
        assert.ok(error?.status === 422 || error?.status === 404 || error?.status === 409, `seed ${seed} step ${step}: ${command.type} failed unexpectedly: ${error?.message}`);
        assert.doesNotMatch(String(error.message), /custom caption/, `seed ${seed} step ${step}: an anchored caption must not block ${command.type}`);
        stats.refused += 1;
        continue;
      }
      const label = `seed ${seed} step ${step} ${JSON.stringify(command)}`;
      let checked;
      try { checked = await assertCuesStandOnWords(next.package, label); } catch (error) {
        if (/cannot|left out every line|has no line|no take/i.test(String(error?.message)) && error?.status === 422) { stats.refused += 1; continue; } // the join itself refuses this project: not a caption matter
        throw error;
      }
      stats.checked += checked;
      stats.applied.set(command.type, (stats.applied.get(command.type) ?? 0) + 1);
      // no cue leaves the package unless its point was removed
      const gone = cuesOf(project).filter((c) => !cuesOf(next).some((n) => n.id === c.id));
      const removedScenes = new Set(project.package.scenes.map((s) => s.id).filter((id) => !next.package.scenes.some((s) => s.id === id)));
      for (const cue of gone) assert.ok(removedScenes.has(cue.anchor.sceneId), `${label}: ${cue.text} disappeared with its point still there`);
      stats.review += cuesOf(next).filter((c) => c.anchor.review).length;
      project = next;
    }
  }
  t.diagnostic(`applied ${[...stats.applied].map(([k, v]) => `${k} ${v}`).join(', ')}; refused ${stats.refused}; ${stats.checked} caption checks on their word; ${stats.review} marked for review`);
  assert.ok(stats.checked >= 600, `only ${stats.checked} caption checks ran`);
  for (const type of ['point.move', 'point.split', 'point.duplicate', 'speed.range', 'words.cut', 'point.remove', 'line.decision']) assert.ok(stats.applied.get(type) > 0, `${type} never ran`);
});
