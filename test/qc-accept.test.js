// QC single tick: "I watched this version and it is fine as it is" accepts every failing TASTE check of this exact render
// at once, through the same validation path as the typed reasons (validateOverrides), bound to the render and to each
// finding; hard checks never; only his own approval (reviewer 'owner') may carry it; audited; stale after a change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, latestQc, activeApproval } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { parseJson } from '../src/core/util.js';
import { acceptAll, acceptView, findingOf, validateOverrides, blockingFails, qcCleared, STALE_ACCEPT, OVERRIDABLE } from '../src/qc/override.js';

const TASTE_A = { id: 'hook.matches', status: 'fail', label: 'Hook opens the video', group: 'Craft', detail: 'Scene 1 narration does not start with the recommended hook.' };
const TASTE_B = { id: 'series.length', status: 'fail', label: 'Length keeps the series promise', group: 'Craft', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).' };
const HARD = { id: 'privacy.media', status: 'fail', label: 'Screens show no private information', group: 'Privacy', detail: 'Not yet privacy-checked: scene2-screen.mp4.', fix: 'Press "I checked it".' };
const MANUAL = { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', group: 'Platform', detail: 'Check settings' };
const WARN = { id: 'audio.loudness', status: 'warn', label: 'Loudness', group: 'Audio', detail: '-17 LUFS' };
const qcOf = (checks, renderId = 'rnd_1') => ({ id: 'qc_1', render_id: renderId, result: checks.some((c) => c.status === 'fail') ? 'fail' : 'warn', checks });
const tickFor = (qc) => ({ renderId: qc.render_id, checks: acceptView(qc).acceptable.map(({ id, finding }) => ({ id, finding })) });
const AT = new Date('2026-11-09T13:10:00Z'); // 18:40 in Kolkata

// ── 1. acceptView: what the page shows ────────────────────────────────────────
test('acceptView: failing taste checks with their findings, failing hard checks with the plain reason, the render', () => {
  const qc = qcOf([TASTE_A, HARD, TASTE_B, MANUAL, WARN]);
  const v = acceptView(qc);
  assert.equal(v.renderId, 'rnd_1');
  assert.deepEqual(v.acceptable.map((c) => c.id), ['hook.matches', 'series.length']);
  assert.equal(v.acceptable[0].finding, findingOf(TASTE_A));
  assert.deepEqual(v.hard.map((c) => c.id), ['privacy.media']);
  assert.match(v.hard[0].why, /Privacy/);
  assert.deepEqual(acceptView(null), null);
});

test('acceptView: a report marked failed with no failing check is one hard blocker (run the checks again)', () => {
  const v = acceptView({ id: 'q', render_id: 'r', result: 'fail', checks: [MANUAL] });
  assert.deepEqual(v.hard.map((c) => c.id), ['qc.unexplained_fail']);
  assert.deepEqual(v.acceptable, []);
});

// ── 2. acceptAll + validateOverrides: one path ───────────────────────────────
test('acceptAll: the tick becomes one override per taste fail, bound to its finding, with a reason written for him', () => {
  const qc = qcOf([TASTE_A, TASTE_B, MANUAL]);
  const entries = acceptAll(qc, tickFor(qc), { at: AT, timeZone: 'Asia/Kolkata' });
  assert.deepEqual(entries.map((e) => e.id), ['hook.matches', 'series.length']);
  for (const e of entries) {
    assert.equal(e.accepted, true);
    assert.match(e.reason, /^Owner watched this version and accepted: Hook opens the video, Length keeps the series promise \(9 Nov 2026, 18:40\)$/);
  }
  const norm = validateOverrides(qc, entries);
  assert.deepEqual(norm.map((o) => [o.id, o.accepted, o.finding]), [['hook.matches', true, findingOf(TASTE_A)], ['series.length', true, findingOf(TASTE_B)]]);
  assert.deepEqual(blockingFails(qc, norm), []);
  assert.equal(qcCleared(qc, { acknowledged: ['disclosure.ai'], overrides: norm }).ok, true, 'manual checks keep their own tick');
  assert.equal(qcCleared(qc, { acknowledged: [], overrides: norm }).ok, false, 'the tick never ticks a manual check');
});

test('acceptAll: nothing given, nothing accepted (null, undefined, false)', () => {
  const qc = qcOf([TASTE_A]);
  for (const v of [null, undefined, false]) assert.deepEqual(acceptAll(qc, v), []);
});

test('acceptAll: wrong shapes are refused with 422 (string, array, number, missing parts, wrong types, too many)', () => {
  const qc = qcOf([TASTE_A]);
  const bad = [
    'yes', 1, true, [], [{ id: 'hook.matches' }], {},
    { renderId: 'rnd_1' }, { checks: [] }, { renderId: 7, checks: [{ id: 'hook.matches', finding: 'x' }] },
    { renderId: 'rnd_1', checks: 'hook.matches' }, { renderId: 'rnd_1', checks: [] },
    { renderId: 'rnd_1', checks: [null] }, { renderId: 'rnd_1', checks: [{ id: 1, finding: 'x' }] },
    { renderId: 'rnd_1', checks: [{ id: 'hook.matches', finding: { $gt: '' } }] },
    { renderId: 'rnd_1', checks: Array.from({ length: OVERRIDABLE.size + 1 }, () => ({ id: 'hook.matches', finding: findingOf(TASTE_A) })) },
  ];
  for (const b of bad) assert.throws(() => acceptAll(qc, b), (err) => err.code === 'validation_failed', JSON.stringify(b)?.slice(0, 80));
});

test('acceptAll: every taste check failing at once can still be accepted with the one tick (review: the cap follows the table)', () => {
  // sources.fresh is taste only for its age finding, so it fails that way here
  const all = [...OVERRIDABLE].map((id) => ({ id, status: 'fail', label: `Check ${id}`, group: 'g', detail: id === 'sources.fresh' ? 'Source(s) s1 are older than 7 days. Every source was re-checked in the last 24h.' : `measured ${id}` }));
  const qc = qcOf(all);
  const norm = validateOverrides(qc, acceptAll(qc, tickFor(qc), { at: AT, timeZone: 'Asia/Kolkata' }));
  assert.equal(norm.length, OVERRIDABLE.size);
  assert.deepEqual(blockingFails(qc, norm), []);
  assert.ok(norm[0].reason.length <= 300);
});

test('acceptAll: a tick given for another render (a re-render, or another video) is stale: 409', () => {
  const qc = qcOf([TASTE_A]);
  const tick = { ...tickFor(qc), renderId: 'rnd_other' };
  assert.throws(() => acceptAll(qc, tick), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
});

test('acceptAll: a taste check that failed after he ticked is not covered: 409 stale, it names the check', () => {
  const seen = qcOf([TASTE_A]);
  const now = qcOf([TASTE_A, TASTE_B]);
  assert.throws(() => acceptAll(now, tickFor(seen)), (err) => err.code === 'conflict' && /Length keeps the series promise/.test(err.message));
});

test('acceptAll: an accepted check that no longer fails means the report changed: 409 stale', () => {
  const seen = qcOf([TASTE_A, TASTE_B]);
  const now = qcOf([TASTE_A]);
  assert.throws(() => acceptAll(now, tickFor(seen)), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
});

test('validateOverrides: a finding that changed since the tick is stale: 409 (the same check failing another way)', () => {
  const seen = qcOf([TASTE_B]);
  const now = qcOf([{ ...TASTE_B, detail: '41.0s for "AI in 30 Seconds" (≤ 30s).' }]);
  assert.throws(() => validateOverrides(now, acceptAll(now, tickFor(seen))), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
  assert.throws(() => validateOverrides(now, [{ id: 'series.length', reason: 'fine', finding: 7 }]), (err) => err.code === 'validation_failed', 'a finding must be text');
});

test('acceptAll + validateOverrides: a HARD check in the tick is refused (422), whatever the finding', () => {
  const qc = qcOf([TASTE_A, HARD]);
  const tick = { renderId: 'rnd_1', checks: [{ id: 'hook.matches', finding: findingOf(TASTE_A) }, { id: 'privacy.media', finding: findingOf(HARD) }] };
  assert.throws(() => validateOverrides(qc, acceptAll(qc, tick)), (err) => err.code === 'validation_failed' && /privacy\.media/.test(err.message));
});

test('acceptAll: with a hard fail present the taste ones may be listed, but the hard one still blocks', () => {
  const qc = qcOf([TASTE_A, HARD]);
  const norm = validateOverrides(qc, acceptAll(qc, tickFor(qc), { at: AT }));
  assert.deepEqual(blockingFails(qc, norm), ['privacy.media']);
});

test('the reason stays within 300 characters however many checks are accepted', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ ...TASTE_A, id: ['hook.matches', 'content.takeaway', 'content.cta', 'series.length', 'captions.fit', 'slides.fit', 'audio.clipping', 'critic.loudness', 'critic.broll'][i], label: `A rather long check label number ${i} that goes on` }));
  const qc = qcOf(many);
  const entries = acceptAll(qc, tickFor(qc), { at: AT, timeZone: 'Asia/Kolkata' });
  assert.ok(entries[0].reason.length <= 300, String(entries[0].reason.length));
  assert.match(entries[0].reason, /and \d+ more \(9 Nov 2026, 18:40\)$/);
  assert.equal(validateOverrides(qc, entries).length, 9);
});

test('an unknown time zone falls back to UTC rather than failing his approval', () => {
  const qc = qcOf([TASTE_A]);
  const [e] = acceptAll(qc, tickFor(qc), { at: AT, timeZone: 'Mars/Olympus' });
  assert.match(e.reason, /\(9 Nov 2026, 13:10 UTC\)$/);
});

// ── 3. approve(): the stored approval, the audit, who may tick ───────────────
async function reviewItem(checks, title = 'Tick test') {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: checks.some((c) => c.status === 'fail') ? 'fail' : 'warn', checks });
  return { db, settings, item, ver, renderId, qc: latestQc(db, ver.id) };
}

test('approve() with his tick: approved, overrides stored as accepted and bound, one qc.accept audit row with checks, findings, version, render, video, device', async () => {
  const { db, item, ver, renderId, qc } = await reviewItem([TASTE_A, TASTE_B, MANUAL]);
  const approval = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'], accept: tickFor(qc), device: 'laptop', timeZone: 'Asia/Kolkata' });
  assert.equal(approval.decision, 'approved');
  const stored = parseJson(approval.overrides_json, []);
  assert.deepEqual(stored.map((o) => [o.id, o.accepted]), [['hook.matches', true], ['series.length', true]]);
  assert.match(stored[0].reason, /^Owner watched this version and accepted: /);
  assert.equal(qcCleared(qc, { acknowledged: parseJson(approval.acknowledged_json, []), overrides: stored }).ok, true, 'the gates (export, publisher) read the same rows');
  const audits = db.all("SELECT actor, action, target, details_json FROM audit_log WHERE action IN ('qc.accept', 'qc.override') ORDER BY id");
  assert.equal(audits.length, 1, 'one audit row for the tick, no typed-override row');
  const a = audits[0];
  assert.equal(a.action, 'qc.accept');
  assert.equal(a.actor, 'owner');
  assert.equal(a.target, item.id);
  const d = JSON.parse(a.details_json);
  assert.equal(d.versionId, ver.id);
  assert.equal(d.renderId, renderId);
  assert.match(d.video, /^[0-9a-f]{64}$/);
  assert.equal(d.device, 'laptop');
  assert.deepEqual(d.checks, [{ id: 'hook.matches', finding: findingOf(TASTE_A) }, { id: 'series.length', finding: findingOf(TASTE_B) }]);
  assert.ok(!a.details_json.includes('Owner watched'), 'the reason text stays in the approval row only');
});

test('approve() from the phone browser records the phone (the phone may approve, so it may tick)', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A]);
  await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: tickFor(qc), device: 'phone' });
  assert.equal(JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'qc.accept'").details_json).device, 'phone');
});

test('only his own approval may carry the tick: Telegram, auto-publish rules or any other reviewer are refused', async () => {
  for (const reviewer of ['telegram', 'auto-rules', 'worker', 'system', 'learned-rule']) {
    const { db, item, ver, qc } = await reviewItem([TASTE_A]);
    await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: tickFor(qc), reviewer }), (err) => err.code === 'validation_failed', reviewer);
    assert.equal(activeApproval(db, item.id) ?? null, null, `${reviewer}: nothing approved`);
  }
});

test('no tick, no override: a taste fail still blocks (the old rule), and a typed reason bound to the render and finding still works', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [] }), (err) => err.code === 'conflict' && /hook\.matches/.test(err.message));
  const typed = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: qc.render_id, acknowledged: [], overrides: [{ id: 'hook.matches', reason: 'My own opener tested better', finding: findingOf(TASTE_A) }] });
  const stored = parseJson(typed.overrides_json, []);
  assert.equal(stored[0].accepted, undefined, 'a typed reason is not a tick');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'qc.override'").n, 1);
});

test('a typed override cannot pretend to be a tick: accepted from the body is dropped, a finding from the body is checked', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: qc.render_id, acknowledged: [], overrides: [{ id: 'hook.matches', reason: 'Fine by me really', accepted: true, finding: 'deadbeefdeadbeef' }] }), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT), 'a finding he did not see');
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: qc.render_id, acknowledged: [], overrides: [{ id: 'hook.matches', reason: 'Fine by me really', accepted: true, finding: findingOf(TASTE_A) }] });
  const [o] = parseJson(a.overrides_json, []);
  assert.equal(o.accepted, undefined);
  assert.equal(o.finding, findingOf(TASTE_A), 'bound to the real finding');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'qc.accept'").n, 0);
});

// Security review M1 (binding REQUIRED since the coordinator's round 3): a typed reason names the render (top-level renderId)
// and the finding it was written for; missing => 422, different => 409. It may name only the original ten (nine now).
test('typed reasons: a renderId of another render is stale (409), whatever the reason', async () => {
  const { db, item, ver } = await reviewItem([TASTE_A]);
  const bound = { id: 'hook.matches', reason: 'My own opener tested better', finding: findingOf(TASTE_A) };
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: 'rnd_old', acknowledged: [], overrides: [bound] }), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: 7, acknowledged: [], overrides: [bound] }), (err) => err.code === 'validation_failed');
  assert.equal(activeApproval(db, item.id) ?? null, null);
});

test('typed reasons: without the renderId or without the finding they are refused (422), even for one of the nine', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A]);
  const reason = 'My own opener tested better';
  for (const body of [
    { overrides: [{ id: 'hook.matches', reason }] },
    { renderId: qc.render_id, overrides: [{ id: 'hook.matches', reason }] },
    { overrides: [{ id: 'hook.matches', reason, finding: findingOf(TASTE_A) }] },
    { renderId: qc.render_id, overrides: [{ id: 'hook.matches', reason, finding: '' }] },
    { renderId: '', overrides: [{ id: 'hook.matches', reason, finding: findingOf(TASTE_A) }] },
  ]) {
    await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], ...body }), (err) => err.code === 'validation_failed', JSON.stringify(body).slice(0, 120));
  }
  assert.equal(activeApproval(db, item.id) ?? null, null);
});

test('typed reasons: a new taste id (not one of the original ten) is refused, bound or not; only the tick accepts it', async () => {
  const FACE = { id: 'captions.face_clearance', status: 'fail', label: 'Captions stay clear of the face', group: 'Captions', detail: '2 caption(s) overlapped the face.' };
  const { db, item, ver, qc } = await reviewItem([FACE]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], overrides: [{ id: FACE.id, reason: 'Looks fine to me' }] }), (err) => err.code === 'validation_failed');
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, renderId: qc.render_id, acknowledged: [], overrides: [{ id: FACE.id, reason: 'Looks fine to me', finding: findingOf(FACE) }] }), (err) => err.code === 'validation_failed' && /captions\.face_clearance/.test(err.message));
  const a = await approve(db, item.id, { versionId: ver.id, acknowledged: [], accept: tickFor(qc), reviewer: 'owner' });
  assert.equal(parseJson(a.overrides_json, [])[0].accepted, true);
});

test('typed reasons: a critic.story fail (now hard) cannot be overridden any more', async () => {
  const STORY = { id: 'critic.story', status: 'fail', label: 'Story', group: 'Critic', detail: '1 line(s) of the script are not in the video' };
  const { db, item, ver } = await reviewItem([STORY]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], overrides: [{ id: 'critic.story', reason: 'Fine without that line' }] }), (err) => err.code === 'validation_failed');
});

test('typed reasons: more entries than the allowed checks are refused (422)', async () => {
  const { db, item, ver } = await reviewItem([TASTE_A]);
  const many = Array.from({ length: 11 }, () => ({ id: 'hook.matches', reason: 'My own opener tested better' }));
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], overrides: many }), (err) => err.code === 'validation_failed');
});

test('approve() needs to be told who approves (security review L2): no default reviewer', async () => {
  const { db, item, ver } = await reviewItem([MANUAL]);
  for (const reviewer of [undefined, '', null, 7]) {
    await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'], reviewer }), (err) => err.code === 'validation_failed', String(reviewer));
  }
  assert.equal(activeApproval(db, item.id) ?? null, null);
});

test('a hard blocker stays hard with the tick: 409 names it, nothing approved', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A, HARD]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: tickFor(qc) }), (err) => err.code === 'conflict' && /privacy\.media/.test(err.message) && /Look at each flagged screen/.test(err.hint ?? ''));
  assert.equal(activeApproval(db, item.id) ?? null, null);
});

test('a tick for another video (its render id) is refused as stale', async () => {
  const one = await reviewItem([TASTE_A], 'One');
  const other = await reviewItem([TASTE_A], 'Other');
  const tick = { renderId: other.renderId, checks: [{ id: 'hook.matches', finding: findingOf(TASTE_A) }] };
  await assert.rejects(approve(one.db, one.item.id, { reviewer: 'owner', versionId: one.ver.id, acknowledged: [], accept: tick }), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
});

test('a re-render after the tick: the old tick is stale (409), the video is blocked until he ticks again', async () => {
  const { db, item, ver, qc } = await reviewItem([TASTE_A]);
  const old = tickFor(qc);
  await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [TASTE_A] }); // a new render and its report
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: old }), (err) => err.code === 'conflict' && err.message.startsWith(STALE_ACCEPT));
  const fresh = tickFor(latestQc(db, ver.id));
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: fresh });
  assert.equal(a.decision, 'approved');
});

test('a new version after the approval revokes it; the stored ticks do not cover the new render', async () => {
  const { db, settings, item, ver, qc } = await reviewItem([TASTE_A]);
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: tickFor(qc) });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const v2 = addVersion(db, item.id, { ...pkg, topic: { ...pkg.topic, title: `${pkg.topic.title} again` } }, { createdBy: 'user', actor: 'owner' });
  assert.ok(db.get('SELECT revoked_at FROM approvals WHERE id = ?', a.id).revoked_at, 'revoked');
  await fakeRenderAndQc(db, item.id, v2.id, { qcResult: 'fail', checks: [TASTE_A] });
  const qc2 = latestQc(db, v2.id);
  assert.notEqual(qc2.render_id, qc.render_id);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: v2.id, acknowledged: [], accept: tickFor(qc) }), (err) => err.code === 'conflict');
});

// ── 4. tickState: what the page says about his last tick ─────────────────────
test('tickState: accepted while it holds; stale after a new render or version; nothing after a reject, a cancel or a typed approval', async () => {
  const { tickState } = await import('../src/qc/override.js');
  const qc = qcOf([TASTE_A], 'rnd_1');
  const [o] = validateOverrides(qc, acceptAll(qc, tickFor(qc), { at: AT }));
  const appr = (extra) => ({ decision: 'approved', version_id: 'ver_1', render_id: 'rnd_1', created_at: '2026-11-09T13:10:00Z', revoked_at: null, revoked_reason: null, overrides: [o], ...extra });
  const here = { versionId: 'ver_1', renderId: 'rnd_1', qc };
  assert.deepEqual(tickState([appr()], here).accepted, { at: '2026-11-09T13:10:00Z', checks: [{ id: 'hook.matches', label: 'Hook opens the video' }] });
  assert.deepEqual(tickState([appr()], { ...here, renderId: 'rnd_2', qc: qcOf([TASTE_A], 'rnd_2') }), { accepted: null, stale: { at: '2026-11-09T13:10:00Z', count: 1 } }, 're-rendered');
  assert.equal(tickState([appr({ revoked_at: 'x', revoked_reason: 'superseded by v2' })], { ...here, versionId: 'ver_2' }).stale.count, 1, 'a new version');
  assert.equal(tickState([appr()], { ...here, qc: qcOf([{ ...TASTE_A, detail: 'changed' }], 'rnd_1') }).stale.count, 1, 'a changed finding');
  assert.deepEqual(tickState([appr({ revoked_at: 'x', revoked_reason: 'rejected' })], here), { accepted: null, stale: null });
  assert.deepEqual(tickState([appr({ revoked_at: 'x', revoked_reason: 'cancelled by owner' })], here), { accepted: null, stale: null });
  assert.deepEqual(tickState([appr({ overrides: [{ ...o, accepted: undefined }] })], here), { accepted: null, stale: null }, 'a typed reason is not a tick');
  assert.deepEqual(tickState([{ decision: 'rejected' }, appr()], here).accepted.checks.length, 1, 'the newest APPROVAL counts');
  assert.deepEqual(tickState([], here), { accepted: null, stale: null });
});

// ── 5. Owner's answer (9 Nov): sources.fresh by finding ──────────────────────
const AGE = { id: 'sources.fresh', status: 'fail', label: 'Time-sensitive sources still hold', group: 'Accuracy', detail: 'Source(s) s1 are older than 7 days. Every source was re-checked in the last 24h.', fix: 'This news has expired; reframe as an explainer or reject.' };
const GONE = { id: 'sources.fresh', status: 'fail', label: 'Time-sensitive sources still hold', group: 'Accuracy', detail: 'Source(s) s1 (changed) changed or were removed.', fix: 'Open each one.' };

test('sources.fresh "older than N days" (his own limit) is accepted with the one tick; the page lists it as acceptable', async () => {
  const { db, item, ver, qc } = await reviewItem([AGE]);
  assert.deepEqual(acceptView(qc).acceptable.map((c) => c.id), ['sources.fresh']);
  assert.deepEqual(acceptView(qc).hard, []);
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: tickFor(qc) });
  assert.equal(parseJson(a.overrides_json, [])[0].id, 'sources.fresh');
  assert.equal(parseJson(a.overrides_json, [])[0].accepted, true);
});

test('sources.fresh changed or removed stays hard: no tick, the page says why, a smuggled tick is refused', async () => {
  const { db, item, ver, qc } = await reviewItem([GONE]);
  assert.deepEqual(acceptView(qc).acceptable, []);
  assert.deepEqual(acceptView(qc).hard.map((c) => c.id), ['sources.fresh']);
  assert.match(acceptView(qc).hard[0].why, /Honesty/);
  const smuggled = { renderId: qc.render_id, checks: [{ id: 'sources.fresh', finding: findingOf(GONE) }] };
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], accept: smuggled }), (err) => err.code === 'validation_failed');
  assert.equal(activeApproval(db, item.id) ?? null, null);
});

test('sources.fresh: an age finding cannot be overridden with a typed reason (only the tick), and an accepted age finding that turns into "changed" blocks again', async () => {
  const { db, item, ver } = await reviewItem([AGE]);
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], overrides: [{ id: 'sources.fresh', reason: 'Still true today' }] }), (err) => err.code === 'validation_failed');
  const ageQc = qcOf([AGE]);
  const norm = validateOverrides(ageQc, acceptAll(ageQc, tickFor(ageQc), { at: AT }));
  assert.deepEqual(blockingFails(qcOf([GONE]), norm), ['sources.fresh'], 'the same check failing the hard way is not covered');
});

test('final review L1: contentChecks says in the age finding whether every source was re-checked; only then may it be ticked', async () => {
  const { contentChecks } = await import('../src/qc/checks.js');
  const { classOf } = await import('../src/qc/check-classes.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const now = new Date('2026-11-09T12:00:00Z');
  const pkg = { ...base, timeSensitive: true, sources: [{ id: 's1', url: 'https://example.com/news', publisher: 'Example', title: 'News', evidenceId: 'ev1', publishedAt: '2026-10-01T00:00:00Z' }] };
  const fresh = (lastChecked) => contentChecks(pkg, { settings, evidence: [{ id: 'ev1', status: 'ok', last_checked_at: lastChecked, check_note: null }], now }).find((c) => c.id === 'sources.fresh');
  const checked = fresh('2026-11-09T11:00:00Z');
  assert.equal(checked.status, 'fail');
  assert.match(checked.detail, /^Source\(s\) s1 are older than \d+ days\. Every source was re-checked in the last \d+h\.$/);
  assert.equal(classOf(checked).kind, 'taste', 'old news, but re-checked: his own limit, his call');
  const unchecked = fresh('2026-10-20T00:00:00Z');
  assert.equal(unchecked.status, 'fail');
  assert.match(unchecked.detail, /Not re-checked in the last \d+h: s1\.$/);
  assert.equal(classOf(unchecked).kind, 'hard', 'not re-checked: the tick must not hide that');
});
