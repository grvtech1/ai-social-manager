// Slice 1: a cue is anchored to its source words and projected back onto the timeline map (src/edit/caption-anchors.js).
import './helpers.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { anchorCue, projectCues } from '../src/edit/caption-anchors.js';
import { TAKE, WORDS, FRAME, closeDb, openDb, planJoin, wordIndex, wordPlaces, makePackage, run, context } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-project'));
after(() => closeDb());

const wordsByTake = { [TAKE]: WORDS };
const near = (a, b, tol = FRAME) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const project = (pkg) => ({ package: structuredClone(pkg) });

/** A cue standing on words [first..last] of the take as the clip now plays them, with his lead / lag. */
function cueOn(plan, first, last, { lead = 0, lag = 0, text = 'x', nth = 0, id = 'c1' } = {}) {
  const a = wordPlaces(plan, first)[nth];
  const b = wordPlaces(plan, last)[nth];
  return { id, start: a.start + lead, end: b.end + lag, text };
}

test('a cue on the words of one point is anchored to that point, those words, and his lead and lag', async () => {
  const plan = await planJoin(makePackage());
  const first = wordIndex('OpenAI');
  const last = wordIndex('model');
  const cue = cueOn(plan, first, last, { lead: -0.12, lag: 0.2, text: 'OpenAI released another model' });
  const anchor = anchorCue(cue, { clip: plan.clip, wordsByTake });
  assert.equal(anchor.sceneId, 's3');
  assert.equal(anchor.takeId, TAKE);
  assert.deepEqual([anchor.firstWord, anchor.lastWord], [first, last]);
  assert.deepEqual([anchor.from, anchor.to], [WORDS[first].start, WORDS[last].end]);
  near(anchor.lead, -0.12, 0.002);
  near(anchor.lag, 0.2, 0.002);
  assert.equal(anchor.heard, 'openai released another model');
  assert.equal(Object.hasOwn(anchor, 'review'), false);
});

test('the projection puts the cue back on the same time when nothing changed', async () => {
  const plan = await planJoin(makePackage());
  const cue = cueOn(plan, wordIndex('OpenAI'), wordIndex('model'), { lead: -0.12, lag: 0.2 });
  const anchored = { ...cue, anchor: anchorCue(cue, { clip: plan.clip, wordsByTake }) };
  const { cues } = projectCues([anchored], plan.clip);
  near(cues[0].start, cue.start, 0.002);
  near(cues[0].end, cue.end, 0.002);
  assert.deepEqual(Object.keys(cues[0]).sort(), ['end', 'id', 'start', 'text']);
});

test('after the points are reordered the cue stands on its word in the new timeline (within one frame)', async () => {
  const pkg = makePackage();
  const plan = await planJoin(pkg);
  const first = wordIndex('OpenAI');
  const cue = cueOn(plan, first, wordIndex('model'), { lead: -0.1, lag: 0.15 });
  const anchored = { ...cue, anchor: anchorCue(cue, { clip: plan.clip, wordsByTake }) };
  const moved = await planJoin(run(project(pkg), { type: 'point.move', sceneId: 's3', toIndex: 4 }).package);
  assert.deepEqual(moved.edit.lines.map((l) => l.sceneId).filter((id, i, all) => all.indexOf(id) === i), ['hook', 's2', 's4', 's5', 's3', 'cta']);
  const { cues } = projectCues([anchored], moved.clip);
  const place = wordPlaces(moved, first)[0];
  near(cues[0].start, place.start - 0.1);
  assert.notEqual(Math.round(cues[0].start), Math.round(cue.start), 'it really moved');
});

test('a duplicated point plays the same words twice: each cue instance follows its own point', async () => {
  const pkg = run(project(makePackage()), { type: 'point.duplicate', sceneId: 's3' }).package;
  const plan = await planJoin(pkg);
  const copyId = pkg.scenes.find((s) => s.id !== 's3' && s.narration === pkg.scenes.find((s2) => s2.id === 's3').narration).id;
  const first = wordIndex('OpenAI');
  const places = wordPlaces(plan, first);
  assert.equal(places.length, 2);
  const cue = (nth) => ({ id: `c${nth}`, start: places[nth].start, end: wordPlaces(plan, wordIndex('model'))[nth].end, text: 'OpenAI' });
  const a0 = anchorCue(cue(0), { clip: plan.clip, wordsByTake });
  const a1 = anchorCue(cue(1), { clip: plan.clip, wordsByTake });
  assert.deepEqual([a0.sceneId, a1.sceneId], ['s3', copyId]);
  const { cues } = projectCues([{ ...cue(0), anchor: a0 }, { ...cue(1), anchor: a1 }], plan.clip);
  near(cues[0].start, places[0].start);
  near(cues[1].start, places[1].start);
});

test('a cue that cannot be tied to one point and one take without doubt is not anchored', async () => {
  const plan = await planJoin(makePackage());
  const across = { id: 'a', start: wordPlaces(plan, wordIndex('quietly'))[0].start, end: wordPlaces(plan, wordIndex('Water'))[0].end, text: 'across' };
  assert.equal(anchorCue(across, { clip: plan.clip, wordsByTake }), null, 'two points');
  const silence = { id: 'b', start: wordPlaces(plan, wordIndex('shells'))[0].end + 0.05, end: wordPlaces(plan, wordIndex('Roots'))[0].start - 0.05, text: 'no words' };
  assert.equal(anchorCue(silence, { clip: plan.clip, wordsByTake }), null, 'no word under it');
  const far = cueOn(plan, wordIndex('OpenAI'), wordIndex('model'), { lead: -3 });
  assert.equal(anchorCue(far, { clip: plan.clip, wordsByTake }), null, 'lead of 3 s is not a retime of these words');
  const estimated = WORDS.map((w) => ({ ...w, est: true }));
  assert.equal(anchorCue(cueOn(plan, 0, 2), { clip: plan.clip, wordsByTake: { [TAKE]: estimated } }), null, 'estimated word times');
  assert.equal(anchorCue(cueOn(plan, 0, 2), { clip: null, wordsByTake }), null, 'no cut geometry');
});

test('words that are cut out of the clip hide a cue that stood only on them, and leave a cue beside them alone', async () => {
  const pkg = makePackage();
  const plan = await planJoin(pkg);
  const first = wordIndex('OpenAI');
  const on = cueOn(plan, first, first, { text: 'OpenAI', id: 'on' });
  const beside = cueOn(plan, wordIndex('another'), wordIndex('model'), { text: 'another model', id: 'beside' });
  const cues = [on, beside].map((c) => ({ ...c, anchor: anchorCue(c, { clip: plan.clip, wordsByTake }) }));
  const cutPkg = run(project(pkg), { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first, lastWord: first }], cut: true }, context()).package;
  const cutPlan = await planJoin(cutPkg);
  const result = projectCues(cues, cutPlan.clip);
  assert.deepEqual(result.cues.map((c) => c.id), ['beside']);
  assert.equal(result.hidden.length, 1);
  assert.equal(result.hidden[0].text, 'OpenAI');
  near(result.cues[0].start, wordPlaces(cutPlan, wordIndex('another'))[0].start);
});

test('cues without an anchor pass through unchanged; no geometry, or a point the clip does not have, is not placed and not drawn', async () => {
  const plan = await planJoin(makePackage());
  const old = { id: 'o', start: 3, end: 4, text: 'old cue' };
  assert.deepEqual(projectCues([old], plan.clip).cues, [old]);
  const cue = cueOn(plan, 0, 2);
  const anchored = { ...cue, anchor: anchorCue(cue, { clip: plan.clip, wordsByTake }) };
  const result = projectCues([anchored], null);
  assert.deepEqual(result.cues, [], 'its saved times belong to another picture: never drawn there');
  assert.deepEqual(result.notPlaced, [{ id: 'c1', text: 'x' }]);
  const elsewhere = { ...anchored, anchor: { ...anchored.anchor, sceneId: 'gone' } };
  assert.deepEqual(projectCues([elsewhere], plan.clip).notPlaced, [{ id: 'c1', text: 'x' }], 'a point the clip does not have: not placed (not "words cut")');
});

test('two cues never overlap after the projection: the earlier one ends where the next begins', async () => {
  const plan = await planJoin(makePackage());
  const a = cueOn(plan, 0, 2, { lag: 0.1 });
  const b = cueOn(plan, 3, 4, { id: 'c2' });
  const anchored = [a, b].map((c) => ({ ...c, anchor: anchorCue(c, { clip: plan.clip, wordsByTake }) }));
  const stretched = [{ ...anchored[0], anchor: { ...anchored[0].anchor, lag: 1.2 } }, anchored[1]];
  const { cues } = projectCues(stretched, plan.clip);
  assert.ok(cues[0].end <= cues[1].start + 1e-9);
  assert.equal(cues[0].end, cues[1].start);
});
