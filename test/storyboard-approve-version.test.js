// Approve and layout take the version the screen showed (`versionId`): an older one is refused with 409 and the same words
// the Make screen uses; the old screen, which sends none, keeps working. An approval records the plan it covered.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { changedSince, planApproved, planHash } from '../src/content/plan-approval.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { OUTDATED } from '../src/looks/mix-service.js';
import { callRoute, planVideo, renderJobs, versionCount } from './plan-hold-helpers.js';

function routed(opts) {
  const v = planVideo(opts);
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: { has: () => false }, getSettings: () => v.settings });
  const call = (method, path, body) => callRoute(router, method, `/api/content/${v.id}/storyboard${path}`, body);
  return { ...v, call };
}

test('approve with an older version: 409 with the Make screen\'s words; nothing is saved or started', async () => {
  const v = routed({ name: 'approve-old' });
  const seen = v.version().id;
  const edited = await v.call('PUT', '/s1/layout', { layout: 'face' }); // a change on top of what the screen saw
  assert.equal(edited.status, 200);
  const before = [versionCount(v.db, v.id), renderJobs(v.db, v.id).length];
  const r = await v.call('POST', '/approve', { versionId: seen });
  assert.equal(r.status, 409);
  assert.equal(r.error.message, OUTDATED);
  assert.match(r.error.hint, /Reload/);
  assert.deepEqual([versionCount(v.db, v.id), renderJobs(v.db, v.id).length], before);
  assert.equal(v.pkg().storyboard.approvedAt, null);
});

test('approve with the shown version, or none (the older screen): it is approved for exactly the plan it showed', async () => {
  for (const send of [(v) => ({ versionId: v.version().id }), () => undefined]) {
    const v = routed({ name: 'approve-ok', fullAi: true });
    const shown = v.pkg();
    const r = await v.call('POST', '/approve', send(v));
    assert.equal(r.status, 200, JSON.stringify(r.error?.message));
    const saved = v.pkg();
    assert.ok(saved.storyboard.approvedAt);
    assert.equal(saved.storyboard.approvedHash, planHash(shown), 'the hash of the plan he saw');
    assert.equal(planApproved(saved), true, 'the saved version still matches its own approval');
  }
});

test('approve: a version id that is not one of ours is refused too', async () => {
  const v = routed({ name: 'approve-junk' });
  for (const versionId of ['ver_nope', 12, '']) assert.equal((await v.call('POST', '/approve', { versionId })).status, 409, String(versionId));
  assert.equal(v.pkg().storyboard.approvedAt, null);
});

test('a video from his own recording keeps its approval as it was: no hash, nothing taken back', async () => {
  const v = routed({ name: 'approve-recorded' });
  assert.equal((await v.call('POST', '/approve', {})).status, 200);
  assert.equal(v.pkg().storyboard.approvedHash, undefined);
  assert.equal((await v.call('PUT', '/s1/layout', { layout: 'face' })).status, 200);
  assert.equal(planApproved(v.pkg()), true, 'as before this change');
});

test('approve again after the plan changed: the old approval no longer counts, so it is approved anew (not "already")', async () => {
  const v = routed({ name: 'approve-again', fullAi: true, approved: 'hash' });
  assert.equal((await v.call('POST', '/approve', {})).data.already, true, 'the same plan: already approved');
  assert.equal((await v.call('PUT', '/s1/layout', { layout: 'face' })).status, 200);
  assert.equal(planApproved(v.pkg()), false, 'a scene changed after the approval');
  const r = await v.call('POST', '/approve', { versionId: v.version().id });
  assert.equal(r.status, 200);
  assert.equal(r.data.already, undefined);
  assert.equal(planApproved(v.pkg()), true);
});

test('layout with an older version: 409, nothing saved; with the current one, or none: changed', async () => {
  const v = routed({ name: 'layout-version' });
  const first = v.version().id;
  assert.equal((await v.call('PUT', '/s1/layout', { layout: 'face' })).status, 200, 'none sent: the older screen');
  const before = versionCount(v.db, v.id);
  const stale = await v.call('PUT', '/s2/layout', { layout: 'face', versionId: first });
  assert.equal(stale.status, 409);
  assert.equal(stale.error.message, OUTDATED);
  assert.equal(versionCount(v.db, v.id), before);
  assert.equal((await v.call('PUT', '/s2/layout', { layout: 'face', versionId: v.version().id })).status, 200);
  assert.equal(versionCount(v.db, v.id), before + 1);
});

test('after his OK a changed scene is named; an unchanged plan names nothing', async () => {
  const v = routed({ name: 'approve-changed', fullAi: true });
  assert.equal((await v.call('POST', '/approve', { versionId: v.version().id })).status, 200);
  assert.equal(v.pkg().storyboard.approvedScenes.length, v.pkg().scenes.length);
  assert.equal(changedSince(v.pkg()), null);
  const pkg = v.pkg();
  const [first, second, ...rest] = pkg.scenes;
  assert.deepEqual(changedSince({ ...pkg, scenes: [first, { ...second, layout: 'split' }, ...rest] }), { scenes: [2], removed: 0, moved: false });
  assert.deepEqual(changedSince({ ...pkg, scenes: [first, ...rest] }), { scenes: [], removed: 1, moved: false });
  const [third, ...others] = rest;
  assert.deepEqual(changedSince({ ...pkg, scenes: [first, third, second, ...others] }), { scenes: [], removed: 0, moved: true });
  assert.equal(renderJobs(v.db, v.id).length, 1, 'the one render his approval started');
});

test('move, take out and the picture routes refuse an older version and change nothing', async () => {
  const v = routed({ name: 'change-old', fullAi: true });
  const router = createRouter();
  const ctx = { db: v.db, secrets: { has: () => false }, getSettings: () => v.settings };
  registerStoryboard(router, ctx);
  registerPresenter(router, ctx);
  const at = `/api/content/${v.id}`;
  const before = versionCount(v.db, v.id);
  for (const [method, path, body] of [
    ['POST', `${at}/points/s2/move`, { dir: 'down', versionId: 'ver_old' }],
    ['DELETE', `${at}/points/s2`, { versionId: 'ver_old' }],
    ['POST', `${at}/clips`, { sceneId: 's2', kind: 'visual', versionId: 'ver_old' }],
    ['POST', `${at}/clips/page`, { sceneId: 's2', assetId: 'a', page: {}, versionId: 'ver_old' }],
    ['POST', `${at}/clips/motion`, { sceneId: 's2', motion: { type: 'big', value: 'x' }, versionId: 'ver_old' }],
  ]) {
    const r = await callRoute(router, method, path, body);
    assert.equal(r.status, 409, `${method} ${path}: ${JSON.stringify(r.error)}`);
    assert.equal(r.error.message, OUTDATED);
  }
  assert.equal(versionCount(v.db, v.id), before);
});
