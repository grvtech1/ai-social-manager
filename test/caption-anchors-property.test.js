// Slice 5: random sequences of editor commands on the synthetic recording. After every command the package is joined again
// by the app's planner and every anchored caption must stand on its word as the join places it (within one frame), or be
// marked and named for review; none stands on words that are not its own without a mark; none disappears unless its point
// was removed or its words are gone from the video; none overlap. The caption list is also saved between the other
// commands, as the screens do it (style only; one text changed; the same list with no ids, as the old screen sends it).
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { projectCues } from '../src/edit/caption-anchors.js';
import { RANGE_SPEEDS } from '../src/edit/speed-ranges.js';
import { TAKE, TAKE_B, WORDS, WORDS_B, assertCuesStandOnWords, context, cuesOf, made, makePackage, openDb, planJoin, wordIndex, wordPlaces } from './caption-anchors-helpers.js';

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

/** Four hand-made captions: on points s2, s3 and s4, and one over the end of a line and the start of the next one in s5. */
async function startProject() {
  const m = await made();
  const wide = { start: wordPlaces(m.plan, wordIndex('soil'))[0].start, end: wordPlaces(m.plan, wordIndex('keeps'))[0].end, text: 'soil slowly. Mulch keeps' };
  const cues = [...m.cues, wide];
  return { project: applyEditorCommand({ package: structuredClone(makePackage()) }, { type: 'captions.set', cues }, { captionAnchoring: m.anchoring }).project };
}

const TODAY = WORDS.findIndex((w) => w.text === 'Today');

/** One random command that makes sense for this package (it may still be refused by the editor's own rules): { command, context? }. */
function commandFor(rand, pkg) {
  const scenes = pkg.scenes;
  const middle = scenes.slice(1, -1);
  const kind = pick(rand, ['move', 'move', 'remove', 'split', 'split', 'duplicate', 'speed', 'speed', 'cut', 'cut', 'leave', 'take', 'take', 'exclude', 'trim', 'trim']);
  if (kind === 'leave') return { command: { type: 'line.decision', lineId: pick(rand, pkg.takePlan.lines).id, decision: pick(rand, ['drop', null]) } };
  if (kind === 'move') return { command: { type: 'point.move', sceneId: pick(rand, middle).id, toIndex: between(rand, 1, scenes.length - 2) } };
  if (kind === 'remove') return { command: { type: 'point.remove', sceneId: pick(rand, middle).id } };
  if (kind === 'duplicate') return { command: { type: 'point.duplicate', sceneId: pick(rand, middle).id } };
  if (kind === 'split') {
    const scene = pick(rand, middle);
    return { command: { type: 'point.split', sceneId: scene.id, wordIndex: between(rand, 1, Math.max(1, scene.narration.split(' ').length - 1)) } };
  }
  if (kind === 'take') {
    const line = pkg.takePlan.lines.find((l) => l.text.startsWith('Today OpenAI released'));
    if (!line) return null;
    const second = rand() < 0.6;
    return { command: { type: 'line.take', lineId: line.id, takeId: second ? TAKE_B : TAKE, firstWord: second ? 0 : TODAY, lastWord: second ? 6 : TODAY + 6 }, context: { ...context(), takeWords: second ? WORDS_B : WORDS } };
  }
  if (kind === 'trim') {
    const sceneIndex = between(rand, 1, scenes.length - 2);
    const point = pkg.takePlan.points.find((p) => p.sceneId === scenes[sceneIndex].id);
    if (point?.takeId !== TAKE) return null;
    const inside = WORDS.map((w, i) => [w, i]).filter(([w]) => w.start >= point.start - 0.001 && w.end <= point.end + 0.001);
    if (!inside.length) return null;
    return { command: { type: 'trim.atWord', sceneIndex, wordIndex: pick(rand, inside)[1], side: pick(rand, ['start', 'end']), confirmDropLine: true }, context: { trimTakeId: TAKE, trimWords: WORDS, trimPointStart: point.start, trimPointEnd: point.end } };
  }
  const first = between(rand, 0, WORDS.length - 8);
  if (kind === 'exclude') return { command: { type: 'take.exclude', takeId: TAKE, firstWord: first, lastWord: first + between(rand, 0, 3) } };
  if (kind === 'speed') return { command: { type: 'speed.range', takeId: TAKE, firstWord: first, lastWord: first + between(rand, 2, 6), speed: pick(rand, [...RANGE_SPEEDS, null]) } };
  const one = between(rand, 0, WORDS.length - 1);
  return { command: { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: one, lastWord: one }], cut: true } };
}

/** What a save of the caption list is read against: the clip of this package and the list its screen was given. */
async function savingFor(project) {
  const join = await planJoin(project.package);
  return { captionAnchoring: { clip: join.clip, wordsByTake: { [TAKE]: WORDS, [TAKE_B]: WORDS_B }, shown: projectCues(cuesOf(project), join.clip).cues } };
}

/** A save of the list as a screen sends it: 'style' = no list, 'text' = ids kept and one text changed, 'idless' = no ids (the old screen), one text changed. */
function saveFor(rand, kind, shown) {
  if (kind === 'style') return { type: 'captions.set', fontSize: between(rand, 24, 100) };
  const changed = shown.length ? between(rand, 0, shown.length - 1) : -1;
  const cues = shown.map(({ id, start, end, text }, i) => ({ ...(kind === 'text' ? { id } : {}), start, end, text: i === changed && rand() < 0.5 ? `${text} ok` : text }));
  return { type: 'captions.set', cues, changed: changed >= 0 && cues[changed].text !== shown[changed].text ? shown[changed].id : null };
}

const SEQUENCES = 80;
const STEPS = 10;
const SAVES = ['style', 'text', 'idless'];

test(`property: ${SEQUENCES} random sequences of ${STEPS} commands keep every anchored caption on its word`, async (t) => {
  const stats = { applied: new Map(), refused: 0, checked: 0, review: 0 };
  for (let seed = 1; seed <= SEQUENCES; seed += 1) {
    const rand = random(seed * 7919);
    let { project } = await startProject();
    const exempt = new Set(); // captions he saved again with other words on purpose: their mark was cleared by him
    for (let step = 1; step <= STEPS; step += 1) {
      let attempt = null;
      let acknowledged = null;
      const saving = rand() < 0.25 ? pick(rand, SAVES) : null;
      if (saving) {
        let saveContext;
        try { saveContext = await savingFor(project); } catch { stats.refused += 1; continue; }
        const { changed, ...command } = saveFor(rand, saving, saveContext.captionAnchoring.shown);
        attempt = { command, context: saveContext, name: `captions.set ${saving}` };
        acknowledged = changed;
      } else {
        attempt = commandFor(rand, project.package);
        if (!attempt) { stats.refused += 1; continue; }
        attempt.name = attempt.command.type;
      }
      const { command } = attempt;
      let next;
      try { next = applyEditorCommand(project, command, attempt.context ?? context()).project; } catch (error) {
        assert.ok(error?.status === 422 || error?.status === 404 || error?.status === 409, `seed ${seed} step ${step}: ${attempt.name} failed unexpectedly: ${error?.message}`);
        assert.doesNotMatch(String(error.message), /custom caption/, `seed ${seed} step ${step}: an anchored caption must not block ${attempt.name}`);
        stats.refused += 1;
        continue;
      }
      const label = `seed ${seed} step ${step} ${JSON.stringify(command).slice(0, 160)}`;
      if (acknowledged) exempt.add(acknowledged);
      let checked;
      try { checked = await assertCuesStandOnWords(next.package, label, exempt); } catch (error) {
        if (/cannot|left out every line|has no line|no take/i.test(String(error?.message)) && error?.status === 422) { stats.refused += 1; continue; } // the join itself refuses this project: not a caption matter
        throw error;
      }
      stats.checked += checked;
      stats.applied.set(attempt.name, (stats.applied.get(attempt.name) ?? 0) + 1);
      if (command.type === 'captions.set') {
        // a save keeps every caption, its id and its words; only a changed text clears a mark
        const was = cuesOf(project);
        const now = cuesOf(next);
        assert.deepEqual(now.map((c) => c.id).sort(), was.map((c) => c.id).sort(), `${label}: the same captions`);
        for (const cue of now) {
          const old = was.find((c) => c.id === cue.id);
          const { review: _r, why: _w, ...anchor } = cue.anchor;
          const { review: _r2, why: _w2, ...oldAnchor } = old.anchor;
          assert.deepEqual(anchor, oldAnchor, `${label}: ${old.text} keeps its words`);
          if (cue.id !== acknowledged) assert.deepEqual({ ...cue, start: 0, end: 0 }, { ...old, start: 0, end: 0 }, `${label}: ${old.text} is untouched (its cached times become the shown ones)`);
        }
      } else {
        // no cue leaves the package unless its point was removed
        const gone = cuesOf(project).filter((c) => !cuesOf(next).some((n) => n.id === c.id));
        const removedScenes = new Set(project.package.scenes.map((s) => s.id).filter((id) => !next.package.scenes.some((s) => s.id === id)));
        for (const cue of gone) assert.ok(removedScenes.has(cue.anchor.sceneId), `${label}: ${cue.text} disappeared with its point still there`);
      }
      stats.review += cuesOf(next).filter((c) => c.anchor.review).length;
      project = next;
    }
  }
  t.diagnostic(`applied ${[...stats.applied].map(([k, v]) => `${k} ${v}`).join(', ')}; refused ${stats.refused}; ${stats.checked} caption checks on their word; ${stats.review} marked for review`);
  assert.ok(stats.checked >= 600, `only ${stats.checked} caption checks ran`);
  for (const type of ['point.move', 'point.split', 'point.duplicate', 'speed.range', 'words.cut', 'point.remove', 'line.decision', 'line.take', 'take.exclude', 'trim.atWord', 'captions.set style', 'captions.set text', 'captions.set idless']) assert.ok(stats.applied.get(type) > 0, `${type} never ran`);
});
