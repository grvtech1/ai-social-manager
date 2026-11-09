// Wave F – QC override: taste-based fails can be named and bypassed; safety fails are never bypassable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, approve, latestQc, activeApproval, contentDetail } from '../src/content/store.js';
import { addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { parseJson } from '../src/core/util.js';

// ── 1. Pure unit tests: override.js helpers ──────────────────────────────────

const { OVERRIDABLE, validateOverrides, blockingFails, qcCleared, findingOf } = await import('../src/qc/override.js');

// A typed reason says what it was written for (required since 9 Nov): the render, and the finding of its check.
function typedFor(db, versionId, id, reason) {
  const qc = latestQc(db, versionId);
  return { renderId: qc.render_id, overrides: [{ id, reason, finding: findingOf(qc.checks.find((c) => c.id === id)) }] };
}

test('OVERRIDABLE keeps the 10 permitted check ids and is read from the one table (demo.present is honesty, not taste)', async () => {
  // 9 Nov 2026 (QC single tick): OVERRIDABLE is the taste rows of src/qc/check-classes.js, which classifies every check
  // (test/qc-check-classes.test.js); of the checks that can fail, captions.face_clearance is the one new taste id.
  // Security review: a typed reason may name only the ORIGINAL ten that are still taste (critic.story is now hard: L1).
  const { CHECK_CLASSES } = await import('../src/qc/check-classes.js');
  const { TYPED_OVERRIDABLE } = await import('../src/qc/override.js');
  const expected = new Set([
    'hook.matches', 'content.takeaway', 'content.cta',
    'series.length', 'captions.fit', 'slides.fit', 'audio.clipping',
    'critic.loudness', 'critic.broll',
  ]);
  assert.deepEqual([...OVERRIDABLE].sort(), Object.keys(CHECK_CLASSES).filter((id) => ['taste', 'finding'].includes(CHECK_CLASSES[id].kind)).sort());
  assert.deepEqual([...TYPED_OVERRIDABLE].sort(), [...expected].sort(), 'typed reasons: the original ten, less critic.story');
  assert.equal(OVERRIDABLE.has('demo.present'), false, 'a claimed live test with no recording of it is never overridden');
  assert.equal(OVERRIDABLE.has('critic.story'), false, 'a missing script line may carry a claim: hard');
  for (const id of expected) assert.ok(OVERRIDABLE.has(id), `${id} must be overridable`);
});

test('OVERRIDABLE does not include any safety, privacy, rights or platform-rule check ids', () => {
  const mustNeverOverride = [
    'privacy.screen_scan', 'privacy.text', 'assets.rights', 'assets.privacy',
    'claims.sourced', 'claims.rumor', 'claims.conflict',
    'sources.verified',
    'content.no_fake_experience', 'language.hype', 'disclosure.ai',
    'content.placeholders', 'package.valid', 'metadata.limits',
    'video.duration', 'video.present', 'video.format', 'video.faststart', 'video.size',
    'audio.intelligible', 'human.only', 'content.links',
  ];
  for (const id of mustNeverOverride) {
    assert.ok(!OVERRIDABLE.has(id), `${id} must NEVER be overridable`);
  }
  // 9 Nov 2026, the owner's answer: sources.fresh may be accepted ONLY for its "older than N days" finding (his own limit);
  // every other sources.fresh finding stays hard (test/qc-check-classes.test.js tests both branches).
  const fresh = (detail) => ({ id: 'sources.fresh', status: 'fail', detail });
  assert.throws(() => validateOverrides({ render_id: 'r', checks: [fresh('Source(s) s1 (changed) changed or were removed.')] }, [{ id: 'sources.fresh', reason: 'it is fine', accepted: true }]), (err) => err.code === 'validation_failed', 'a changed source is never accepted');
  assert.equal(validateOverrides({ render_id: 'r', checks: [fresh('Source(s) s1 are older than 7 days. Every source was re-checked in the last 24h.')] }, [{ id: 'sources.fresh', reason: 'it is fine', accepted: true }]).length, 1, 'the age finding with the tick');
});

test('validateOverrides: empty array returns empty array', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'fail', label: 'x', group: 'g', detail: '' }] };
  const result = validateOverrides(qc, []);
  assert.deepEqual(result, []);
});

test('validateOverrides: valid entry returns normalised [{id, reason, finding}]', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'fail', label: 'x', group: 'g', detail: '' }] };
  const [one, ...rest] = validateOverrides(qc, [{ id: 'hook.matches', reason: 'Hook tested well on a previous video' }]);
  assert.equal(rest.length, 0);
  assert.equal(one.id, 'hook.matches');
  assert.equal(one.reason, 'Hook tested well on a previous video');
  assert.match(one.finding, /^[0-9a-f]{16}$/, 'bound to the finding it was given for');
});

test('validateOverrides: trims reason whitespace and de-duplicates ids', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'fail' }, { id: 'content.cta', status: 'fail' }] };
  const result = validateOverrides(qc, [
    { id: 'hook.matches', reason: '  good reason  ' },
    { id: 'hook.matches', reason: 'duplicate — ignored' },  // dup
    { id: 'content.cta', reason: 'cta fine' },
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].reason, 'good reason', 'reason is trimmed');
  assert.equal(result[1].id, 'content.cta');
});

test('validateOverrides: throws validation_failed when id is not currently failing', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'pass' }] };
  assert.throws(
    () => validateOverrides(qc, [{ id: 'hook.matches', reason: 'seems fine' }]),
    (err) => err.code === 'validation_failed',
    'must throw validation_failed for a check that did not fail',
  );
});

test('validateOverrides: throws validation_failed when id is not overridable (safety check)', () => {
  const qc = { checks: [{ id: 'claims.sourced', status: 'fail' }] };
  assert.throws(
    () => validateOverrides(qc, [{ id: 'claims.sourced', reason: 'trust me' }]),
    (err) => err.code === 'validation_failed',
    'must throw validation_failed for a non-overridable check',
  );
});

test('validateOverrides: throws validation_failed for reason shorter than 3 chars', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'fail' }] };
  assert.throws(
    () => validateOverrides(qc, [{ id: 'hook.matches', reason: 'ok' }]),
    (err) => err.code === 'validation_failed',
  );
});

test('validateOverrides: throws validation_failed for reason longer than 300 chars', () => {
  const qc = { checks: [{ id: 'hook.matches', status: 'fail' }] };
  const long = 'x'.repeat(301);
  assert.throws(
    () => validateOverrides(qc, [{ id: 'hook.matches', reason: long }]),
    (err) => err.code === 'validation_failed',
  );
});

test('blockingFails: returns ids of fail checks not covered by overrides', () => {
  const qc = { checks: [
    { id: 'hook.matches', status: 'fail' },
    { id: 'content.cta', status: 'fail' },
    { id: 'claims.sourced', status: 'fail' },
  ] };
  const overrides = validateOverrides(qc, [{ id: 'hook.matches', reason: 'tested well' }]);
  const blocking = blockingFails(qc, overrides);
  assert.deepEqual(blocking.sort(), ['claims.sourced', 'content.cta'].sort());
});

test('blockingFails: returns empty array when all fails are covered', () => {
  const qc = { checks: [
    { id: 'hook.matches', status: 'fail' },
    { id: 'content.cta', status: 'fail' },
  ] };
  const overrides = validateOverrides(qc, [
    { id: 'hook.matches', reason: 'tested well' },
    { id: 'content.cta', reason: 'cta is fine' },
  ]);
  assert.deepEqual(blockingFails(qc, overrides), []);
});

test('qcCleared: ok=true when no fails and all warn/manual acknowledged', () => {
  const qc = { checks: [
    { id: 'disclosure.ai', status: 'manual' },
    { id: 'assets.voice', status: 'warn' },
  ] };
  const r = qcCleared(qc, { acknowledged: ['disclosure.ai', 'assets.voice'], overrides: [] });
  assert.ok(r.ok);
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(r.unacknowledged, []);
});

test('qcCleared: ok=false with blocking ids listed when overridable fail not covered', () => {
  const qc = { checks: [
    { id: 'hook.matches', status: 'fail' },
    { id: 'disclosure.ai', status: 'manual' },
  ] };
  const r = qcCleared(qc, { acknowledged: ['disclosure.ai'], overrides: [] });
  assert.ok(!r.ok);
  assert.deepEqual(r.blocking, ['hook.matches']);
  assert.deepEqual(r.unacknowledged, []);
});

test('qcCleared: ok=false with unacknowledged ids when warn not acked', () => {
  const qc = { checks: [
    { id: 'assets.voice', status: 'warn' },
    { id: 'disclosure.ai', status: 'manual' },
  ] };
  const r = qcCleared(qc, { acknowledged: [], overrides: [] });
  assert.ok(!r.ok);
  assert.deepEqual(r.blocking, []);
  const unacked = r.unacknowledged.sort();
  assert.deepEqual(unacked, ['assets.voice', 'disclosure.ai'].sort());
});

test('qcCleared: null qc returns ok=false', () => {
  const r = qcCleared(null, {});
  assert.ok(!r.ok);
});

// ── 2. Integration: approve() with overrides ─────────────────────────────────

test('approve() succeeds when all failing checks are overridable and have valid override reasons', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Hook test', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [
      { id: 'hook.matches', status: 'fail', label: 'Hook matches angle', group: 'Style', detail: 'No match found' },
      { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', group: 'Platform', detail: 'Check settings' },
    ],
  });
  const approval = await approve(db, item.id, { reviewer: 'owner',
    versionId: ver.id,
    acknowledged: ['disclosure.ai'],
    ...typedFor(db, ver.id, 'hook.matches', 'Best-performing hook in our last 5 videos'),
  });
  assert.ok(approval.id, 'approval row created');
  assert.equal(approval.decision, 'approved');
});

test('approve() throws conflict when a non-overridable check fails (no override possible)', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Bad claims', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [
      { id: 'claims.sourced', status: 'fail', label: 'Claims sourced', group: 'Sources', detail: 'Unsourced claim' },
    ],
  });
  await assert.rejects(
    approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [] }),
    (err) => err.code === 'conflict' && /claims\.sourced/.test(err.message),
    'must throw conflict naming the blocking check',
  );
});

test('approve() throws conflict when overridable fail has no override provided', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Missing override', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [{ id: 'hook.matches', status: 'fail', label: 'Hook matches', group: 'Style', detail: 'x' }],
  });
  await assert.rejects(
    approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: [], overrides: [] }),
    (err) => err.code === 'conflict',
    'must reject when overridable fail is not covered',
  );
});

test('approve() stores overrides_json in the approvals row', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Store check', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [
      { id: 'hook.matches', status: 'fail', label: 'x', group: 'g', detail: 'x' },
      { id: 'disclosure.ai', status: 'manual', label: 'y', group: 'g', detail: 'y' },
    ],
  });
  const approval = await approve(db, item.id, { reviewer: 'owner',
    versionId: ver.id,
    acknowledged: ['disclosure.ai'],
    ...typedFor(db, ver.id, 'hook.matches', 'Works for this audience'),
  });
  const row = db.get('SELECT overrides_json FROM approvals WHERE id = ?', approval.id);
  const stored = parseJson(row.overrides_json, []);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, 'hook.matches');
  assert.equal(stored[0].reason, 'Works for this audience');
});

test('approve() emits qc.override audit event when overrides are used', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Audit check', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [
      { id: 'critic.broll', status: 'fail', label: 'B-roll', group: 'Critic', detail: 'x' },
      { id: 'disclosure.ai', status: 'manual', label: 'y', group: 'g', detail: 'y' },
    ],
  });
  await approve(db, item.id, { reviewer: 'owner',
    versionId: ver.id,
    acknowledged: ['disclosure.ai'],
    ...typedFor(db, ver.id, 'critic.broll', 'B-roll complements the narration here'),
  });
  const auditRow = db.get("SELECT * FROM audit_log WHERE action = 'qc.override' AND target = ? ORDER BY at DESC LIMIT 1", item.id);
  assert.ok(auditRow, 'qc.override audit event must be written');
  const detail = parseJson(auditRow.details_json, {});
  assert.deepEqual(detail.checks, ['critic.broll'], 'only the ids are in the audit log (not reasons)');
});

test('approve() backward-compatible: no overrides param still works for a clean QC', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Clean QC', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'warn',
    checks: [{ id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: 'x' }],
  });
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'] });
  assert.equal(a.decision, 'approved');
  const row = db.get('SELECT overrides_json FROM approvals WHERE id = ?', a.id);
  assert.deepEqual(parseJson(row.overrides_json, []), [], 'overrides_json is empty array when no overrides');
});

test('contentDetail decodes overrides from approval rows', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Detail decode', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, ver.id, {
    qcResult: 'fail',
    checks: [
      { id: 'hook.matches', status: 'fail', label: 'x', group: 'g', detail: 'x' },
      { id: 'disclosure.ai', status: 'manual', label: 'y', group: 'g', detail: 'y' },
    ],
  });
  await approve(db, item.id, { reviewer: 'owner',
    versionId: ver.id,
    acknowledged: ['disclosure.ai'],
    ...typedFor(db, ver.id, 'hook.matches', 'Good from analytics'),
  });
  const detail = contentDetail(db, item.id);
  const approvalRow = detail.approvals.find((a) => a.decision === 'approved' && !a.revoked_at);
  assert.ok(approvalRow, 'approval present in detail');
  assert.ok(Array.isArray(approvalRow.overrides), 'overrides is decoded as array');
  assert.equal(approvalRow.overrides.length, 1);
  assert.equal(approvalRow.overrides[0].id, 'hook.matches');
});

// ── 3. Telegram stays strictly no-phone for any QC fail ──────────────────────
// The strictness lives in sendReview (L81: qc.result==='fail' → don't send) and in the
// approve callback (L287: re-checks phoneApprovable before acting). We pin both by
// inspecting the source; the approval path via overrides must NOT touch these guards.

test('Telegram sendReview source still gates on qc.result===fail (never sends an approve button when QC fails)', () => {
  const src = fs.readFileSync(new URL('../src/notify/telegram.js', import.meta.url), 'utf8');
  // The sendReview function at ~L81 must keep the qc.result==='fail' early-return intact.
  assert.ok(
    src.includes("d.qc.result === 'fail'"),
    'telegram.js sendReview must still gate on d.qc.result === fail — overrides must not weaken this',
  );
});

test('Telegram handleCallback: approve action calls reviewCaption().phoneApprovable before acting', () => {
  const src = fs.readFileSync(new URL('../src/notify/telegram.js', import.meta.url), 'utf8');
  // The callback at ~L287 must still check phoneApprovable before attempting approval.
  assert.ok(
    src.includes('phoneApprovable'),
    'telegram.js callback must still check phoneApprovable',
  );
  // And must not pass overrides to approve(): Telegram one-tap never overrides QC.
  const approveCallIdx = src.indexOf("approve(db, row.content_id");
  assert.ok(approveCallIdx !== -1, 'telegram.js must still call approve()');
  const approveCallSnippet = src.slice(approveCallIdx, approveCallIdx + 200);
  assert.ok(
    !approveCallSnippet.includes('overrides'),
    'telegram.js approve() call must NOT pass overrides — one-tap approve is always strict',
  );
});

// ── 4. Auto mode stays strictly no-auto for any QC fail ──────────────────────

test('Auto mode never approves a QC with a red check, even one he could override by hand', async () => {
  const { maybeAutoApprove } = await import('../src/jobs/handlers.js');
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const settings = settingsFor(db, { publishing: { mode: 'auto', auto: { enabled: true, allowedSeries: [item.series], preAcknowledged: [], minEvidenceScore: 0 } } });
  const version = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES ('rnd_auto', ?, ?, 'succeeded', '', '', 30, 'upload', '{}', datetime('now'))", item.id, version.id);
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES ('qc_auto', ?, ?, 'rnd_auto', 'fail', ?, datetime('now'))", item.id, version.id, JSON.stringify([{ id: 'hook.matches', status: 'fail' }]));
  const r = await maybeAutoApprove({ db, settings, contentId: item.id, log: () => {} });
  assert.equal(r.autoApproved, false);
  assert.ok(r.reasons.includes('QC has failures'), `the QC gate itself refuses: ${r.reasons.join('; ')}`);
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id = ?', item.id).approved_version_id, null);
});

// ── 5. Privacy: overrides_json / .overrides must not reach syncLedger ────────

test('syncLedger SELECT does not read overrides_json column', async () => {
  const ledgerSrc = fs.readFileSync(
    new URL('../src/learning/ledger.js', import.meta.url),
    'utf8',
  );
  // syncLedger SELECTs from approvals — check it does not include overrides_json
  const selectMatch = ledgerSrc.match(/SELECT[^;]+FROM approvals[^;]+/s);
  assert.ok(selectMatch, 'ledger.js must have a SELECT from approvals');
  assert.ok(
    !selectMatch[0].includes('overrides_json'),
    'syncLedger must NOT select overrides_json — override reasons are private and must never reach the learning system',
  );
  assert.ok(
    !selectMatch[0].includes('.overrides'),
    'syncLedger must NOT access .overrides',
  );
});

test('privacy grep: overrides_json is only read in the allowed files', () => {
  // Allowed: store.js, override.js, the gates (export.js, publisher.js, api-content.js), studio.js
  const ALLOWED = new Set([
    'src/content/store.js',
    'src/qc/override.js',
    'src/publishing/export.js',
    'src/publishing/publisher.js',
    'src/web/api-content.js',
    'src/db/migrations.js',   // DDL definition only — not code that reads the column
    'public/js/views/studio.js',
  ]);
  const root = new URL('..', import.meta.url);
  const rootPath = fileURLToPath(root);
  const check = (dir) => {
    for (const entry of fs.readdirSync(path.join(rootPath, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (['node_modules', '.git', 'test', 'data', 'docs', 'knowledge'].includes(entry.name)) continue;
        check(path.join(dir, entry.name));
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
        const rel = path.join(dir, entry.name).replace(/\\/g, '/');
        const src = fs.readFileSync(path.join(rootPath, rel), 'utf8');
        if (src.includes('overrides_json') || (src.includes('.overrides') && !src.includes('// allowed'))) {
          assert.ok(ALLOWED.has(rel), `overrides_json / .overrides found in disallowed file: ${rel}`);
        }
      }
    }
  };
  check('src');
  check('public');
});

// ── 6. Text fixes: Telegram "approve on the PC" wording ──────────────────────

test('messages.js pcNote says "approve in the app (on the laptop or in the phone\'s browser)"', () => {
  const src = fs.readFileSync(
    new URL('../src/notify/messages.js', import.meta.url),
    'utf8',
  );
  assert.ok(
    src.includes("approve in the app (on the laptop or in the phone's browser)"),
    'pcNote must say "approve in the app (on the laptop or in the phone\'s browser)" not "approve on the PC"',
  );
  assert.ok(
    !src.includes('approve on the PC'),
    'old wording "approve on the PC" must be removed from messages.js',
  );
});

test('telegram.js callback "approve on the PC" is replaced with new wording', () => {
  const src = fs.readFileSync(
    new URL('../src/notify/telegram.js', import.meta.url),
    'utf8',
  );
  assert.ok(
    src.includes("approve in the app (on the laptop or in the phone's browser)"),
    'telegram.js must use the new wording',
  );
  assert.ok(
    !src.includes('approve on the PC'),
    'old wording must be removed from telegram.js',
  );
});

// ── 7. disclosure.ai fix text includes where the standing decision lives ──────

test('disclosure.ai manual branch fix text points to "Standing decision" in Setup → Publishing', async () => {
  const { contentChecks } = await import('../src/qc/checks.js');
  const { packageFromIdea: pfid } = await import('../src/scripting/template.js');
  const { getIdea: gi } = await import('../src/research/ideas.js');
  const db = freshDb();
  const settings = settingsFor(db);
  // Make sure acceptStandardAiDisclosure is off (default).
  assert.ok(!settings.review?.acceptStandardAiDisclosure, 'acceptStandardAiDisclosure must be off by default');
  // Use an idea that produces a synthetic voice disclosure but no AI images (standard case).
  const pkg = pfid(gi('token-basics'), settings);
  // Force syntheticVoice=true, no AI images/sponsor/presenter/video (the standard case).
  const testPkg = {
    ...pkg,
    disclosures: { ...pkg.disclosures, syntheticVoice: true, aiGeneratedVisuals: false, sponsorship: null, syntheticPresenter: false, syntheticVideo: false },
    platforms: {
      ...pkg.platforms,
      instagram: { ...pkg.platforms.instagram, isAiGenerated: true },
      youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: false },
    },
  };
  const checks = contentChecks(testPkg, { settings });
  const aiDisc = checks.find((c) => c.id === 'disclosure.ai');
  assert.ok(aiDisc, 'disclosure.ai check must be present');
  assert.equal(aiDisc.status, 'manual', 'must be manual when acceptStandardAiDisclosure is off');
  assert.ok(
    aiDisc.fix && aiDisc.fix.includes('Standing decision'),
    `fix text must mention "Standing decision"; got: ${aiDisc.fix}`,
  );
  assert.ok(
    aiDisc.fix && aiDisc.fix.includes('Setup'),
    `fix text must mention "Setup"; got: ${aiDisc.fix}`,
  );
});

test('a stored override for a check outside the allowlist never covers its fail at any gate', async () => {
  const { qcCleared, blockingFails } = await import('../src/qc/override.js');
  const qc = { checks: [{ id: 'privacy.media', status: 'fail' }, { id: 'hook.matches', status: 'fail' }] };
  // As if written straight into the database: the hook one is real, the privacy one has the same shape.
  const [hook] = validateOverrides(qc, [{ id: 'hook.matches', reason: 'my opener works' }]);
  const stored = [{ id: 'privacy.media', reason: 'written straight into the database', finding: hook.finding }, hook];
  assert.deepEqual(blockingFails(qc, stored), ['privacy.media']);
  assert.equal(qcCleared(qc, { overrides: stored }).ok, false);
});

test('security review fixes: an unexplained fail blocks, reasons must be real text, an override covers its own finding only', async () => {
  const { UNEXPLAINED_FAIL } = await import('../src/qc/override.js');
  // A report marked failed with no failing check in it (an old, restored or edited row) blocks at every gate.
  const odd = { result: 'fail', checks: [{ id: 'hook.formula', status: 'warn' }] };
  assert.deepEqual(blockingFails(odd, []), [UNEXPLAINED_FAIL]);
  assert.equal(qcCleared(odd, { acknowledged: ['hook.formula'] }).ok, false);
  // Reasons: text only, three letters or digits, control and invisible characters do not count.
  const qc = { result: 'fail', checks: [{ id: 'hook.matches', status: 'fail', detail: 'Scene 1 narration does not start with the recommended hook.' }] };
  for (const reason of [{}, 123, true, '​​​', '⁠a⁠b', '!!!']) {
    assert.throws(() => validateOverrides(qc, [{ id: 'hook.matches', reason }]), (e) => e.code === 'validation_failed', `refused: ${JSON.stringify(reason)}`);
  }
  assert.throws(() => validateOverrides(qc, [{ id: { toString: 1 }, reason: 'meri opener line' }]), (e) => e.code === 'validation_failed');
  const [ok] = validateOverrides(qc, [{ id: 'hook.matches', reason: 'मेरा opener बेहतर है' }]);
  assert.equal(ok.reason, 'मेरा opener बेहतर है', 'Devanagari counts as letters');
  // The same check failing another way is a new finding: the old override does not cover it.
  assert.deepEqual(blockingFails(qc, [ok]), []);
  const worse = { result: 'fail', checks: [{ id: 'hook.matches', status: 'fail', detail: 'Scene 1 is not the hook at all.' }] };
  assert.deepEqual(blockingFails(worse, [ok]), ['hook.matches']);
  // An override with no finding (whatever wrote it) covers nothing.
  assert.deepEqual(blockingFails(qc, [{ id: 'hook.matches', reason: 'x y z' }]), ['hook.matches']);
});
