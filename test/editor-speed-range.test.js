// Phase 1b: `speed.range` plays a chosen part of his take at 1.15x, 1.2x or 1.25x, or back at Normal. Ranges live in
// takePlan.speedRanges ({ takeId, firstWord, lastWord, from, to, speed }, times on the take's transcript clock).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand, createEditProject, parseEditorCommand, sameProject } from '../src/content/edit-project.js';
import { MAX_SPEED_RANGES, MAX_SPEED_WORDS, validatePackage } from '../src/content/package-schema.js';
import { carryWordEdits } from '../src/content/word-edits-carry.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { diffSummary } from '../public/js/editor-suggest-model.js';
import { Readable } from 'node:stream';
import { freshDb } from './helpers.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';
import { baseContext, baseProject, deepFreeze, takeWords, only, withPackage } from './edit-diff-helpers.js';

const ctx = (extra = {}) => ({ takeWords: takeWords(60), takeLimit: 30, author: 'owner', ...extra });
const speedOf = (firstWord, lastWord, speed, takeId = 'tk_a') => ({ type: 'speed.range', takeId, firstWord, lastWord, speed });
const run = (project, command, context = ctx()) => applyEditorCommand(project, command, context).project;
const rangesOf = (project) => (project.package.takePlan.speedRanges ?? []).map((r) => [r.takeId, r.firstWord, r.lastWord, r.speed]);

test('the command takes exactly 1.15, 1.2 or 1.25, or null for Normal', () => {
  for (const speed of [1.15, 1.2, 1.25, null]) assert.equal(parseEditorCommand(speedOf(1, 2, speed)).speed, speed);
  for (const speed of [1, 1.1, 1.3, 1.5, '1.2', undefined]) assert.throws(() => parseEditorCommand(speedOf(1, 2, speed)), /The editor command is invalid/);
  assert.throws(() => parseEditorCommand({ ...speedOf(1, 2, 1.2), extra: 1 }), /The editor command is invalid/);
});

test('a sentence at 1.2x is stored with its words\' times; Normal over it gives back the same project', () => {
  const before = deepFreeze(createEditProject(baseProject().package));
  const fast = run(before, speedOf(8, 15, 1.2));
  assert.deepEqual(fast.package.takePlan.speedRanges, [{ takeId: 'tk_a', firstWord: 8, lastWord: 15, from: 4, to: 7.9, speed: 1.2 }]);
  assert.ok(validatePackage(fast.package).ok);
  const back = run(fast, speedOf(8, 15, null));
  assert.ok(!('speedRanges' in back.package.takePlan), 'no empty list is left');
  assert.ok(sameProject(before, back));
  assert.equal(before.package.takePlan.speedRanges, undefined, 'the input project is unchanged');
});

test('overlapping ranges: the newest replaces the overlap, the rest of the older one stays', () => {
  const first = deepFreeze(run(baseProject(), speedOf(8, 15, 1.2)));
  const next = run(first, speedOf(12, 20, 1.25));
  assert.deepEqual(rangesOf(next), [['tk_a', 8, 11, 1.2], ['tk_a', 12, 20, 1.25]]);
  assert.equal(next.package.takePlan.speedRanges[0].to, 5.9, 'the older range ends with its own last word');
  const inside = run(first, speedOf(10, 11, 1.15));
  assert.deepEqual(rangesOf(inside), [['tk_a', 8, 9, 1.2], ['tk_a', 10, 11, 1.15], ['tk_a', 12, 15, 1.2]]);
  const holed = run(first, speedOf(10, 11, null));
  assert.deepEqual(rangesOf(holed), [['tk_a', 8, 9, 1.2], ['tk_a', 12, 15, 1.2]]);
  const otherTake = run(first, speedOf(2, 3, 1.2, 'tk_b'));
  assert.deepEqual(rangesOf(otherTake), [['tk_a', 8, 15, 1.2], ['tk_b', 2, 3, 1.2]]);
});

test('refused with a plain message while custom caption timings exist', () => {
  const cued = baseProject();
  cued.package.editSettings = { ...cued.package.editSettings, captions: { ...cued.package.editSettings?.captions, cues: [{ start: 0, end: 1, text: 'hi' }] } };
  assert.throws(() => run(cued, speedOf(8, 15, 1.2)), /Reset custom caption timings before changing the speed of a part/);
});

test('refusals: words outside a kept sentence, estimated words, unknown words, a plan not made line by line', () => {
  assert.throws(() => run(baseProject(), speedOf(50, 52, 1.2)), /Speed up only words inside a kept sentence/);
  const est = takeWords(60).map((w, i) => (i === 9 ? { ...w, est: true } : w));
  assert.throws(() => run(baseProject(), speedOf(8, 10, 1.2), ctx({ takeWords: est })), /measured words/);
  assert.throws(() => run(baseProject(), speedOf(8, 70, 1.2)), /That word is not in this take/);
  assert.throws(() => run(baseProject(), speedOf(9, 8, 1.2)), /The range ends before it starts/);
  const points = baseProject();
  points.package.takePlan = { ...points.package.takePlan, engine: 'points' };
  assert.throws(() => run(points, speedOf(8, 15, 1.2)), /Plan the takes line by line before changing the speed of a part/);
});

test('a stored range whose words changed (a new transcript) asks for a reset, never speeds the wrong words', () => {
  const fast = run(baseProject(), speedOf(8, 15, 1.2));
  const moved = takeWords(60).map((w) => ({ ...w, start: w.start + 0.2, end: w.end + 0.2 }));
  assert.throws(() => run(fast, speedOf(20, 22, 1.2), ctx({ takeWords: moved })), /Your words changed. Reset the edit./);
});

test('the package refuses overlapping or bad ranges of one take', () => {
  const pkg = baseProject().package;
  const r = { takeId: 'tk_a', firstWord: 8, lastWord: 15, from: 4, to: 7.9, speed: 1.2 };
  const withRanges = (speedRanges) => validatePackage({ ...pkg, takePlan: { ...pkg.takePlan, speedRanges } });
  assert.ok(withRanges([r, { ...r, firstWord: 16, lastWord: 20, from: 8, to: 10.4 }]).ok);
  assert.ok(!withRanges([r, { ...r, firstWord: 15, lastWord: 20, from: 7.5, to: 10.4 }]).ok, 'overlap');
  assert.ok(!withRanges([{ ...r, speed: 1.3 }]).ok, 'a speed he cannot choose');
  assert.ok(!withRanges([]).ok, 'no empty list');
});

test('the package holds a limited number of sped words in all (as it holds a limited number of ranges)', () => {
  const pkg = baseProject().package;
  const withRanges = (speedRanges) => validatePackage({ ...pkg, takePlan: { ...pkg.takePlan, speedRanges } });
  const range = (takeId, firstWord, lastWord) => ({ takeId, firstWord, lastWord, from: firstWord, to: lastWord + 1, speed: 1.2 });
  assert.equal(MAX_SPEED_WORDS, MAX_SPEED_RANGES * 120);
  assert.ok(withRanges([range('tk_a', 0, MAX_SPEED_WORDS - 1)]).ok, 'exactly the limit is fine');
  const over = withRanges([range('tk_a', 0, MAX_SPEED_WORDS - 1), range('tk_b', 0, 0)]);
  assert.equal(over.ok, false);
  assert.ok(over.issues.some((i) => i.path === 'takePlan.speedRanges' && /words/.test(i.message)), JSON.stringify(over.issues));
});

test('carry onto a new plan: ranges whose words are the same stay, the rest are dropped and named', () => {
  const fast = run(baseProject(), speedOf(8, 15, 1.2)).package;
  const same = carryWordEdits(fast, fast, { tk_a: takeWords(60) });
  assert.deepEqual(same.package.takePlan.speedRanges, fast.takePlan.speedRanges);
  assert.equal(same.note, null);
  const moved = takeWords(60).map((w) => ({ ...w, start: w.start + 0.2, end: w.end + 0.2 }));
  const changed = carryWordEdits(fast, fast, { tk_a: moved });
  assert.ok(!('speedRanges' in changed.package.takePlan));
  assert.match(changed.note, /Your words changed, so 1 speed change was removed\. Check the edit\./);
});

test('diff: a speed change of a part is one plain row with its words and both speeds', () => {
  const before = baseProject();
  const after = run(before, speedOf(8, 15, 1.2));
  const items = diffProjects(before, after, baseContext()).filter((i) => i.labelKey === 'diff.timing.speed_range');
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, 'timing');
  assert.equal(item.command, 'speed.range');
  assert.deepEqual(item.before, { speed: null });
  assert.deepEqual(item.after, { speed: 1.2 });
  assert.equal(item.text, 'w8 w9 w10 w11 w12 w13 w14 w15');
  const back = diffProjects(after, run(after, speedOf(8, 15, null)), baseContext()).filter((i) => i.labelKey === 'diff.timing.speed_range');
  assert.deepEqual([back[0].before, back[0].after], [{ speed: 1.2 }, { speed: null }]);
});

const lengthOf = (before, after) => only(diffProjects(before, after, baseContext()), 'length')[0] ?? null;
const near = (got, want) => assert.ok(Math.abs(got - want) < 0.002, `${got} is not near ${want}`);

test('diff: the video length line follows a speed change (words 8-15 are 3.9 s of the take; the old render is 48 s)', () => {
  const before = baseProject();
  const fast = run(before, speedOf(8, 15, 1.2));
  const sooner = lengthOf(before, fast);
  assert.ok(sooner, 'a speed change shows a length line');
  assert.deepEqual([sooner.lengthBefore, sooner.lengthAfter], [48, 47.35]);
  near(lengthOf(fast, run(fast, speedOf(8, 15, null))).lengthAfter, 48 + 3.9 * (1 - 1 / 1.2));
  near(lengthOf(fast, run(fast, speedOf(8, 15, 1.25))).lengthAfter, 48 + 3.9 * (1 - 1 / 1.2) - 3.9 * (1 - 1 / 1.25));
  assert.equal(lengthOf(fast, fast), null, 'no change, no line');
});

test('diff: a part at its own speed is not scaled by a new pace', () => {
  const before = baseProject();
  const paced = (project) => withPackage(project, (p) => { p.takePlan.speed = 1.04; });
  near(lengthOf(before, paced(run(before, speedOf(8, 15, 1.2)))).lengthAfter, 48 / 1.04 + 3.9 * (1 / 1.2 - 1 / 1.04));
  const fast = run(before, speedOf(8, 15, 1.2));
  near(lengthOf(fast, paced(fast)).lengthAfter, 48 / 1.04 + (3.9 / 1.2) * (1 - 1 / 1.04));
});

test('diff row text: simple English with the words and normal or the speed on each side', () => {
  const before = baseProject();
  const fast = run(before, speedOf(8, 15, 1.2));
  const [item] = diffProjects(before, fast, baseContext()).filter((i) => i.labelKey === 'diff.timing.speed_range');
  const summary = diffSummary(item);
  assert.equal(summary.title, 'Change the speed of a part');
  assert.ok(summary.lines.includes('Words: "w8 w9 w10 w11 w12 w13 w14 w15"'), summary.lines.join(' | '));
  assert.ok(summary.lines.includes('Speed of this part: normal to 1.20x'), summary.lines.join(' | '));
  const [overlap] = diffProjects(fast, run(fast, speedOf(12, 15, 1.25)), baseContext()).filter((i) => i.labelKey === 'diff.timing.speed_range');
  assert.ok(diffSummary(overlap).lines.includes('Speed of this part: 1.20x to 1.25x'));
});

// --- through the draft and the HTTP route (the take's saved words come from the server) ---

function dbFixture() {
  const db = freshDb('speed-range');
  const item = createContentItem(db, { title: 'Speed fixture', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, baseProject().package, { createdBy: 'test' });
  db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', 'tk_a', 'take_video', 'tk_a.mp4', 'tk_a.mp4', 'h', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify({ takeLook: { seconds: 24 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: takeWords(48) } }));
  return { db, item };
}

async function post(router, item, body) {
  const route = router.match('POST', `/api/content/${item.id}/editor/command`);
  let status; let result;
  const res = { writeHead(code) { status = code; }, end(value) { result = JSON.parse(value); } };
  await route.handler(Readable.from([Buffer.from(JSON.stringify(body))]), res, route.params, new URL('http://127.0.0.1'));
  return { status, result };
}

test('speed.range through /editor/command: stored on the draft with the saved words\' times; Normal clears it', async () => {
  const f = dbFixture();
  const router = createRouter();
  registerEditor(router, { db: f.db, getSettings: () => ({}) });
  const d = getEditorDraft(f.db, f.item.id);
  const fast = await post(router, f.item, { rev: d.rev, command: speedOf(8, 15, 1.2) });
  assert.equal(fast.status, 200);
  assert.deepEqual(fast.result.data.project.package.takePlan.speedRanges, [{ takeId: 'tk_a', firstWord: 8, lastWord: 15, from: 4, to: 7.9, speed: 1.2 }]);
  assert.deepEqual(fast.result.data.history.at(-1).commandKinds, ['speed.range']);
  await assert.rejects(post(router, f.item, { rev: fast.result.data.rev, command: speedOf(8, 15, 1.5) }), /The editor command is invalid/);
  await assert.rejects(post(router, f.item, { rev: fast.result.data.rev, command: speedOf(1, 2, 1.2, 'tk_missing') }), (e) => e.status === 404);
  const normal = await post(router, f.item, { rev: fast.result.data.rev, command: speedOf(8, 15, null) });
  assert.equal(normal.status, 200);
  assert.equal(normal.result.data.project.package.takePlan.speedRanges, undefined);
  f.db.close();
});

// --- the length line counts only what is played: the part's seconds minus the words cut inside it ---

const FAST = { takeId: 'tk_a', firstWord: 8, lastWord: 15, from: 4, to: 7.9, speed: 1.2 };
const CUT_10_12 = { takeId: 'tk_a', ranges: [{ firstWord: 10, lastWord: 12, from: 5, to: 6.4 }] }; // 3 words, 1.4 s
const planWith = (project, takePlan) => withPackage(project, (p) => { Object.assign(p.takePlan, takePlan); });

test('diff: words cut inside a sped part are not counted in its length (words 8-15 minus words 10-12 = 2.5 s played)', () => {
  const cutOnly = planWith(baseProject(), { wordCuts: [CUT_10_12] });
  const cutAndFast = planWith(cutOnly, { speedRanges: [FAST] });
  near(lengthOf(cutOnly, cutAndFast).lengthAfter, 48 - 2.5 * (1 - 1 / 1.2));
  near(lengthOf(cutAndFast, cutOnly).lengthAfter, 48 + 2.5 * (1 - 1 / 1.2));
});

test('diff: cutting words inside a sped part shortens the video by those words at the part\'s speed', () => {
  const fast = planWith(baseProject(), { speedRanges: [FAST] });
  const cutAndFast = planWith(fast, { wordCuts: [CUT_10_12] });
  // the cut line counts 1.4 s at the pace (1x); the part's own speed gives 0.2333 s of it back: 1.4 / 1.2 in all
  near(lengthOf(fast, cutAndFast).lengthAfter, 48 - 1.4 / 1.2);
});

test('diff: a speed range whose words no longer fit the transcript adds nothing to the length (the plan drops it)', () => {
  const before = baseProject();
  const fast = planWith(before, { speedRanges: [{ ...FAST, to: 9.9 }] });
  assert.equal(lengthOf(before, fast), null, 'the range does not fit, so there is no length change');
});
