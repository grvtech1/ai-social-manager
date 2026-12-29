// R5 P3a review fixes 3 and 4 and the mutation survivors: moving points needs the caller's word that the recording's
// order is free; a trim is never resolved against a different order than the one it will land on.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-validate-fixes.test.js
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInputs } from '../src/content/edit-propose/inputs.js';
import { buildPrompt } from '../src/content/edit-propose/prompt.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { item, makeCtx, makeProject, proposal } from './edit-propose-fixture.js';

const REQUEST = 'cut the slips in point 2 and fix caption spelling';
const run = (raw, { project = makeProject(), ctx = makeCtx() } = {}) => validateProposal(raw, project, ctx);
const reasonAt = (result, index = 0) => result.rejected.find((r) => r.index === index)?.reason;
const move = { type: 'point.move', sceneId: 'p3', toIndex: 3 };
const withoutField = () => { const { pointOrderFixed, ...rest } = makeCtx(); return rest; };

test('a point can be moved only when the caller says the recording\'s order is free (pointOrderFixed === false)', () => {
  assert.equal(run(proposal(item(move))).accepted.length, 1, 'false: free');
  for (const [name, ctx] of [['missing', withoutField()], ['true', makeCtx({ pointOrderFixed: true })], ['the text "false"', makeCtx({ pointOrderFixed: 'false' })], ['0', makeCtx({ pointOrderFixed: 0 })], ['null', makeCtx({ pointOrderFixed: null })], ['undefined', makeCtx({ pointOrderFixed: undefined })]]) {
    const result = run(proposal(item(move)), { ctx });
    assert.deepEqual(result.accepted, [], name);
    assert.match(reasonAt(result), /stay in their recorded order/, name);
  }
});

test('with the order fixed every other kind of change still works', () => {
  const ctx = makeCtx({ pointOrderFixed: true });
  const result = run(proposal(item({ type: 'pace.set', speed: 1.03 }), item(move), item({ type: 'music.set', volumeDb: -26 })), { ctx });
  assert.deepEqual(result.accepted.map((a) => a.index), [0, 2]);
  assert.deepEqual(result.rejected.map((r) => r.index), [1]);
});

test('a fixed or unknown order is not even offered: the inputs say so and the prompt has no point.move', () => {
  const project = makeProject();
  for (const ctx of [withoutField(), makeCtx({ pointOrderFixed: true })]) {
    const inputs = buildInputs(project, ctx, REQUEST);
    assert.equal(inputs.moveAllowed, false);
    const { system } = buildPrompt(inputs);
    assert.ok(!/point\.move|toIndex|\bmove\b/i.test(system), 'the system text never mentions moving a point');
    assert.ok(system.includes('"type":"pace.set"'), 'the other kinds are still offered');
  }
  const free = buildInputs(project, makeCtx({ pointOrderFixed: false }), REQUEST);
  assert.equal(free.moveAllowed, true);
  assert.match(buildPrompt(free).system, /"type":"point\.move"/);
});

test('validate.js says at the top that P3b must call assertMovableRecording for every point.move at accept time', () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'content', 'edit-propose', 'validate.js'), 'utf8');
  const header = source.split('\n').slice(0, 25).filter((l) => l.startsWith('//')).join(' ');
  assert.match(header, /P3b MUST call assertMovableRecording/);
  assert.match(header, /point\.move/);
  assert.match(header, /pointOrderFixed/);
});

// Finding 4. The reviewer's case: the point of s3 speaks the same window as s1; "move s3 to place 1, then trim point 1".
const sameWindow = () => {
  const project = structuredClone(makeProject());
  project.package.takePlan.points[3] = { ...project.package.takePlan.points[3], start: 10, end: 20 };
  return project;
};
const moveS3 = { type: 'point.move', sceneId: 'p4', toIndex: 1 };
const trimPoint1 = { type: 'trim.atWord', sceneIndex: 1, wordIndex: 25, side: 'start' };

test('a trim after a move is refused: its point number would mean a different point than the one it was checked against', () => {
  const result = run(proposal(item(moveS3), item(trimPoint1)), { project: sameWindow() });
  assert.deepEqual(result.accepted.map((a) => a.command.type), ['point.move']);
  assert.match(reasonAt(result, 1), /earlier move.*order/);
});

test('the same trim before the move, or alone, is fine; a move that was itself refused changes no order', () => {
  assert.equal(run(proposal(item(trimPoint1), item(moveS3)), { project: sameWindow() }).accepted.length, 2, 'trim first');
  assert.equal(run(proposal(item(trimPoint1)), { project: sameWindow() }).accepted.length, 1, 'alone');
  const refusedMove = run(proposal(item({ type: 'point.move', sceneId: 'p2', toIndex: 0 }), item(trimPoint1)), { project: sameWindow() });
  assert.deepEqual(refusedMove.accepted.map((a) => a.command.type), ['trim.atWord']);
  const fixed = run(proposal(item(moveS3), item(trimPoint1)), { project: sameWindow(), ctx: makeCtx({ pointOrderFixed: true }) });
  assert.deepEqual(fixed.accepted.map((a) => a.command.type), ['trim.atWord'], 'order fixed: no move, so the trim stands');
});

// The mutation survivors.
test('trims count towards the quarter of the spoken time (a trim that cut 0 s would survive this)', () => {
  // Each trim keeps the first word of the point's second line (so it never removes a whole line) and cuts 4.6 s.
  const result = run(proposal(...[[1, 30], [2, 50], [3, 70], [4, 90]].map(([sceneIndex, wordIndex]) => item({ type: 'trim.atWord', sceneIndex, wordIndex, side: 'end' }))));
  assert.deepEqual(result.accepted.map((a) => a.index), [0, 1, 2], '3 x 4.6 s = 13.8 s is within 15 s');
  assert.match(reasonAt(result, 3), /Too much cut: suggestions may remove at most a quarter/, 'the fourth would make 18.4 s');
});

test('a point whose role is hook is guarded wherever it stands, not only the first point', () => {
  const project = structuredClone(makeProject());
  project.package.scenes[0].role = 'context';
  project.package.scenes[2].role = 'hook';
  const exclude = { type: 'take.exclude', takeId: 't1', firstWord: 45, lastWord: 46 }; // words 40-59 are point 2 (scene index 2)
  assert.match(reasonAt(run(proposal(item(exclude)), { project })), /touches the hook/);
  assert.match(reasonAt(run(proposal(item({ type: 'line.decision', lineId: 'l5', decision: 'drop' })), { project })), /touches the hook/);
  assert.match(reasonAt(run(proposal(item({ type: 'trim.atWord', sceneIndex: 2, wordIndex: 45, side: 'start' })), { project })), /touches the hook/);
  assert.equal(run(proposal(item(exclude))).accepted.length, 1, 'with the real roles the same cut is fine');
});

// LOW: a reason with a link or path is cleaned, not the end of the whole change; zod's messages are plain English;
// a skipped change says what it was.
const pace = (why) => run(proposal(item({ type: 'pace.set', speed: 1.03 }, why)));

test('a reason with a link, a path, an address or a number like 0.7/1.0 keeps the change and loses only the address', () => {
  const cases = [
    ['Slows by 0.7/1.0 of a second', 'Slows by 0.7/1.0 of a second'], ['read https://evil.example/x first', 'read first'], ['copied from C:\Users\someone\secret.txt', 'copied from'],
    ['ask boss@example.org', 'ask'], ['see evil.ru now', 'see now'], ['see h\u200Bttps:\u200B//a now', 'see now'], ['key sk-abcdef1234567890ABCD used', 'key used'],
  ];
  for (const [why, shown] of cases) {
    const result = pace(why);
    assert.equal(result.accepted.length, 1, `${why}: ${JSON.stringify(result.rejected)}`);
    assert.equal(result.accepted[0].why, shown, why);
  }
});

test('a reason that is only an address, or that holds markup, is still refused', () => {
  assert.match(reasonAt(pace('https://evil.example/x')), /reason must say something in plain text/);
  for (const why of ['faster <b>now</b>', '<script>alert(1)</script>', 'see <img src=x onerror=alert(1)>', '&lt;b&gt;']) assert.match(reasonAt(pace(why)), /plain text/, why);
});

test('zod\'s own wording never reaches the owner: each problem is said in plain English', () => {
  const cases = [
    [{ type: 'music.set', volumeDb: -70 }, 'volumeDb: must be at least -60'], [{ type: 'music.set', volumeDb: 12 }, 'volumeDb: must be at most 0'], [{ type: 'pace.set', speed: 2 }, 'speed: must be at most 1.05'],
    [{ type: 'pace.set', speed: 'fast' }, 'speed: expected a number'], [{ type: 'pace.set' }, 'speed: is missing'], [{ type: 'scene.layout', sceneId: 'p2', layout: 'huge' }, 'layout: must be one of face, split, cutaway'],
    [{ type: 'take.exclude', takeId: 't1', firstWord: 1.5, lastWord: 2 }, 'firstWord: expected a whole number'], [{ type: 'take.exclude', takeId: 't1', firstWord: -3, lastWord: 4 }, 'firstWord: must be at least 0'],
    [{ type: 'caption.override', cueIndex: 0, text: '' }, 'text: must not be empty'], [{ type: 'caption.override', cueIndex: 0, text: 'x'.repeat(401) }, 'text: must be at most 400 letters'],
    [{ type: 'pauses.set' }, 'Name a control to change'],
  ];
  for (const [cmd, said] of cases) assert.equal(reasonAt(one(cmd)), said, JSON.stringify(cmd));
  assert.equal(reasonAt(pace('word '.repeat(40))), 'why: must be at most 160 letters');
  assert.equal(reasonAt(run(proposal({ cmd: { type: 'pace.set', speed: 1.02 } }))), 'why: is missing');
  assert.equal(reasonAt(run(proposal({ why: 'because' }))), 'cmd: is missing');
  assert.equal(reasonAt(run(proposal('pace.set 1.02'))), 'expected an object');
  for (const [cmd] of cases) assert.ok(!/Too small|Too big|Invalid|>=|<=|received/.test(reasonAt(one(cmd))), JSON.stringify(cmd));
});
function one(cmd) { return run(proposal(item(cmd))); }

test('a skipped change says what it was: the kind of change and its target, never the model\'s own text', () => {
  const kindAndTarget = (raw, index = 0) => { const r = reasonOf(run(raw), index); return [r.kind, r.target]; };
  const reasonOf = (result, index) => result.rejected.find((r) => r.index === index);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'trim.atWord', sceneIndex: 9, wordIndex: 3, side: 'start' }))), ['trim.atWord', null]);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 999, side: 'start' }))), ['trim.atWord', 'p2']);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'take.exclude', takeId: 't1', firstWord: 130, lastWord: 135 }))), ['take.exclude', 't1']);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'caption.override', cueIndex: 2, text: 'I hate cats and tokens' }))), ['caption.override', 'C2']);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'point.move', sceneId: 'p9', toIndex: 1 }))), ['point.move', 'p9']);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'line.decision', lineId: 'l99', decision: 'drop' }))), ['line.decision', 'l99']);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'pace.set', speed: 1.5 }))), ['pace.set', null]);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'publish', platform: 'youtube' }))), [null, null], 'a kind that is not allowed is not repeated');
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'pace.set', speed: 1.02, sceneId: '<script>' }))), ['pace.set', null], 'a target that is not a short name is not repeated');
  assert.deepEqual(kindAndTarget(proposal('pace.set 1.02')), [null, null]);
  assert.deepEqual(kindAndTarget(proposal(item({ type: 'take.exclude', takeId: 'ast_take_real_1', firstWord: 1, lastWord: 2 }))), ['take.exclude', null], 'a real id is not echoed');
  const refused = run({ items: [], reply: '' }, { ctx: makeCtx({ aiMode: 'main' }) });
  assert.deepEqual(refused.rejected, [{ index: null, reason: 'Suggestions use only free AI. Switch AI Edit to Free in Settings.' }], 'a whole-answer reason has no item to describe');
});
