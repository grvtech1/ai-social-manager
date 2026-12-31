// Owner's answer (9 Nov): privacy.media (the most common blocker) gets its OWN explicit confirmation, separate from the one
// tick: "I looked at the flagged moments and nothing private is shown", one box per flagged screen, bound to the render and
// the finding (a re-render or a changed finding asks again), owner-only, audited (qc.privacy_confirm), recorded on the video.
// The class 'owner_review' is hard for the tick and satisfiable only by this confirmation; every other hard check stays
// unsatisfiable. Dependency-free (the throw-away DB of test/helpers.js; no ffmpeg, no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, latestQc, activeApproval } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { classOf, checkClass, CHECK_CLASSES } from '../src/qc/check-classes.js';
import { acceptAll, findingOf, validateOverrides, blockingFails, qcCleared, privacyState } from '../src/qc/override.js';
import { privacyGroups, confirmPrivacy, STALE_PRIVACY } from '../src/qc/privacy-confirm.js';

const HARD = { id: 'facts.pack', status: 'fail', label: 'Only fact-pack facts', group: 'Accuracy', detail: 's2: "550" is in no confirmed fact' };
const TASTE = { id: 'hook.matches', status: 'fail', label: 'Hook opens the video', group: 'Craft', detail: 'Scene 1 narration does not start with the recommended hook.' };
const privacyCheck = (names) => ({ id: 'privacy.media', status: 'fail', label: 'Screens show no private information', group: 'Privacy', detail: `Not yet privacy-checked: ${names.join(', ')}.`, fix: 'Open each one and look.' });

// ── 1. the table ─────────────────────────────────────────────────────────────
test('privacy.media is the one owner_review row: not taste, hard for the tick, satisfiable only by the screen confirmation', () => {
  assert.equal(checkClass('privacy.media').kind, 'owner_review');
  assert.equal(classOf(privacyCheck(['a.png'])).kind, 'owner_review');
  assert.deepEqual(Object.entries(CHECK_CLASSES).filter(([, c]) => c.kind === 'owner_review').map(([id]) => id), ['privacy.media']);
});

// ── 2. pure: the confirmation and the one validation path ─────────────────────
const qcOf = (checks, renderId = 'rnd_1') => ({ id: 'qc_1', render_id: renderId, result: 'fail', checks });
const GROUPS = [{ key: 'ast_a', name: 'scene2-screen.mp4' }, { key: 'ast_b', name: 'scene3-screen.png' }];
const P = privacyCheck(['scene2-screen.mp4', 'scene3-screen.png']);
const confirmOf = (qc, check = P, groups = GROUPS) => ({ renderId: qc.render_id, finding: findingOf(check), groups: groups.map((g) => g.key) });
const AT = new Date('2026-11-09T13:10:00Z');

test('confirmPrivacy: every flagged screen confirmed -> one privacy.media entry, bound to the finding, with a reason written for him', () => {
  const qc = qcOf([P]);
  const [e, ...rest] = confirmPrivacy(qc, confirmOf(qc), { groups: GROUPS, at: AT, timeZone: 'Asia/Kolkata' });
  assert.equal(rest.length, 0);
  assert.equal(e.id, 'privacy.media');
  assert.equal(e.confirmed, true);
  assert.equal(e.finding, findingOf(P));
  assert.equal(e.reason, 'Owner looked at the flagged moments and nothing private is shown: scene2-screen.mp4, scene3-screen.png (9 Nov 2026, 18:40)');
  const norm = validateOverrides(qc, [e]);
  assert.equal(norm[0].confirmed, true);
  assert.deepEqual(blockingFails(qc, norm), []);
  for (const v of [null, undefined, false]) assert.deepEqual(confirmPrivacy(qc, v, { groups: GROUPS }), []);
});

test('confirmPrivacy: malformed bodies are 422 (wrong types, extra keys such as another check id, duplicates, a screen left out)', () => {
  const qc = qcOf([P]);
  const good = confirmOf(qc);
  for (const bad of ['yes', 1, [], {}, { ...good, renderId: 7 }, { ...good, finding: { $ne: '' } }, { ...good, groups: 'ast_a' }, { ...good, groups: [] },
    { ...good, groups: [1] }, { ...good, id: 'facts.pack' }, { ...good, checks: [{ id: 'facts.pack' }] }, { ...good, groups: ['ast_a', 'ast_a', 'ast_b'] },
    { ...good, groups: ['ast_a'] }, { ...good, groups: Array.from({ length: 51 }, (_, i) => `x${i}`) }]) {
    assert.throws(() => confirmPrivacy(qc, bad, { groups: GROUPS }), (err) => err.code === 'validation_failed', JSON.stringify(bad)?.slice(0, 90));
  }
});

test('confirmPrivacy: stale is 409: another render (a re-render or another video), a changed finding, a screen not flagged now, no privacy fail', () => {
  const qc = qcOf([P]);
  const stale = (fn) => assert.throws(fn, (err) => err.code === 'conflict' && err.message.startsWith(STALE_PRIVACY));
  stale(() => confirmPrivacy(qc, { ...confirmOf(qc), renderId: 'rnd_other' }, { groups: GROUPS }));
  stale(() => confirmPrivacy(qcOf([privacyCheck(['scene2-screen.mp4', 'scene3-screen.png', 'new.png'])]), confirmOf(qc), { groups: GROUPS }));
  stale(() => confirmPrivacy(qc, { ...confirmOf(qc), groups: ['ast_a', 'ast_x'] }, { groups: GROUPS }));
  stale(() => confirmPrivacy(qcOf([TASTE]), confirmOf(qc), { groups: GROUPS }));
  stale(() => confirmPrivacy(qc, { ...confirmOf(qc), finding: findingOf(HARD) }, { groups: GROUPS }), 'the finding of another check');
});

test('only the confirmation covers privacy.media; it covers nothing else; the tick and a typed reason never cover it', () => {
  const qc = qcOf([P, TASTE, HARD]);
  const confirmed = { id: 'privacy.media', reason: 'Owner looked at the screens', finding: findingOf(P), confirmed: true };
  // a stored (or forged) confirmation for another check covers nothing
  const forged = [{ id: 'facts.pack', reason: 'x looked', finding: findingOf(HARD), confirmed: true }, { id: 'hook.matches', reason: 'x looked', finding: findingOf(TASTE), confirmed: true }];
  assert.deepEqual(blockingFails(qc, [confirmed, ...forged]).sort(), ['facts.pack', 'hook.matches']);
  // validateOverrides refuses a confirmation for a non owner_review check, and a tick or reason for privacy.media
  assert.throws(() => validateOverrides(qc, [forged[0]]), (err) => err.code === 'validation_failed');
  assert.throws(() => validateOverrides(qc, [forged[1]]), (err) => err.code === 'validation_failed');
  assert.throws(() => validateOverrides(qc, [{ id: 'privacy.media', reason: 'Checked them', finding: findingOf(P), accepted: true }]), (err) => err.code === 'validation_failed');
  assert.throws(() => validateOverrides(qc, [{ id: 'privacy.media', reason: 'Checked them' }]), (err) => err.code === 'validation_failed');
  assert.throws(() => validateOverrides(qcOf([P]), acceptAll(qcOf([P]), { renderId: 'rnd_1', checks: [{ id: 'privacy.media', finding: findingOf(P) }] })), (err) => err.code === 'validation_failed', 'the tick never covers privacy.media');
  // a tick entry stored for privacy.media covers nothing
  assert.deepEqual(blockingFails(qcOf([P]), [{ id: 'privacy.media', reason: 'r', finding: findingOf(P), accepted: true }]), ['privacy.media']);
  assert.equal(qcCleared(qcOf([P]), { overrides: [confirmed] }).ok, true);
});

// ── 3. the evidence: which screens, where in the video, what the scan found ───
function screenAsset(db, contentId, { kind = 'screen_recording', name, checked = false }) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}-${name}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, content_id, original_name, privacy_checked, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', ?, ?, ?, ?)", id, kind, file, id, contentId, name, checked ? 1 : 0, nowIso()); // other bytes per file
  return id;
}

async function videoWithScreens({ also = [] } = {}) {
  const db = freshDb('privacy-confirm');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Screens', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const recId = screenAsset(db, item.id, { name: 'scene2-screen.mp4' });
  const shotId = screenAsset(db, item.id, { kind: 'screenshot', name: 'scene3-screen.png' });
  const okId = screenAsset(db, item.id, { kind: 'screenshot', name: 'done.png', checked: true });
  const media = (assetId) => ({ type: 'media', assetId, label: 'Real screen recording' });
  const scenes = base.scenes.map((s, i) => (i === 1 ? { ...s, visual: media(recId) } : i === 2 ? { ...s, visual: media(shotId) } : s));
  const ver = addVersion(db, item.id, { ...base, scenes }, { createdBy: 'template' });
  const names = ['scene2-screen.mp4', 'scene3-screen.png'];
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [privacyCheck(names), ...also] });
  const verScenes = ver.package.scenes;
  const timings = { scenes: verScenes.map((s, i) => ({ sceneId: s.id, start: i * 5, end: i * 5 + 5 })), screen: [{ assetId: recId, name: 'scene2-screen.mp4', status: 'done', blurred: 2, kept: 1, kinds: { email: 2 } }] };
  const assets = [{ kind: 'screen_recording', name: 'scene2-screen.mp4', assetId: recId, privacy_checked: false }, { kind: 'screenshot', name: 'scene3-screen.png', assetId: shotId, privacy_checked: false }, { kind: 'screenshot', name: 'done.png', assetId: okId, privacy_checked: true }];
  db.run('UPDATE renders SET timings_json = ?, assets_json = ? WHERE id = ?', JSON.stringify(timings), JSON.stringify(assets), renderId);
  return { db, item, ver, renderId, recId, shotId, qc: latestQc(db, ver.id), render: db.get('SELECT * FROM renders WHERE id = ?', renderId) };
}

test('privacyGroups: the unchecked screens of this render, where each plays in the video, and what the scan found, in plain words', async () => {
  const { db, ver, render, recId, shotId } = await videoWithScreens();
  const groups = privacyGroups(db, render, ver.package);
  assert.deepEqual(groups.map((g) => g.key), [recId, shotId]);
  assert.deepEqual(groups[0].moments, [{ start: 5, end: 10 }]);
  assert.deepEqual(groups[1].moments, [{ start: 10, end: 15 }]);
  assert.equal(groups[0].kind, 'screen recording');
  assert.equal(groups[1].kind, 'screenshot');
  assert.match(groups[0].scan, /2 private details were found and blurred \(email\); 1 was kept as not private/);
  assert.match(groups[1].scan, /look for names, emails, tokens, tabs and notifications/i);
  assert.ok(!groups.some((g) => g.name === 'done.png'), 'a screen he already checked is not asked again');
});

// ── 4. approve(): stored, audited, owner-only, stale ─────────────────────────
const confirmFor = (db, qc, render, pkg) => ({ renderId: qc.render_id, finding: findingOf(qc.checks.find((c) => c.id === 'privacy.media')), groups: privacyGroups(db, render, pkg).map((g) => g.key) });

test('approve() with the screen confirmation: approved, stored as confirmed, one qc.privacy_confirm audit row (version, render, video, finding, screens, device)', async () => {
  const { db, item, ver, renderId, qc, render, recId, shotId } = await videoWithScreens();
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'], privacy: confirmFor(db, qc, render, ver.package), device: 'phone', timeZone: 'Asia/Kolkata' });
  const [o] = parseJson(a.overrides_json, []);
  assert.equal(o.id, 'privacy.media');
  assert.equal(o.confirmed, true);
  const rows = db.all("SELECT action, details_json FROM audit_log WHERE action IN ('qc.privacy_confirm', 'qc.accept', 'qc.override')");
  assert.deepEqual(rows.map((r) => r.action), ['qc.privacy_confirm']);
  const d = JSON.parse(rows[0].details_json);
  assert.equal(d.versionId, ver.id);
  assert.equal(d.renderId, renderId);
  assert.match(d.video, /^[0-9a-f]{64}$/);
  assert.equal(d.finding, findingOf(qc.checks.find((c) => c.id === 'privacy.media')));
  assert.deepEqual(d.screens, [recId, shotId]);
  assert.equal(d.device, 'phone');
  assert.ok(!rows[0].details_json.includes('Owner looked'), 'the reason text stays in the approval row');
  const st = privacyState(db.all('SELECT * FROM approvals WHERE content_id = ? ORDER BY created_at DESC', item.id).map((r) => ({ ...r, overrides: parseJson(r.overrides_json, []) })), { versionId: ver.id, renderId, qc });
  assert.ok(st.checked?.at, 'recorded on the video');
});

test('only his own approval may carry the screen confirmation (Telegram, auto-rules, a job: refused)', async () => {
  for (const reviewer of ['telegram', 'auto-rules', 'worker']) {
    const { db, item, ver, qc, render } = await videoWithScreens();
    await assert.rejects(approve(db, item.id, { reviewer, versionId: ver.id, acknowledged: ['disclosure.ai'], privacy: confirmFor(db, qc, render, ver.package) }), (err) => err.code === 'validation_failed', reviewer);
    assert.equal(activeApproval(db, item.id) ?? null, null);
  }
});

test('the confirmation does not clear another hard check, and a re-render makes it stale', async () => {
  const { db, item, ver, qc, render } = await videoWithScreens({ also: [HARD] });
  await assert.rejects(approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'], privacy: confirmFor(db, qc, render, ver.package) }), (err) => err.code === 'conflict' && /facts\.pack/.test(err.message));
  const two = await videoWithScreens();
  const old = confirmFor(two.db, two.qc, two.render, two.ver.package);
  await fakeRenderAndQc(two.db, two.item.id, two.ver.id, { qcResult: 'fail', checks: [privacyCheck(['scene2-screen.mp4', 'scene3-screen.png'])] });
  await assert.rejects(approve(two.db, two.item.id, { reviewer: 'owner', versionId: two.ver.id, acknowledged: ['disclosure.ai'], privacy: old }), (err) => err.code === 'conflict' && err.message.startsWith(STALE_PRIVACY));
});

test('a confirmation given for another video is refused (its render is not this one)', async () => {
  const one = await videoWithScreens();
  const other = await videoWithScreens();
  const theirs = confirmFor(other.db, other.qc, other.render, other.ver.package);
  await assert.rejects(approve(one.db, one.item.id, { reviewer: 'owner', versionId: one.ver.id, acknowledged: ['disclosure.ai'], privacy: theirs }), (err) => err.code === 'conflict');
});

// ── 5. final review L3: a flagged screen that cannot be shown cannot be confirmed ──
test('a flagged screen with no asset id and no name is kept as unusable, and the confirmation is refused (409, plain words)', async () => {
  const { db, ver, render, qc } = await videoWithScreens();
  const assets = [...parseJson(render.assets_json, []), { kind: 'screenshot', privacy_checked: false }];
  const broken = { ...render, assets_json: JSON.stringify(assets) };
  const groups = privacyGroups(db, broken, ver.package);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.filter((g) => g.unusable).map((g) => g.key), ['']);
  const p = qc.checks.find((c) => c.id === 'privacy.media');
  const body = { renderId: qc.render_id, finding: findingOf(p), groups: groups.filter((g) => !g.unusable).map((g) => g.key) };
  assert.throws(() => confirmPrivacy(qc, body, { groups }), (err) => err.code === 'conflict' && /cannot be shown/.test(err.message) && !err.message.startsWith(STALE_PRIVACY));
  assert.throws(() => confirmPrivacy(qc, { ...body, groups: [...body.groups, ''] }, { groups }), (err) => ['conflict', 'validation_failed'].includes(err.code), 'naming the unusable screen does not help');
});
