// A point of a recording whose last sentence he cuts (src/content/empty-points.js): it leaves the video, its sentences stay in the text, left out, and can
// come back at their place. Every command here is the server's own; made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutEmptyPoints } from '../src/content/empty-points.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { validatePackage } from '../src/content/package-schema.js';
import { planApproved, planHash, sceneMarks } from '../src/content/plan-approval.js';
import { scriptLines } from '../src/edit/lines.js';
import { baseProject } from './edit-diff-helpers.js';
import { recordingOf, shape } from './recording-points-helpers.js';

const { pkg: TALK, takes } = recordingOf(5);
const run = (pkg, ...commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, { takeWords: takes.find((t) => t.id === c.takeId)?.words }).project.package, pkg);
const cut = (pkg, ...lineIds) => run(pkg, { type: 'lines.decision', lineIds, decision: 'drop' });
/** The package as it is saved, checked: valid, and every line of the plan stands where its id says, in the order of the text. */
function saved(pkg) {
  const next = withoutEmptyPoints(pkg);
  const check = validatePackage(next);
  assert.ok(check.ok, JSON.stringify(check.issues));
  assert.deepEqual(next.takePlan.lines.map((l) => [l.id, l.sceneId, l.text]), scriptLines(next).map((l) => [l.id, l.sceneId, l.text]));
  assert.deepEqual(next.takePlan.lines.map((l) => [l.text, l.status]), pkg.takePlan.lines.map((l) => [l.text, l.status]), 'the same text, the same sentences in it');
  assert.deepEqual(next.takePlan.lineChoices.map((c) => [c.takeId, c.start, c.end]), pkg.takePlan.lineChoices.map((c) => [c.takeId, c.start, c.end]));
  assert.ok(next.takePlan.lineChoices.every((c, i) => c.lineId === next.takePlan.lines[i].id), 'each still pinned to where he said it');
  return check.value;
}

test('the made-up recording has five points of two sentences', () => {
  assert.deepEqual(shape(TALK), ['hook hook: in in', 'p1 explanation: in in', 'p2 explanation: in in', 'p3 explanation: in in', 'p4 takeaway: in in']);
});

test('the last sentence of a point goes like any other; the saved video has one point less, and its sentences stand left out behind the ones before', () => {
  const draft = cut(cut(TALK, 'p2:1'), 'p2:2');
  assert.deepEqual(shape(draft)[2], 'p2 explanation: out out', 'in the draft it stays where it is');
  assert.deepEqual(shape(saved(draft)), ['hook hook: in in', 'p1 explanation: in in out out', 'p3 explanation: in in', 'p4 takeaway: in in']);
  assert.deepEqual(run(draft, { type: 'lines.decision', lineIds: ['p2:1', 'p2:2'], decision: null }).scenes, TALK.scenes);
});

test('the first point stays the opening: the next one opens the video under the same title, and the hook is what he says first', () => {
  const next = saved(cut(TALK, 'hook:1', 'hook:2'));
  assert.deepEqual(shape(next), ['p1 hook: out out in in', 'p2 explanation: in in', 'p3 explanation: in in', 'p4 takeaway: in in']);
  assert.deepEqual(next.scenes[0].visual, TALK.scenes[0].visual);
  const first = next.takePlan.lines.find((l) => l.status === 'kept');
  assert.ok(first.text.startsWith(next.hooks[next.recommendedHook].text));
  assert.deepEqual(shape(saved(cut(TALK, 'hook:1', 'hook:2', 'p1:1', 'p1:2', 'p2:1'))), ['p2 hook: out out out out out in', 'p3 explanation: in in', 'p4 takeaway: in in']);
});

test('the last point goes: the one before it closes the video', () => {
  assert.deepEqual(shape(saved(cut(TALK, 'p4:1', 'p4:2'))), ['hook hook: in in', 'p1 explanation: in in', 'p2 explanation: in in', 'p3 takeaway: in in out out']);
});

test('cut down to two sentences, and to one: still a video', () => {
  const two = cut(TALK, 'hook:1', 'p1:1', 'p1:2', 'p2:1', 'p2:2', 'p3:2', 'p4:1', 'p4:2');
  assert.deepEqual(shape(saved(two)), ['hook hook: out in out out out out', 'p3 takeaway: in out out out']);
  assert.deepEqual(shape(saved(cut(two, 'hook:2'))), ['p3 hook: out out out out out out in out out out']);
});

test('only his first sentence goes: the points stay, and the hook is the next sentence', () => {
  const next = saved(cut(TALK, 'hook:1'));
  assert.deepEqual(shape(next)[0], 'hook hook: out in');
  assert.ok(TALK.takePlan.lines[1].text.startsWith(next.hooks[next.recommendedHook].text));
  const his = { ...TALK, hooks: TALK.hooks.map((h) => ({ ...h, text: 'A line he wrote himself' })) };
  assert.deepEqual(saved(cut(his, 'hook:1')).hooks, his.hooks, 'words that never were a sentence of his stay');
});

test('nothing to do: the very same package; a video from a script is never touched', () => {
  assert.equal(withoutEmptyPoints(TALK), TALK);
  const script = baseProject().package;
  assert.equal(withoutEmptyPoints(script), script);
  const gone = { ...script, takePlan: { ...script.takePlan, lines: script.takePlan.lines.map((l) => (l.sceneId === 's2' ? { ...l, status: 'dropped', decision: 'drop' } : l)) } };
  assert.equal(withoutEmptyPoints(gone), gone);
});

// ---- what hangs on a point ----

const CARD = { kind: 'motion', motion: { type: 'big', value: '4' } };
const MOVES = { x: 0.5, y: 0.4, scale: 1, opacity: 1, keyframes: [] };
const claim = (id) => ({ id, text: 'Water less', type: 'advice', sourceIds: [] });
const board = (pkg) => pkg.scenes.map((s) => ({ sceneId: s.id, kind: s.broll ? 'big' : 'face', by: 'owner', why: 'Chosen by you', notes: [] }));
/** Cards on p2 and p3, claims, notes and moves on them, and on the words of p2 an effect, his caption, a cut word and a faster part. */
function withEverything() {
  const scenes = TALK.scenes.map((s) => ({ ...s, ...(['p2', 'p3'].includes(s.id) ? { broll: CARD } : {}), claimIds: { p1: ['c1'], p2: ['c1', 'c2'] }[s.id] ?? [] }));
  const pkg = {
    ...TALK, scenes, claims: [claim('c1'), claim('c2')], coldOpen: { sceneId: 'p2' },
    editNotes: ['p2', 'p3'].map((sceneId) => ({ code: 'reused_visual', sceneId, message: 'The same card twice' })),
    editSettings: { transforms: ['p2', 'p3'].map((sceneId) => ({ sceneId, ...MOVES })) },
  };
  return run({ ...pkg, storyboard: { madeAt: 'now', by: 'rules', approvedAt: null, scenes: board(pkg) } },
    { type: 'effect.set', effect: 'zoom', takeId: 't3', firstWord: 20, lastWord: 24 },
    { type: 'caption.line', lineId: 'p2:2', text: 'My own words' },
    { type: 'words.cut', takeId: 't3', ranges: [{ firstWord: 3, lastWord: 4 }], cut: true },
    { type: 'speed.range', takeId: 't3', firstWord: 6, lastWord: 9, speed: 1.2 });
}

test('in his draft nothing that hangs on the point moves: Put back finds all of it', () => {
  const before = withEverything();
  const gone = cut(before, 'p2:1', 'p2:2');
  const still = ({ takePlan, ...rest }) => rest;
  assert.deepEqual(still(gone), still(before));
  const back = run(gone, { type: 'lines.decision', lineIds: ['p2:1', 'p2:2'], decision: null });
  assert.deepEqual(still(back), still(before));
  assert.deepEqual(back.takePlan.lines.map((l) => l.status), before.takePlan.lines.map((l) => l.status));
  assert.deepEqual([back.takePlan.wordCuts, back.takePlan.speedRanges], [before.takePlan.wordCuts, before.takePlan.speedRanges]);
});

test('in the saved video the card, its moves, notes and own claims go with the point; what stands on his words stays with the words and comes back with them', () => {
  const before = withEverything();
  const next = saved(cut(before, 'p2:1', 'p2:2'));
  assert.deepEqual(next.scenes.filter((s) => s.broll).map((s) => s.id), ['p3']);
  assert.deepEqual(next.claims.map((c) => c.id), ['c1'], 'a claim another point makes stays');
  assert.deepEqual([next.editNotes, next.editSettings.transforms, next.storyboard.scenes, next.takePlan.points].map((list) => list.map((x) => x.sceneId)), [['p3'], ['p3'], ['hook', 'p1', 'p3', 'p4'], ['hook', 'p1', 'p3', 'p4']]);
  assert.equal(next.coldOpen, null);
  assert.deepEqual([next.takePlan.wordCuts, next.takePlan.speedRanges], [before.takePlan.wordCuts, before.takePlan.speedRanges]);
  assert.deepEqual([next.editSettings.effects[0].anchor.sceneId, next.editSettings.captions.lines[0].lineId], ['p1', 'p1:4']);
  const back = run(next, { type: 'line.decision', lineId: 'p1:4', decision: null });
  assert.equal(back.takePlan.lines[5].status, 'kept');
  assert.equal(back.editSettings.effects[0].anchor.review, undefined, 'the effect is on its words again');
  assert.equal(back.editSettings.captions.lines[0].text, 'My own words');
  assert.equal(validatePackage(back).ok, true);
});

test('what the first edit knows about the sentences moves with them', () => {
  const marks = [{ lineId: 'p2:1', ask: 'again', like: 'p3:1' }, { lineId: 'p3:2', ask: 'side' }];
  const known = { ...TALK, takePlan: { ...TALK.takePlan, marks, cuts: [{ lineId: 'p2:2', why: 'again', like: 'p1:1' }], tellings: [[{ lineId: 'p2:1', takeId: 't3', firstWord: 0, lastWord: 17 }, { lineId: 'p3:1', takeId: 't4', firstWord: 0, lastWord: 17 }]] } };
  const { takePlan } = saved(cut(known, 'p2:1', 'p2:2'));
  assert.deepEqual(takePlan.marks, [{ lineId: 'p1:3', ask: 'again', like: 'p3:1' }, { lineId: 'p3:2', ask: 'side' }]);
  assert.deepEqual(takePlan.cuts, [{ lineId: 'p1:4', why: 'again', like: 'p1:1' }]);
  assert.deepEqual(takePlan.tellings[0].map((t) => t.lineId), ['p1:3', 'p3:1']);
});

test('a picture plan he approved asks for a new look only when one of its shots went away', () => {
  const plan = withEverything();
  const approved = { ...plan, storyboard: { ...plan.storyboard, approvedAt: '2026-12-01T00:00:00Z', approvedHash: planHash(plan), approvedScenes: sceneMarks(plan) } };
  assert.equal(planApproved(approved), true);
  assert.equal(planApproved(saved(cut(approved, 'p1:1', 'p1:2'))), true, 'only his face stood there');
  assert.equal(planApproved(saved(cut(approved, 'hook:1', 'hook:2'))), true);
  const without = saved(cut(approved, 'p2:1', 'p2:2'));
  assert.equal(planApproved(without), false, 'its card is gone');
  assert.equal(without.storyboard.approvedAt, approved.storyboard.approvedAt, 'the page can say what changed');
  const { approvedHash: _h, approvedScenes: _s, ...old } = approved.storyboard; // approved before the app remembered what it covered
  assert.equal(planApproved(saved(cut({ ...approved, storyboard: old }, 'p1:1', 'p1:2'))), true);
  assert.equal(planApproved(saved(cut({ ...approved, storyboard: old }, 'p2:1', 'p2:2'))), false);
});

test('one short word that is all of a point goes like any other sentence, with the card and the claims of its point, and his approval is asked for again', () => {
  const { editSettings: { transforms }, ...full } = withEverything();
  const gone = (x) => x.lineId !== 'p2:2' && x.id !== 'p2:2';
  const [word] = full.scenes.find((s) => s.id === 'p2').narration.split(' ');
  const { wordCuts: _w, speedRanges: _s, ...plan } = full.takePlan;
  const pkg = { ...full, editSettings: { transforms }, scenes: full.scenes.map((s) => (s.id === 'p2' ? { ...s, narration: `${word},`, delivery: { ...s.delivery, cue: `${word},` } } : s)),
    takePlan: { ...plan, lines: plan.lines.filter(gone).map((l) => (l.id === 'p2:1' ? { ...l, text: `${word},`, end: l.start + 0.3 } : l)), lineChoices: plan.lineChoices.filter(gone) } };
  const approved = { ...pkg, storyboard: { ...pkg.storyboard, approvedAt: '2026-12-01T00:00:00Z', approvedHash: planHash(pkg), approvedScenes: sceneMarks(pkg) } };
  assert.equal(planApproved(approved), true);
  const next = withoutEmptyPoints(run(approved, { type: 'line.decision', lineId: 'p2:1', decision: 'drop' }));
  assert.equal(validatePackage(next).ok, true);
  assert.deepEqual(shape(next), ['hook hook: in in', 'p1 explanation: in in out', 'p3 explanation: in in', 'p4 takeaway: in in']);
  assert.deepEqual([next.scenes.filter((s) => s.broll).map((s) => s.id), next.claims.map((c) => c.id), planApproved(next)], [['p3'], ['c1'], false]);
});

test('any set of sentences but all of them can go: what is saved is valid, and says the same text', () => {
  const ids = TALK.takePlan.lines.map((l) => l.id);
  let state = 5;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round += 1) {
    const stays = next(ids.length);
    const some = ids.filter((_, i) => i !== stays && next(10) < 3 + (round % 7));
    const pkg = some.length ? saved(cut(withEverything(), ...some)) : TALK;
    assert.ok(pkg.scenes.every((s) => pkg.takePlan.lines.some((l) => l.sceneId === s.id && l.status === 'kept')), some.join());
    assert.equal(withoutEmptyPoints(pkg), pkg, 'once is enough');
  }
});

test('a note about a sentence of a point that is long gone does not keep him from saving', () => {
  const draft = cut(TALK, 'p2:1', 'p2:2');
  const old = { ...draft, takePlan: { ...draft.takePlan, leftOut: [...(draft.takePlan.leftOut ?? []), { lineId: 'old9:1' }] } };
  assert.equal(withoutEmptyPoints(old).takePlan.leftOut.at(-1).lineId, 'old9:1');
});
