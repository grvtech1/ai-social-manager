// Content items, immutable versions and version-bound approvals.
import { withDelivery } from './delivery.js';
import fs from 'node:fs';
import { canonicalJson, newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { transition } from './states.js';
import { validatePackage } from './package-schema.js';
import { settleApproval } from './plan-approval.js';
import { withCreatorReview } from '../qc/creator-review.js';
import { withCurrentHumanPolicy } from '../qc/human-policy.js';
import { TYPED_OVERRIDABLE, UNEXPLAINED_FAIL, validateOverrides, blockingFails, acceptAll, isTasteCheck, isOwnerReviewCheck } from '../qc/override.js';
import { privacyGroups, confirmPrivacy } from '../qc/privacy-confirm.js';
import { CREATOR_ONLY_CHECK_IDS } from '../qc/check-classes.js';
import { getSettings } from '../core/settings.js';
import { chosenCoverSha } from '../media/cover-choice.js';
import { holdMaybeLive, manualCheckState } from '../publishing/post-check.js';
import { noteWithCarry, planEffectsCarry, saveEffectsCarry } from '../moves/carry-store.js';
import { flagPackage } from './hook-answer.js';
import { screenHold } from './screen-hold.js';
import { askAboutEdits } from './waiting-edit.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';

export function packageHash(pkg) {
  return sha256(canonicalJson(pkg));
}

export function createContentItem(db, { topicId = null, slotId = null, title, series, pillar, language = 'en', platforms = ['youtube', 'instagram'], sample = false, sampleLabel = null, state = 'idea' }) {
  const id = newId('cnt');
  const now = nowIso();
  db.run(
    `INSERT INTO content_items (id, topic_id, slot_id, title, series, pillar, language, state, target_platforms_json, sample, sample_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, topicId, slotId, title, series, pillar, language, state, JSON.stringify(platforms), sample ? 1 : 0, sampleLabel, now, now
  );
  db.run('INSERT INTO state_transitions (content_id, from_state, to_state, reason, actor, at) VALUES (?, NULL, ?, ?, ?, ?)', id, state, 'created', 'system', now);
  return getItem(db, id);
}

export function getItem(db, id) {
  const row = db.get('SELECT * FROM content_items WHERE id = ?', id);
  if (!row) throw notFound('Content item');
  return { ...row, targetPlatforms: parseJson(row.target_platforms_json, []) };
}

const UNREADABLE = Symbol('unreadable');

export function getVersion(db, versionId) {
  const row = db.get('SELECT * FROM content_versions WHERE id = ?', versionId);
  if (!row) throw notFound('Content version');
  // A row the app wrote is always whole JSON; one edited by hand may not be: say so plainly, never a parser error.
  const pkg = parseJson(row.package_json, UNREADABLE);
  if (pkg === UNREADABLE || !pkg || typeof pkg !== 'object') throw conflict('This version of the script cannot be read (its saved copy is damaged)', 'Open the script and save it again: that makes a new, readable version.');
  return { ...row, package: pkg };
}

export function currentVersion(db, contentId) {
  const item = getItem(db, contentId);
  return item.current_version_id ? getVersion(db, item.current_version_id) : null;
}

/** Scenes and hooks are the shape flagPackage reads (a scene or a hook is an object, hooks may be absent): anything else goes to validation as it is (flagging and delivery both read scenes). */
const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const wholeShape = (pkg) => pkg.scenes.every(isObject) && (pkg.hooks === undefined || (Array.isArray(pkg.hooks) && pkg.hooks.every(isObject)));

/** The package of the version a new one follows, read only when the new one carries an approval. */
function approvedBefore(db, item, next) {
  if (!next.fullAi || !next.storyboard?.approvedAt) return null;
  return parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', item.current_version_id)?.package_json, null);
}

/**
 * Store a new immutable version. Any active approval is revoked, scheduled posts for older
 * versions are cancelled and the item returns to 'scripted' so it must be rendered, checked
 * and reviewed again — material edits after approval always need a new review.
 */
export function addVersion(db, contentId, pkg, { createdBy, note = null, actor = 'system', restoredFrom = null }) {
  // Every version carries how to say each line (teleprompter): yours where it still fits, else a first version.
  // A hook he chose whose answer an edit removed is flagged payoff_deleted (never changed for him): src/content/hook-answer.js.
  const check = validatePackage(Array.isArray(pkg?.scenes) && wholeShape(pkg) ? withDelivery(flagPackage(pkg)) : pkg);
  if (!check.ok) throw invalid('The content package is invalid', check.issues);
  return db.tx(() => {
    const item = getItem(db, contentId);
    const value = settleApproval(approvedBefore(db, item, check.value), check.value);
    const inFlight = db.get("SELECT platform, state FROM posts WHERE content_id = ? AND state IN ('uploading', 'needs_reconciliation', 'scheduled_remote', 'processing_remote')", contentId);
    if (inFlight) {
      throw conflict(
        `Cannot edit while a ${inFlight.platform} post is ${inFlight.state.replace(/_/g, ' ')}`,
        inFlight.state === 'scheduled_remote' ? 'The old version is already scheduled on YouTube: unschedule it in YouTube Studio, then use Check platform on the Publishing page.' : 'Wait for publishing or reconciliation to finish (Publishing page).'
      );
    }
    const last = db.get('SELECT MAX(version_no) AS n FROM content_versions WHERE content_id = ?', contentId);
    const versionNo = (last?.n ?? 0) + 1;
    const id = newId('ver');
    const hash = packageHash(value);
    const now = nowIso();
    // The effects of the version it follows (or of the one it restores) go with it: see moves/carry-store.js.
    const carry = planEffectsCarry(db, { contentId, previousId: item.current_version_id, restoredFromId: restoredFrom, nextPackage: value, createdBy });
    db.run(
      'INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, change_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, contentId, versionNo, JSON.stringify(value), hash, createdBy, noteWithCarry(note, carry), now
    );
    db.run('UPDATE content_items SET current_version_id = ?, title = ?, updated_at = ? WHERE id = ?', id, value.topic.title, now, contentId);

    const hadApproval = Boolean(item.approved_version_id);
    if (hadApproval) {
      db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = ? WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", now, `superseded by v${versionNo}`, contentId);
      db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', contentId);
      holdMaybeLive(db, contentId, ['pending', 'scheduled', 'missed']);
      db.run("UPDATE posts SET state = 'cancelled', last_error = ?, updated_at = ? WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", `Cancelled: content edited (v${versionNo}) after approval`, now, contentId);
    }
    if (['idea', 'researched', 'scripted', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'rejected', 'expired'].includes(item.state)) {
      const reason = hadApproval ? `Edited after approval (v${versionNo}) — new review required` : note ?? `Version ${versionNo} created`;
      transition(db, contentId, 'scripted', { reason, actor });
    }
    saveEffectsCarry(db, carry, { contentId, versionId: id, actor });
    db.audit(actor, 'content.version', contentId, { versionNo, createdBy, hash });
    return getVersion(db, id);
  });
}

export function listContent(db, { state = null, limit = 200 } = {}) {
  const rows = state
    ? db.all('SELECT * FROM content_items WHERE state = ? ORDER BY updated_at DESC LIMIT ?', state, limit)
    : db.all("SELECT * FROM content_items WHERE state != 'cancelled' ORDER BY updated_at DESC LIMIT ?", limit);
  return rows.map((r) => ({ ...r, targetPlatforms: parseJson(r.target_platforms_json, []) }));
}

/** All render statuses that are temporary preview artefacts — never the video's canonical render. */
export const PREVIEW_STATUSES = Object.freeze([
  'preview', 'previewing', 'preview_failed',
  'range_preview', 'range_previewing', 'range_preview_failed',
]);

export function latestRender(db, versionId, status = 'succeeded') {
  return db.get('SELECT * FROM renders WHERE version_id = ? AND status = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', versionId, status);
}

export function latestQc(db, versionId) {
  const row = db.get('SELECT * FROM qc_reports WHERE version_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', versionId);
  if (!row) return null;
  const render = db.get('SELECT * FROM renders WHERE id = ?', row.render_id);
  const pkg = getVersion(db, versionId).package;
  // Unreadable checks count as no checks at all (never as a clean report): QC runs again before any approval.
  const checks = parseJson(row.checks_json, null);
  if (!Array.isArray(checks)) return null;
  const qc = withCurrentHumanPolicy({ ...row, checks }, getSettings(db), pkg, render);
  return withCreatorReview(qc, pkg, render);
}

export function activeApproval(db, contentId) {
  return db.get("SELECT * FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1", contentId);
}

/** What a new version would cost now: the OK it takes back and the waiting posts it cancels (the same states as addVersion). */
export function editCost(db, contentId) {
  return {
    approvalId: activeApproval(db, contentId)?.id ?? null,
    waitingPostIds: db.all("SELECT id FROM posts WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", contentId).map((p) => p.id),
  };
}

export function contentDetail(db, id) {
  const item = getItem(db, id);
  const versions = db.all('SELECT id, version_no, content_hash, created_by, change_note, created_at FROM content_versions WHERE content_id = ? ORDER BY version_no DESC', id);
  const version = item.current_version_id ? getVersion(db, item.current_version_id) : null;
  const render = version
    ? latestRender(db, version.id)
      ?? db.get(
        `SELECT * FROM renders WHERE version_id = ? AND status NOT IN (${PREVIEW_STATUSES.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 1`,
        version.id, ...PREVIEW_STATUSES,
      )
    : null;
  return {
    item,
    version,
    versions,
    render: render ? { ...render, timings: parseJson(render.timings_json), probe: parseJson(render.probe_json), assets: parseJson(render.assets_json, []) } : null,
    qc: version ? latestQc(db, version.id) : null,
    approvals: db.all('SELECT * FROM approvals WHERE content_id = ? ORDER BY created_at DESC', id).map((a) => ({ ...a, acknowledged: parseJson(a.acknowledged_json, []), overrides: parseJson(a.overrides_json, []) })),
    // upload_session_json holds resumable-upload URLs that accept bytes without auth: never expose.
    posts: db.all('SELECT * FROM posts WHERE content_id = ? ORDER BY created_at DESC', id).map((row) => {
      const { upload_session_json: _s, ...p } = row;
      return { ...p, ...manualCheckState(db, row, activeApproval(db, id)) };
    }),
    exports: db.all('SELECT id, version_id, dir_path, created_at FROM exports WHERE content_id = ? ORDER BY created_at DESC', id),
    transitions: db.all('SELECT from_state, to_state, reason, actor, at FROM state_transitions WHERE content_id = ? ORDER BY id DESC LIMIT 50', id),
    costs: db.get('SELECT ROUND(COALESCE(SUM(COALESCE(actual_usd, estimated_usd)), 0), 4) AS usd FROM cost_ledger WHERE content_id = ?', id).usd,
  };
}

/** Verify the stored version and rendered file are byte-for-byte what was reviewed. */
export async function verifyIntegrity(db, versionId, render) {
  const version = getVersion(db, versionId);
  if (packageHash(version.package) !== version.content_hash) {
    throw conflict('Stored content does not match its recorded hash', 'Create a new version and review it again.');
  }
  if (render) {
    const gone = filmDeletedAt(render);
    if (gone) throw conflict(filmDeletedLine(gone));
    if (!render.video_path || !fs.existsSync(render.video_path)) throw conflict('The rendered video file is missing', 'Render again.');
    const actual = await sha256File(render.video_path);
    if (actual !== render.video_sha256) throw conflict('The rendered video changed on disk after rendering', 'Render again and re-review.');
  }
  return version;
}

export async function approve(db, contentId, { versionId, acknowledged = [], overrides = [], renderId, qcId, accept = null, privacy = null, timeZone = 'UTC', reviewer, note = null, minutesSpent = null, device = 'laptop', withoutEdits = null }) {
  // Every caller says who approves: the owner's routes, Telegram, the auto-publish rules. No default.
  if (typeof reviewer !== 'string' || !reviewer.trim()) throw invalid('approve() needs the reviewer: who approves this video');
  // His tick ("I watched this version and it is fine as it is") and his screen confirmation ("I looked at the flagged
  // moments and nothing private is shown") are his own taps on the video page: never Telegram, auto-publish rules, a
  // learned rule or any job, whatever they pass.
  if (accept && reviewer !== 'owner') throw invalid('Only you can accept the checks, on the video page');
  if (privacy && reviewer !== 'owner') throw invalid('Only you can confirm the screens, on the video page');
  // The checks only he can judge by watching the exact video (src/qc/check-classes.js) are his own boxes too: Telegram
  // ('owner (Telegram)') and the auto-publish rules ('auto-rules') cannot acknowledge them, whatever they pass.
  if (reviewer !== 'owner' && Array.isArray(acknowledged) && acknowledged.some((id) => CREATOR_ONLY_CHECK_IDS.includes(id))) {
    throw invalid('Only you can tick the checks about how the video looks and sounds, in the app');
  }
  // Typed reasons: at most one per check a reason may name (TYPED_OVERRIDABLE), and each says what it was written for: the
  // render (top-level renderId) and the finding of its check. A bare reason could clear a re-rendered video's new findings.
  if (Array.isArray(overrides) && overrides.length > TYPED_OVERRIDABLE.size) throw invalid(`At most ${TYPED_OVERRIDABLE.size} reasons, one per check a reason may name`);
  if (Array.isArray(overrides) && overrides.length && (typeof renderId !== 'string' || !renderId || overrides.some((o) => typeof o?.finding !== 'string' || !o.finding))) {
    throw invalid('A reason must name the render and the finding it was written for (renderId and each finding)');
  }
  const item = getItem(db, contentId);
  if (item.state !== 'review_required') throw conflict(`Only items in review can be approved (this one is "${item.state}")`);
  if (item.current_version_id !== versionId) throw conflict('A newer version exists. Review the current version.');
  const render = latestRender(db, versionId);
  if (!render) throw conflict('This version has no successful render');
  if (qcId !== undefined) {
    if (typeof qcId !== 'string' || !qcId || typeof renderId !== 'string' || !renderId) throw invalid('Review must name the render and quality report you checked');
    if (renderId !== render.id) throw conflict('A newer render exists. Review the current render.');
  }
  const checked = await verifyIntegrity(db, versionId, render);
  const qc = latestQc(db, versionId);
  if (!qc || qc.render_id !== render.id) throw conflict('Quality checks have not run on the latest render', 'Run QC first.');
  if (qcId !== undefined && qcId !== qc.id) throw conflict('Quality checks ran again. Review the new checks.');
  // His screen confirmation (privacy.media, the owner_review check): the same entries, bound to this render, this finding
  // and the screens flagged now (src/qc/privacy-confirm.js).
  const screens = privacy ? privacyGroups(db, render, checked.package) : [];
  const confirmed = confirmPrivacy(qc, privacy, { groups: screens, timeZone });
  // Validate overrides first (throws 422 if any override entry is malformed or non-overridable). His tick becomes the
  // same entries (acceptAll), checked on the same path; a typed entry is read as { id, reason, finding } only, so a body
  // cannot claim to be a tick. A typed body that says what it saw (renderId, each finding) is held to it: 409 when stale.
  const typed = Array.isArray(overrides) ? overrides.map((o) => ({ id: o?.id, reason: o?.reason, ...(o?.finding !== undefined ? { finding: o.finding } : {}) })) : [];
  const normOverrides = validateOverrides(qc, [...acceptAll(qc, accept, { timeZone }), ...confirmed, ...typed], { renderId });
  // Any fail not covered by a named override is still blocking.
  const blocking = blockingFails(qc, normOverrides);
  if (blocking.length) {
    // Both kinds named at once, so one round of fixes is enough.
    const tasteIds = new Set(qc.checks.filter((c) => c.status === 'fail' && isTasteCheck(c)).map((c) => c.id));
    const reviewIds = new Set(qc.checks.filter((c) => c.status === 'fail' && isOwnerReviewCheck(c)).map((c) => c.id));
    const mustFix = blocking.filter((id) => !tasteIds.has(id) && !reviewIds.has(id));
    const needLook = blocking.filter((id) => reviewIds.has(id));
    const needReason = blocking.filter((id) => tasteIds.has(id));
    const hint = [
      mustFix.length ? `Fix first (cannot be overridden): ${mustFix.map((id) => (id === UNEXPLAINED_FAIL ? 'the report is marked failed with no failing check, so run Quality checks again' : id)).join(', ')}.` : null,
      needLook.length ? `Look at each flagged screen and confirm nothing private is shown: ${needLook.join(', ')}.` : null,
      needReason.length ? `${mustFix.length ? 'Then watch' : 'Watch'} the video and tick "I watched this version and it is fine as it is" for: ${needReason.join(', ')}.` : null,
    ].filter(Boolean).join(' ');
    throw conflict(`Quality checks have blocking failures: ${blocking.join(', ')}`, hint);
  }
  const ack = new Set(acknowledged);
  const missing = qc.checks.filter((c) => (c.status === 'warn' || c.status === 'manual') && !ack.has(c.id)).map((c) => c.id);
  if (missing.length) throw invalid('Every warning and manual check must be acknowledged before approval', missing);
  const version = getVersion(db, versionId);
  // The cover he chose is approved with the video (null: none chosen, so none is ever uploaded).
  const coverSha = await chosenCoverSha(render);
  return db.tx(() => {
    const current = getItem(db, contentId);
    const fresh = latestRender(db, versionId);
    if (current.state !== 'review_required' || current.current_version_id !== versionId || fresh?.id !== render.id || fresh.cover_choice_json !== render.cover_choice_json) {
      throw conflict('The content, render or cover changed while approval was being checked', 'Review the current version and render again.');
    }
    // The overrides and ticks were checked against this QC report: one that ran again meanwhile is reviewed first.
    if (latestQc(db, versionId)?.id !== qc.id) throw conflict('Quality checks ran again while approval was being checked', 'Review the new quality checks.');
    // Once approved it is never made again: a hidden copy or a new render that still waits holds it (screen-hold.js).
    const held = screenHold(db, contentId, fresh);
    if (held) throw new AppError('screen_waiting', held, { status: 409 });
    askAboutEdits(db, contentId, withoutEdits); // changes of his that wait in Edit are not in this video: he says so himself, once
    const id = newId('apr');
    db.run(
      `INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, cover_sha256, decision, reviewer, note, acknowledged_json, overrides_json, minutes_spent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?)`,
      id, contentId, versionId, render.id, version.content_hash, render.video_sha256, coverSha, reviewer, note, JSON.stringify([...ack]),
      JSON.stringify(normOverrides),
      Number.isFinite(Number(minutesSpent)) && Number(minutesSpent) > 0 ? Math.min(600, Math.round(Number(minutesSpent))) : null, nowIso()
    );
    db.run('UPDATE content_items SET approved_version_id = ?, updated_at = ? WHERE id = ?', versionId, nowIso(), contentId);
    transition(db, contentId, 'approved', { reason: `Approved v${version.version_no}`, actor: reviewer });
    db.audit(reviewer, 'content.approve', contentId, { versionId, hash: version.content_hash, video: render.video_sha256, cover: coverSha });
    // A separate audit event lists which check ids were overridden (reasons are in the approval row only,
    // never in logs, AI prompts, the learning ledger, cloud bundles or Telegram). His tick has its own event: the
    // checks with the findings he accepted, the version, the render and its video file, the device.
    const byTick = normOverrides.filter((o) => o.accepted);
    const byReason = normOverrides.filter((o) => !o.accepted && !o.confirmed);
    const byScreen = normOverrides.filter((o) => o.confirmed);
    // A screenshot he was shown and confirmed is remembered on the file, so the next video with it does not ask again. A
    // recording or a captured page is not: a video shows only part of it, and his box covered that part.
    if (byScreen.length) {
      for (const s of screens) if (s.assetId && s.path && s.kind === 'screenshot') db.run('UPDATE assets SET privacy_checked = 1 WHERE id = ?', s.assetId);
      db.audit(reviewer, 'qc.privacy_confirm', contentId, { versionId, renderId: render.id, video: render.video_sha256, finding: byScreen[0].finding, screens: screens.map((s) => s.key), device });
    }
    if (byReason.length) {
      db.audit(reviewer, 'qc.override', contentId, { versionId, renderId: render.id, checks: byReason.map((o) => o.id), device });
    }
    if (byTick.length) {
      db.audit(reviewer, 'qc.accept', contentId, { versionId, renderId: render.id, video: render.video_sha256, checks: byTick.map((o) => ({ id: o.id, finding: o.finding })), device });
    }
    return db.get('SELECT * FROM approvals WHERE id = ?', id);
  });
}

export function reject(db, contentId, { reason, reviewer = 'owner' }) {
  if (!reason || !String(reason).trim()) throw invalid('Give a reason so the next draft can improve');
  const item = getItem(db, contentId);
  return db.tx(() => {
    if (item.current_version_id) {
      const version = getVersion(db, item.current_version_id);
      db.run(
        `INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES (?, ?, ?, ?, 'rejected', ?, ?, ?)`,
        newId('apr'), contentId, version.id, version.content_hash, reviewer, String(reason).slice(0, 500), nowIso()
      );
    }
    db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'rejected' WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", nowIso(), contentId);
    db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', contentId);
    holdMaybeLive(db, contentId, ['pending', 'scheduled', 'missed']);
    db.run("UPDATE posts SET state = 'cancelled', last_error = 'Content rejected', updated_at = ? WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", nowIso(), contentId);
    transition(db, contentId, 'rejected', { reason: String(reason).slice(0, 300), actor: reviewer });
    return getItem(db, contentId);
  });
}

/**
 * Cancel a content item: revoke the active approval, clear approved_version_id, cancel the posts that have not left
 * this laptop (pending, scheduled, missed) and their queued publish jobs, then transition the item to 'cancelled'.
 * All happens in one transaction so a crash between steps cannot leave a half-cancelled item.
 * Posts that already reached a platform, or may have (an Instagram Reel whose last try had no clear answer waits for his check) (uploading, processing_remote, needs_reconciliation, published, uploaded_*,
 * scheduled_remote) are left as they are — the app cannot take a video back — and are returned as
 * `alreadyOnPlatforms`, so he is told plainly where to remove it by hand.
 * The calendar slot is cleared by the API handler (it is not part of the content model).
 */
export function cancelItem(db, contentId, actor = 'owner') {
  return db.tx(() => {
    // Revoke the active approval and remove the approval pointer — same as reject does.
    db.run(
      "UPDATE approvals SET revoked_at = ?, revoked_reason = 'cancelled by owner' WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL",
      nowIso(), contentId
    );
    db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', contentId);
    // Cancel every queued or paused publish job for posts that have not gone out yet.
    const openPosts = db.all("SELECT id FROM posts WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", contentId);
    for (const p of openPosts) {
      db.run(
        "UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE type = 'publish.post' AND status IN ('queued', 'paused') AND json_extract(payload_json, '$.postId') = ?",
        nowIso(), p.id
      );
    }
    holdMaybeLive(db, contentId, ['pending', 'scheduled', 'missed']);
    db.run(
      "UPDATE posts SET state = 'cancelled', last_error = 'Content cancelled by owner', updated_at = ? WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')",
      nowIso(), contentId
    );
    transition(db, contentId, 'cancelled', { reason: 'Cancelled by owner', actor });
    const alreadyOnPlatforms = db.all(
      "SELECT platform, state, remote_url AS url FROM posts WHERE content_id = ? AND state IN ('uploading', 'processing_remote', 'needs_reconciliation', 'published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote')",
      contentId
    ).map((p) => ({ ...p }));
    db.audit(actor, 'content.cancel', contentId, { alreadyOnPlatforms: alreadyOnPlatforms.map((p) => p.platform) });
    return { ...getItem(db, contentId), alreadyOnPlatforms };
  });
}
