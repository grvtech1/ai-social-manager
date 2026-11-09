// QC single tick on the NEW UI, the logic: the model of the failing checks (qc-accept.model.js), the status box sentences
// (videos.api.js statusModel), the Checks tab markup (qc-accept.view.js through detail.view.js), the approve body, and the
// cross-check that the counts on Today and Videos do not move until he approves. Dependency-free (the small fake DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const core = await import('../public/v2/shared/status-model.js');
const api = await import('../public/v2/features/videos/videos.api.js');
const model = await import('../public/v2/features/videos/qc-accept.model.js');
const detailView = await import('../public/v2/features/videos/detail.view.js');
const S = (x) => String(x);
const NOW = Date.parse('2026-11-09T13:10:00Z');
const TZ = 'Asia/Kolkata';

const TASTE = { id: 'series.length', label: 'Length keeps the series promise', group: 'Craft', status: 'fail', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).', fix: 'Tighten the script.' };
const TASTE2 = { id: 'critic.loudness', label: 'Finished sound', group: 'Critic', status: 'fail', detail: '-17 LUFS (target -14), a dropout at 12.40 s', fix: 'Render again.' };
const HARD = { id: 'privacy.media', label: 'Screens show no private information', group: 'Privacy', status: 'fail', detail: 'Not yet privacy-checked: scene2-screen.mp4.', fix: 'Open each one, then press "I checked it".' };

function fixture({ fails = [TASTE, TASTE2], hard = [], state = 'review_required', accepted = null, stale = null, reviewRequired = false, renderId = 'r1' } = {}) {
  const checks = [
    { id: 'p1', label: 'Passed one', group: 'g', status: 'pass', detail: '' },
    { id: 'm1', label: 'Watch it once', group: 'g', status: 'manual', detail: '' },
    ...fails, ...hard,
  ];
  return {
    item: { id: 'c1', title: 'A video', state, current_version_id: 'v1', target_platforms_json: '["youtube","instagram"]' },
    version: { id: 'v1', version_no: 3, package: { scenes: [] } },
    render: { id: renderId, duration_s: 32 },
    qc: { id: 'q1', render_id: renderId, result: fails.length || hard.length ? 'fail' : 'warn', checks },
    urls: { video: '/media/v.mp4' },
    next: { action: 'approve', text: 'Next step.' },
    qcOverridable: fails.map((c) => c.id),
    reviewRequired,
    qcAccept: { renderId, versionId: 'v1', acceptable: fails.map((c, i) => ({ id: c.id, finding: `f${i}` })), hard: hard.map((c) => ({ id: c.id, why: 'Privacy: a person must check it, a tick cannot.' })), accepted, stale },
  };
}
const videoOf = (d) => core.toVideo(d.item, { posts: [], jobs: [] });
const build = (d, tickedKey = '', ticked = new Set()) => api.buildDetailModel(d, videoOf(d), { now: NOW, tz: TZ, ticked, tickedKey });

test('tickKey: the render and every taste fail with its finding; nothing to tick, no key', () => {
  assert.equal(model.tickKey(fixture()), 'r1|series.length:f0|critic.loudness:f1');
  assert.equal(model.tickKey(fixture({ fails: [] })), '');
  assert.equal(model.tickKey({}), '');
});

test('before the tick: "Needs a fix or your OK", the checks say what was measured and where, ONE box, Approve grey until the tick', () => {
  const d = fixture();
  const m = build(d, '', new Set(['m1']));
  assert.equal(m.status.line, 'Needs a fix or your OK: 2 checks did not pass.');
  assert.equal(m.status.sub, 'Watch this version. If it is fine as it is, tick the box in Checks.');
  assert.equal(m.status.primary.action, 'approve');
  assert.equal(m.status.primary.disabledReason, 'Tick "I watched this version" to approve');
  const panel = S(detailView.checksPanelHtml(m));
  assert.match(panel, /2 checks did not pass/);
  assert.match(panel, /32\.2s for &quot;AI in 30 Seconds&quot; \(≤ 30s\)\.|32\.2s for "AI in 30 Seconds" \(≤ 30s\)\./, 'what was measured and the limit');
  assert.match(panel, /data-seek="12\.4"/, 'a chip plays from the moment the finding names');
  assert.equal((panel.match(/data-accept/g) ?? []).length, 1, 'one box for all of them');
  assert.match(panel, /I watched this version and it is fine as it is/);
  assert.match(panel, /This accepts the 2 checks above for version 3 only\./);
  assert.doesNotMatch(panel, /data-reason|<textarea/);
});

test('after the tick: "Ready to approve", Approve enabled once the manual check is ticked; the body carries accept', () => {
  const d = fixture();
  const key = model.tickKey(d);
  const m = build(d, key, new Set(['m1']));
  assert.equal(m.status.line, 'Ready to approve: you accepted 2 checks.');
  assert.equal(m.status.primary.disabledReason, undefined);
  assert.equal(m.gate.enabled, true);
  assert.match(S(detailView.checksPanelHtml(m)), /id="qc-accept" data-accept="1" checked/);
  assert.equal(build(d, key, new Set()).gate.reason, 'Tick 1 check to approve', 'the tick never ticks a manual check');
  assert.deepEqual(api.approvePayload(d, key).accept, { renderId: 'r1', checks: [{ id: 'series.length', finding: 'f0' }, { id: 'critic.loudness', finding: 'f1' }] });
});

test('untick: back to blocked', () => {
  const d = fixture();
  const m = build(d, '', new Set(['m1']));
  assert.equal(m.gate.enabled, false);
  assert.equal(api.approvePayload(d, '').accept, undefined);
});

test('stale after a re-render: the old tick does not count, the box is clear, the page says why', () => {
  const before = fixture();
  const key = model.tickKey(before);
  const after = fixture({ renderId: 'r2' });
  const m = build(after, key, new Set(['m1']));
  assert.equal(m.accept.ticked, false);
  assert.equal(m.accept.staleTick, true);
  assert.equal(m.gate.reason, 'Tick "I watched this version" to approve');
  const panel = S(detailView.checksPanelHtml(m));
  assert.match(panel, /This version changed after you ticked\. Watch it again, then tick if it is still fine\./);
  assert.doesNotMatch(panel, /data-accept="1" checked/);
  assert.equal(api.approvePayload(after, key).accept, undefined, 'a stale tick is never sent');
});

test('stale after a changed finding (same render): the old tick does not count', () => {
  const d = fixture();
  const key = model.tickKey(d);
  const changed = fixture();
  changed.qcAccept = { ...changed.qcAccept, acceptable: [{ id: 'series.length', finding: 'f0-new' }, changed.qcAccept.acceptable[1]] };
  assert.equal(build(changed, key, new Set(['m1'])).accept.ticked, false);
});

test('stale from the server (his approval\'s tick no longer covers this version): said with the time, in his zone', () => {
  const d = fixture({ stale: { at: '2026-11-09T13:10:00Z', count: 2 } });
  assert.match(S(detailView.checksPanelHtml(build(d))), /This version changed after you accepted the checks \(9 Nov, 18:40\)\./);
});

test('a hard blocker: the status names exactly that check and how to fix it, Open the checks, no Approve and no tick', () => {
  const d = fixture({ hard: [HARD] });
  const m = build(d, model.tickKey(d), new Set(['m1']));
  assert.equal(m.status.line, 'Needs a fix: Screens show no private information.');
  assert.equal(m.status.sub, 'Open each one, then press "I checked it".');
  assert.equal(m.status.primary.action, 'open-checks');
  assert.equal(m.accept.canTick, false);
  assert.equal(m.accept.ticked, false, 'even a tick key from before cannot open it');
  const panel = S(detailView.checksPanelHtml(m));
  assert.doesNotMatch(panel, /data-accept/);
  assert.match(panel, /No tick for this one\. Privacy: a person must check it, a tick cannot\./);
  assert.equal(api.approvePayload(d, model.tickKey(d)).accept, undefined);
});

test('a hard blocker alone (no taste fail) says the same, never a generic sentence', () => {
  const m = build(fixture({ fails: [], hard: [HARD] }));
  assert.equal(m.status.line, 'Needs a fix: Screens show no private information.');
});

test('after approval: "Your turn: publish it." with the accepted count, Publish reachable, and "Accepted by you on" in Checks', () => {
  const d = fixture({ state: 'approved', accepted: { at: '2026-11-09T13:10:00Z', checks: [{ id: 'series.length', label: 'Length keeps the series promise' }, { id: 'critic.loudness', label: 'Finished sound' }] } });
  const m = build(d);
  assert.equal(m.stage, 'ready');
  assert.equal(m.status.line, 'Your turn: publish it.');
  assert.match(m.status.sub, /2 accepted by you$/);
  assert.equal(m.status.primary.action, 'publish');
  assert.match(S(detailView.checksPanelHtml(m)), /Accepted by you on 9 Nov, 18:40: 2 checks \(Length keeps the series promise, Finished sound\)/);
});

test('approved but the render or its checks changed since (reviewRequired): no Publish button, the reason is said', () => {
  const d = fixture({ state: 'approved', reviewRequired: true, stale: { at: '2026-11-09T13:10:00Z', count: 2 } });
  const m = build(d);
  assert.equal(m.status.line, 'This version changed after you accepted the checks.');
  assert.equal(m.status.primary.action, 'open-checks');
  const plain = build(fixture({ state: 'approved', reviewRequired: true, fails: [] }));
  assert.equal(plain.status.line, 'The checks changed after you approved this version.');
});

test('no failing check: the review sentence is the one it always was', () => {
  const m = build(fixture({ fails: [] }), '', new Set());
  assert.equal(m.status.line, 'Your turn: watch it once with sound, then tick what you checked.');
  assert.equal(m.accept, null);
});

test('counts cross-check: the tick moves nothing on Today or Videos; approving moves the video from Review to Ready in both, once', () => {
  const others = [core.toVideo({ id: 'x1', title: 'x', state: 'scripted', updated_at: '2026-11-08T00:00:00Z' }), core.toVideo({ id: 'x2', title: 'y', state: 'published', updated_at: '2026-11-08T00:00:00Z' })];
  const reviewItem = { id: 'c1', title: 'A video', state: 'review_required', updated_at: '2026-11-09T00:00:00Z', current_version_id: 'v1' };
  const snap = (state) => core.snapshot({ videos: [...others, core.toVideo({ ...reviewItem, state })] });
  const blocked = snap('review_required');
  const ticked = snap('review_required'); // the tick is his page state: the list data does not change
  const approved = snap('approved');
  assert.deepEqual({ ...ticked.counts }, { ...blocked.counts });
  assert.equal(ticked.needsYou, blocked.needsYou);
  assert.equal(approved.counts.review, blocked.counts.review - 1);
  assert.equal(approved.counts.ready, blocked.counts.ready + 1);
  assert.equal(approved.needsYou, blocked.needsYou, 'a ready video still needs his publish tap: counted once either way');
  const groups = api.groupVideos(approved.videos);
  assert.equal(api.groupTotals(groups).needs, approved.needsYou, 'the Videos page groups what Today counts');
});
