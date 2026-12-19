// W3.2 S7: Approve inside the new app, the pure part. What can be ticked, why Approve is grey, the request body, and when
// his ticks are thrown away. The body is the old app's (approvePayload) except that a check only he can judge is never
// acknowledged without his own tick, even when it arrives as a warning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_TICKS, approveModel, freshTicks, tickBox, tickAccept, tickScreen } from '../public/v5/features/approve/approve.model.js';
import { approvePayload, manualKey } from '../public/v2/features/videos/approve.model.js';
import { tickKey } from '../public/v2/features/videos/qc-accept.model.js';
import { CREATOR_CHECK_IDS } from '../public/v5/features/review/check-ids.js';
import { CHECK_NAMES } from '../public/v5/strings/checks.js';
import { STRINGS } from '../public/v5/strings/en.js';

const A = STRINGS.approve;
const check = (id, status) => ({ id, status, label: 'SERVER-LABEL', detail: 'SERVER-DETAIL' });
const detail = (over = {}) => ({
  item: { id: 'cnt_1', state: 'review_required', current_version_id: 'v2' },
  version: { id: 'v2', version_no: 3 },
  render: { id: 'r1', status: 'succeeded' },
  qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks: [check('video.format', 'pass'), check('captions.fit', 'warn'), check('creator.visuals', 'manual'), check('presenter.review', 'manual')] },
  qcOverridable: [], approvals: [], posts: [], qcAccept: { renderId: 'r1', acceptable: [], hard: [] },
  ...over,
});
const model = (d, t = EMPTY_TICKS) => approveModel(d, freshTicks(d, t));

test('nothing is ticked at first: Approve is grey with the reason, and there is no body to send', () => {
  const m = model(detail());
  assert.deepEqual(m.boxes.map((b) => [b.id, b.name, b.checked]), [['creator.visuals', CHECK_NAMES['creator.visuals'], false], ['presenter.review', CHECK_NAMES['presenter.review'], false]]);
  assert.equal(m.enabled, false);
  assert.equal(m.reason, 'Tick 2 more boxes to approve.');
  assert.equal(m.body, null);
  assert.equal(m.versionNo, 3);
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.boxes));
  assert.ok(!JSON.stringify(m).includes('SERVER-'));
});

test('after every box: the old app’s body, always with the video file and the checks report it was ticked for', () => {
  const d = detail();
  let t = freshTicks(d, EMPTY_TICKS);
  t = tickBox(d, t, 'creator.visuals', true);
  assert.equal(model(d, t).reason, 'Tick 1 more box to approve.');
  t = tickBox(d, t, 'presenter.review', true);
  const m = model(d, t);
  assert.equal(m.enabled, true);
  assert.equal(m.reason, '');
  assert.deepEqual(m.body, approvePayload(d, '', undefined, new Set(['creator.visuals', 'presenter.review'])));
  assert.deepEqual(m.body, { versionId: 'v2', renderId: 'r1', qcId: 'qc1', acknowledged: ['captions.fit', 'creator.visuals', 'presenter.review'] });
  // Unticking one takes it out again.
  assert.equal(model(d, tickBox(d, t, 'creator.visuals', false)).body, null);
});

test('a check only he can judge that arrives as a warning gets a box and is never acknowledged without his tick', () => {
  const d = detail({ qc: { ...detail().qc, checks: [check('creator.voice', 'warn'), check('captions.fit', 'warn')] } });
  const m = model(d);
  assert.deepEqual(m.boxes.map((b) => b.id), ['creator.voice']);
  assert.equal(m.body, null);
  const ticked = model(d, tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.voice', true));
  assert.deepEqual(ticked.body.acknowledged, ['creator.voice', 'captions.fit']);
  // The old app would have sent it without a tick: the new one never does.
  assert.ok(approvePayload(d, '', undefined, new Set()).acknowledged.includes('creator.voice'));
});

test('with nothing ticked no body ever names a creator check, a screen confirmation or the one tick', () => {
  const all = CREATOR_CHECK_IDS.map((id, i) => check(id, i % 2 ? 'warn' : 'manual'));
  const d = detail({ qc: { ...detail().qc, checks: all } });
  const m = model(d);
  assert.equal(m.body, null);
  assert.equal(m.boxes.length, CREATOR_CHECK_IDS.length);
  // Even the body the model would build with every other condition met holds only what he ticked.
  let t = freshTicks(d, EMPTY_TICKS);
  for (const id of CREATOR_CHECK_IDS.slice(1)) t = tickBox(d, t, id, true);
  assert.equal(model(d, t).body, null, 'one box left');
});

test('a check to fix comes first and cannot be ticked away', () => {
  const d = detail({ qc: { ...detail().qc, result: 'fail', checks: [check('video.duration', 'fail'), check('creator.visuals', 'manual')] } });
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  const m = model(d, t);
  assert.equal(m.enabled, false);
  assert.equal(m.reason, 'Fix 1 check first: make the video again on the Edit screen.');
});

test('checks that did not pass but may be accepted need the one "I watched this version" tick, sent as the old app sends it', () => {
  const qc = { ...detail().qc, result: 'fail', checks: [check('captions.face_clearance', 'fail')] };
  const qcAccept = { renderId: 'r1', acceptable: [{ id: 'captions.face_clearance', finding: 'f1' }], hard: [] };
  const d = detail({ qc, qcOverridable: ['captions.face_clearance'], qcAccept });
  const m = model(d);
  assert.deepEqual(m.taste, { count: 1, ticked: false });
  assert.equal(m.reason, 'Tick “I watched this version” to approve.');
  const t = tickAccept(d, freshTicks(d, EMPTY_TICKS), true);
  const ok = model(d, t);
  assert.equal(ok.enabled, true);
  assert.deepEqual(ok.body.accept, { renderId: 'r1', checks: [{ id: 'captions.face_clearance', finding: 'f1' }] });
  assert.deepEqual(ok.body, approvePayload(d, tickKey(d), undefined, new Set()));
});

test('each flagged screen has its own box; all of them send the screen confirmation', () => {
  const qc = { ...detail().qc, result: 'fail', checks: [check('privacy.media', 'fail')] };
  const privacy = { finding: 'pf', groups: [{ key: 'a1', name: 'tab.png', moments: [{ start: 12, end: 14 }] }, { key: 'a2', name: 'term.mp4', moments: [] }] };
  const d = detail({ qc, qcAccept: { renderId: 'r1', acceptable: [], hard: [{ id: 'privacy.media', why: 'x' }], privacy } });
  const m = model(d);
  assert.deepEqual(m.screens.map((s) => [s.key, s.name, s.times, s.checked]), [['a1', 'tab.png', '0:12', false], ['a2', 'term.mp4', '', false]]);
  assert.equal(m.reason, 'Look at 2 screens and tick a box for each.');
  let t = tickScreen(d, freshTicks(d, EMPTY_TICKS), 'a1', true);
  assert.equal(model(d, t).reason, 'Look at 1 screen and tick its box.');
  t = tickScreen(d, t, 'a2', true);
  const ok = model(d, t);
  assert.equal(ok.enabled, true);
  assert.deepEqual(ok.body.privacy, { renderId: 'r1', finding: 'pf', groups: ['a1', 'a2'] });
  assert.deepEqual(ok.screens.map((s) => s.checked), [true, true], 'the boxes stay so he can untick one');
  assert.equal('accept' in ok.body, false);
});

test('each screen carries the moments to jump to and, for a still, its picture from this app only', () => {
  const qc = { ...detail().qc, result: 'fail', checks: [check('privacy.media', 'fail')] };
  const groups = [
    { key: 'a1', name: 'tab.png', url: '/files/media/tab.png', moments: [{ start: 12, end: 14 }, { start: 65.5, end: 70 }] },
    { key: 'a2', name: 'term.mp4', url: null, moments: [] },
    { key: 'a3', name: 'far.png', url: 'https://elsewhere.example/far.png', moments: [] },
    { key: 'a4', name: 'up.png', url: '/files/../app.db', moments: [] },
  ];
  const m = model(detail({ qc, qcAccept: { renderId: 'r1', acceptable: [], hard: [{ id: 'privacy.media', why: 'x' }], privacy: { finding: 'pf', groups } } }));
  assert.deepEqual(m.screens[0].moments, [{ t: 12, label: '0:12' }, { t: 65.5, label: '1:05' }]);
  assert.deepEqual(m.screens.map((s) => s.picture), ['/files/media/tab.png', '', '', ''], 'only a picture under /files/');
  assert.deepEqual(m.screens[1].moments, []);
  assert.ok(Object.isFrozen(m.screens[0].moments) && Object.isFrozen(m.screens[0].moments[0]));
});

test('a screen with no name cannot be confirmed here, and Approve says why', () => {
  const qc = { ...detail().qc, result: 'fail', checks: [check('privacy.media', 'fail')] };
  const privacy = { finding: 'pf', groups: [{ key: '', name: '', moments: [], unusable: true }] };
  const m = model(detail({ qc, qcAccept: { renderId: 'r1', acceptable: [], hard: [{ id: 'privacy.media', why: 'x' }], privacy } }));
  assert.deepEqual(m.screens, []);
  assert.equal(m.reason, A.reasons.screenBroken);
  assert.equal(m.enabled, false);
});

test('a checks report that failed without naming a check keeps Approve grey, as the server does', () => {
  const qc = { ...detail().qc, result: 'fail', checks: [check('creator.visuals', 'manual')] };
  const d = detail({ qc, qcAccept: { renderId: 'r1', acceptable: [], hard: [{ id: 'qc.unexplained_fail', why: 'x' }] } });
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  const m = model(d, t);
  assert.equal(m.enabled, false);
  assert.equal(m.reason, A.reasons.unexplained);
  assert.equal(m.body, null);
  // The same with a check that may be accepted: the reason is not the one tick, which could never clear it.
  const taste = detail({ qc: { ...qc, checks: [check('creator.visuals', 'manual')] }, qcOverridable: ['captions.face_clearance'],
    qcAccept: { renderId: 'r1', acceptable: [{ id: 'captions.face_clearance', finding: 'f' }], hard: [{ id: 'qc.unexplained_fail', why: 'x' }] } });
  assert.equal(model(taste, tickAccept(taste, tickBox(taste, freshTicks(taste, EMPTY_TICKS), 'creator.visuals', true), true)).reason, A.reasons.unexplained);
});

test('no checks for this video file: nothing to tick, Approve grey', () => {
  for (const d of [detail({ qc: null }), detail({ qc: { ...detail().qc, render_id: 'r0' } })]) {
    const m = model(d);
    assert.equal(m.enabled, false);
    assert.equal(m.reason, A.reasons.noChecks);
    assert.deepEqual(m.boxes, []);
  }
});

test('only a video in review has an Approve box', () => {
  for (const state of ['approved', 'published', 'rendered', 'rejected']) assert.equal(model(detail({ item: { ...detail().item, state } })), null, state);
});

test('ticks are thrown away when the video, the file or the checks change, or the video leaves review', () => {
  const d = detail();
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  assert.equal(t.key, manualKey(d));
  assert.deepEqual(freshTicks(d, t).boxes, ['creator.visuals'], 'the same video keeps them');
  assert.deepEqual(freshTicks(detail({ render: { id: 'r2', status: 'succeeded' }, qc: { ...d.qc, render_id: 'r2' } }), t).boxes, []);
  assert.deepEqual(freshTicks(detail({ item: { ...d.item, state: 'approved' } }), t).boxes, []);
});

test('approved, then held, then back in review on the same video file: every box is empty again', () => {
  const d = detail();
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  const approval = { id: 'apr_1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null, created_at: '2026-12-18T10:00:00Z' };
  const approved = detail({ item: { ...d.item, state: 'approved' }, approvals: [approval] });
  const t2 = freshTicks(approved, t);
  assert.deepEqual(t2.boxes, []);
  const held = detail({ approvals: [{ ...approval, revoked_at: '2026-12-18T11:00:00Z' }] });
  assert.equal(manualKey(held), manualKey(d), 'a hold keeps the same key');
  assert.deepEqual(freshTicks(held, t2).boxes, []);
  assert.ok(model(held, t2).boxes.every((b) => !b.checked));
});

test('still in review, only the latest approval changed (the cover-hold case): the boxes are emptied too', () => {
  const d = detail();
  const t = tickAccept(d, tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true), true);
  const later = detail({ approvals: [{ id: 'apr_9', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: '2026-12-18T11:00:00Z', created_at: '2026-12-18T10:00:00Z' }] });
  assert.equal(later.item.state, 'review_required');
  const fresh = freshTicks(later, t);
  assert.deepEqual([fresh.boxes, fresh.accept], [[], '']);
});

test('ticks are new objects: an old ticks value never changes', () => {
  const d = detail();
  const t = freshTicks(d, EMPTY_TICKS);
  const t2 = tickBox(d, t, 'creator.visuals', true);
  assert.deepEqual(t.boxes, []);
  assert.notEqual(t, t2);
  assert.ok(Object.isFrozen(t2) && Object.isFrozen(t2.boxes));
  assert.deepEqual(tickBox(d, t2, 'not.a.box', true).boxes, ['creator.visuals'], 'only a real box can be ticked');
});
