// R5 P3 hardening (Opus review, SHOULD FIX 5): point.move only got plainCheck. The prompt says "never move the hook or the call
// to action" but the code did not enforce it by itself: it leaned on the editor's own dry run, which looks at positions (index
// 0, a last point whose role is 'cta'), not at roles. So a point with the role hook or cta that is not in the first or last
// slot, and a move into the last slot of a video with no call to action, passed. Now a move is refused when its point is the
// hook or the call to action, or when it lands in the first or the last slot.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-validate-move.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { item, makeCtx, makeProject, proposal } from './edit-propose-fixture.js';

const move = (alias, toIndex) => proposal(item({ type: 'point.move', sceneId: alias, toIndex }, 'This order explains it better'));
const run = (raw, project = makeProject()) => validateProposal(raw, project, makeCtx());
const reason = (out) => out.rejected[0]?.reason;
/** A copy of the fixture project with the roles of some points changed: { index: role }. */
const withRoles = (roles) => {
  const project = structuredClone(makeProject());
  for (const [index, role] of Object.entries(roles)) project.package.scenes[index].role = role;
  return project;
};

test('the hook and the call to action (first and last point) are never moved, and nothing is moved into their slots', () => {
  for (const alias of ['p1', 'p6']) {
    const out = run(move(alias, 3));
    assert.equal(out.accepted.length, 0, alias);
    assert.match(reason(out), /hook|call to action/, alias);
  }
  assert.match(reason(run(move('p3', 0))), /hook stays first/);
  assert.match(reason(run(move('p3', 5))), /call to action stays last/);
  assert.match(reason(run(move('p2', 0))), /hook stays first/);
});

test('a point with the role hook that is not first is not moved (the editor looks at positions, not roles)', () => {
  const out = run(move('p4', 2), withRoles({ 3: 'hook' }));
  assert.equal(out.accepted.length, 0);
  assert.match(reason(out), /touches the hook/);
});

test('a point with the role call to action that is not last is not moved', () => {
  const out = run(move('p3', 3), withRoles({ 2: 'cta', 5: 'takeaway' }));
  assert.equal(out.accepted.length, 0);
  assert.match(reason(out), /touches the call to action/);
});

test('nothing is moved into the last slot, even when the last point is not marked as a call to action', () => {
  const out = run(move('p3', 5), withRoles({ 5: 'takeaway' }));
  assert.equal(out.accepted.length, 0);
  assert.match(reason(out), /call to action stays last/);
});

test('a middle point still moves to another middle slot', () => {
  const out = run(move('p3', 3));
  assert.equal(out.accepted.length, 1);
  assert.deepEqual(out.accepted[0].command, { type: 'point.move', sceneId: 's2', toIndex: 3 });
  assert.equal(run(move('p4', 1)).accepted.length, 1);
  assert.equal(run(move('p2', 4)).accepted.length, 1);
});

test('the guard does not depend on the editor: a refused move says why, and the answer keeps its other items', () => {
  const out = validateProposal(proposal(item({ type: 'point.move', sceneId: 'p1', toIndex: 2 }), item({ type: 'pace.set', speed: 1.03 })), makeProject(), makeCtx());
  assert.deepEqual(out.accepted.map((a) => a.command.type), ['pace.set']);
  assert.deepEqual(out.rejected.map((r) => [r.index, r.kind, r.target]), [[0, 'point.move', 'p1']]);
});
