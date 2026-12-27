// "Next: Check" (P1D D8): what POST /api/content/:id/looks/apply does. The one place where the looks become part of the video:
// ONE new version (the OK is taken back, posts not gone out are cancelled: store.js addVersion) and its render. The checks run in
// a fixed order and every refusal comes before anything is written; the writes then run in one transaction that looks again at
// what could have moved since (the version, the revs, the shot jobs, the OK).
//   applyLooksToVideo(ctx, contentId, { revs: Map, confirm }, { checks, deps }) -> { versionId, job: { id, status } | null }
// 404 unknown video; 409 not_make_video, ended, conflict (stale revs), shot_job_active (a shot job, an AI clip run or a 3D shot job of a line), capture_required,
// look_unsupported for a 3D, Paper, AI clip or Real screen line on his own media or on the opening of a face-first video (shot-blocks.js: said right after capture_required,
// before anything is asked to be made or any shot is hashed), clip_limit, shots_not_made, look_unsupported (also a 3D line with no saved shot, a Paper line with no drawing),
// no_page_for_line, no_clip_for_line, needs_confirm (the OK would be taken back and he did not confirm), hash_cap and file_changed (a 3D line's saved shot:
// its file is hashed again before the transaction, and inside it the asset row must still name that file and only its size and modified time are compared).
import { AppError, conflict } from '../core/errors.js';
import { getSettings } from '../core/settings.js';
import { currentVersion, getItem } from '../content/store.js';
import { saveAndRender } from '../content/presenter-actions.js';
import { withJoinedClip } from '../content/editor-source.js';
import { stockCredit } from '../media/stock.js';
import { applyLooks, blockedShots, listText, needsClip, needsPage, sameScenes, showsMaster, unsupportedMessage, unsupportedShots, withLookDisclosures } from './apply-looks.js';
import { capturedPages } from './apply-pages.js';
import { CAPTURE_REQUIRED, lineEvidence } from './line-evidence.js';
import { CAPTURE_HINT, RECORDING_HINT } from './remake-service.js';
import { VIDEO_LOOKS } from './availability.js';
import { activeClipLines, readyClips } from './clip-rows.js';
import { CLIPS_PER_MIX } from './limits.js';
import { makeState } from './make-state.js';
import { assertFresh, assertSeenVersion, scriptVersion } from './mix-service.js';
import { looksView } from './service.js';
import { assertMastersHold, shotNoun, shotSwitchOn, verifiedMasters } from './shot-apply.js';
import { blockFor, blocksLook, shotBlocks } from './shot-blocks.js';
import { takesShot } from './shot-manifest.js';
import { HASH_CAP_MS } from './shot-master.js';
import { lineHash } from './text-hash.js';
import { threeDJobs } from './three-d-jobs.js';

const NOTE = 'Looks from the Make screen';
const ENDED = Object.freeze(['uploading', 'published']);
const ACTIVE_JOB = new Set(['queued', 'running', 'paused']);
const JOB_OF = "type = 'shot.render' AND status IN ('queued', 'running', 'paused') AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END = ? AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.versionId') END = ?";

const refuse = (code, message, hint, details = null) => new AppError(code, message, { status: 409, hint, details });
const shotWords = (ns) => (ns.length === 1 ? `Shot ${ns[0]}` : `Shots ${listText(ns)}`);

const LAST_SHOT = `SELECT result_json FROM jobs WHERE type = 'shot.render' AND status = 'succeeded'
  AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END = ?
  AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.versionId') END = ?
  AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END = ?
  AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.look') END = 'screen'
  AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.textHash') END = ?
  ORDER BY COALESCE(finished_at, updated_at) DESC, rowid DESC LIMIT 1`;

/**
 * { lineId: the asset its newest Real screen job used | null } for the lines whose Real screen shot is ready for this version.
 * A job counts only for the line's current words (textHash), as on the Make screen (shot-rows.js jobsByLine).
 */
function shotAssetsOf(db, contentId, version, shots) {
  const entries = shots.filter((s) => s.look === 'screen' && s.state === 'ready').map((s) => {
    const scene = version.package.scenes.find((x) => x.id === s.lineId);
    const row = scene ? db.get(LAST_SHOT, contentId, version.id, s.lineId, lineHash(scene.narration)) : null;
    let assetId = null;
    try {
      assetId = row?.result_json ? JSON.parse(row.result_json)?.assetId ?? null : null;
    } catch {
      assetId = null;
    }
    return [s.lineId, typeof assetId === 'string' ? assetId : null];
  });
  return Object.freeze(Object.fromEntries(entries));
}

/** The line ids of this version's shot jobs that are waiting, running or paused. */
const activeLineIds = (db, contentId, versionId) => db.all(
  `SELECT CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END AS line_id FROM jobs WHERE ${JOB_OF}`, contentId, versionId,
).map((r) => r.line_id);

/** The line ids of this video's 3D shot jobs (engine.reels: a preview, or the full-size shot being made again) that are waiting, running or paused. */
const activeThreeDLines = (db, contentId) => threeDJobs(db, contentId).filter((j) => ACTIVE_JOB.has(j.row.status)).map((j) => j.lineId);

function assertNoActiveShot(db, contentId, versionId, lines) {
  const active = new Set([...activeLineIds(db, contentId, versionId), ...activeClipLines(db, { contentId, versionId }), ...activeThreeDLines(db, contentId)]); // shot jobs, AI clip runs and 3D shot jobs
  if (!active.size) return;
  const ns = lines.filter((l) => active.has(l.lineId)).map((l) => l.n);
  const message = ns.length ? `${shotWords(ns)} ${ns.length === 1 ? 'is' : 'are'} still being made.` : 'A shot of this video is still being made.';
  throw refuse('shot_job_active', message, 'Wait for it to finish, then press Next: Check again.', { shots: ns });
}

/**
 * Your face and Text card are ready at once (when they can be used). Real screen is ready when its shot was made, or when the
 * video already shows its page (after an apply the shots belong to the old version, but the page is in the video). AI clip is
 * ready when its preview run kept the clip (`clips`), or when the video already shows an AI clip on the line.
 */
function isReady(state, line, pkg, clips) {
  if (!line.look) return false;
  if (line.look === 'clip') {
    const scene = pkg.scenes.find((s) => s.id === line.lineId);
    return Boolean(clips[line.lineId]) || (Boolean(scene) && !needsClip(scene));
  }
  if (line.look === 'screen') {
    const scene = pkg.scenes.find((s) => s.id === line.lineId);
    if (scene && !needsPage(scene, 'screen') && line.inVideo) return true; // inVideo: its page or recording file is still on this PC
    return state.shots.some((s) => s.lineId === line.lineId && s.look === 'screen' && s.state === 'ready');
  }
  return state.availability[line.look]?.available !== false;
}

/** A video has at most CLIPS_PER_MIX AI clips, counting the ones it already shows: the later clip shots are named, nothing is written. */
function assertClipLimit(lines) {
  const extra = lines.filter((l) => l.look === 'clip').slice(CLIPS_PER_MIX).map((l) => l.n);
  if (!extra.length) return;
  throw refuse('clip_limit', `This video can have at most ${CLIPS_PER_MIX} AI clips. Choose another look for ${extra.length === 1 ? 'shot' : 'shots'} ${listText(extra)}.`, null, { shots: extra });
}

/** A demo step with no proof of its own cannot go into the video in any look (line-evidence.js): the shots are named, nothing is written. */
function assertProof(lines) {
  const ns = lines.filter((l) => l.evidence?.status === CAPTURE_REQUIRED).map((l) => l.n);
  if (!ns.length) return;
  throw refuse('capture_required', `Capture required for ${ns.length === 1 ? 'shot' : 'shots'} ${listText(ns)}: ${ns.length === 1 ? 'it is a demo step' : 'they are demo steps'} with no page or recording of ${ns.length === 1 ? 'its' : 'their'} own.`, CAPTURE_HINT, { shots: ns });
}

/** Real screen on a line that plays his recording, whose file is gone from this PC: nothing can be made for it, so say what to do. */
function assertRecordings(lines) {
  const ns = lines.filter((l) => l.look === 'screen' && l.evidence?.kind === 'recording' && l.inVideo === false).map((l) => l.n);
  if (!ns.length) return;
  const one = ns.length === 1;
  throw refuse('recording_missing', `${shotWords(ns)} ${one ? 'needs its screen recording' : 'need their screen recordings'} again: ${one ? 'it is' : 'they are'} not on this PC any more.`, RECORDING_HINT, { shots: ns });
}

function assertMade(state, pkg, clips) {
  const notMade = state.lines.filter((l) => !l.look || (VIDEO_LOOKS.includes(l.look) && !isReady(state, l, pkg, clips))).map((l) => l.n);
  if (notMade.length) throw refuse('shots_not_made', `${shotWords(notMade)} ${notMade.length === 1 ? 'is' : 'are'} not made yet.`, 'Make them on this screen, or choose another look for them.', { shots: notMade });
}

function refuseUnsupported(bad) {
  if (bad.length) throw refuse('look_unsupported', unsupportedMessage(bad), null, { shots: bad.map((l) => l.n) });
}

const assertSupported = (lines, masters) => refuseUnsupported(unsupportedShots(lines, masters));

/** A 3D, Paper, AI clip or Real screen line the render would never play (his own media, or the opening of a face-first video: shot-blocks.js) is refused before anything is made or any shot is hashed, in the board's words. */
const assertNotBlocked = (lines) => refuseUnsupported(blockedShots(lines));

const PLATFORM = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const IN_FLIGHT = "state IN ('uploading', 'needs_reconciliation', 'scheduled_remote', 'processing_remote')";

/**
 * The video can still get a new version: it is not being posted or posted, and no post of it is on a platform's side. The same
 * posts store.js addVersion refuses on, said first, so the screen never asks him to confirm a change that would then fail.
 */
export function assertOpen(db, contentId) {
  if (ENDED.includes(getItem(db, contentId).state)) throw refuse('ended', 'This video is already being posted or is posted.', 'Make a new video to try other looks.');
  const post = db.get(`SELECT platform, state FROM posts WHERE content_id = ? AND ${IN_FLIGHT} LIMIT 1`, contentId);
  if (!post) return;
  const name = PLATFORM[post.platform] ?? 'the platform';
  const message = post.state === 'scheduled_remote'
    ? `This video is already scheduled on ${name}. Unschedule it ${post.platform === 'youtube' ? 'in YouTube Studio' : 'there'}, then use Check platform on the Publishing page.`
    : `This video is being posted to ${name}. Wait for it to finish, then try again.`;
  throw refuse('post_in_flight', message, null, { platform: post.platform, state: post.state });
}

/**
 * The OK would be taken back (and a scheduled post stopped) by a new version: he must say yes. `threeD` = what the Apply puts into the video when it is a saved shot (shot-apply.js shotNoun: '3D shot', 'clip', 'drawing' or 'shot'),
 * else null: the server words that case itself (the screen shows the message as it is).
 */
function assertConfirmed(db, contentId, { confirm, confirmThreeD = false }, threeD = null) {
  const approved = Boolean(getItem(db, contentId).approved_version_id);
  const scheduled = Boolean(db.get("SELECT 1 AS found FROM posts WHERE content_id = ? AND state IN ('scheduled', 'scheduled_remote') LIMIT 1", contentId));
  // A 3D change needs the confirm that was said to the 3D sentence (confirmThreeD): a Confirm to the looks-only sentence must not let in a shot saved after it.
  const said = confirm === true && (!threeD || confirmThreeD === true);
  if ((approved || scheduled) && !said) {
    const stops = approved && scheduled ? ' Your scheduled post will stop.' : ''; // a new version cancels posts only together with the OK it takes back (store.js addVersion)
    const message = threeD ? `Using this ${threeD} makes a new version. It needs a new OK.${stops}` : `Putting these looks into the video needs a new OK.${stops}`;
    throw refuse('needs_confirm', message, 'Confirm to go on, or leave the looks as they are.', { approved, scheduled, ...(threeD ? { threeD: true } : {}) });
  }
}

/**
 * Everything that was read before the writes still holds: the same script version, the same revs, no shot being made, every
 * demo step still has its proof (an asset row can go while the checks run), every played recording is still on this PC
 * (its file can go while the pages are captured), and every saved 3D shot still has the size and time it had when it was hashed.
 */
function assertUnmoved(ctx, contentId, plan) {
  const version = currentVersion(ctx.db, contentId);
  if (version.id !== plan.versionId) throw conflict('The script changed while the looks were checked. Reload.', 'Reload the page to see the latest looks.');
  const { lines } = looksView(ctx, contentId, { canWrite: true });
  assertFresh(lines, plan.revs);
  const evidence = lineEvidence(ctx.db, { contentId, pkg: version.package, lines });
  const now = plan.lines.map((l) => {
    const proof = evidence.get(l.lineId) ?? null;
    return { n: l.n, look: l.look, evidence: proof, inVideo: proof ? proof.onDisk : l.inVideo };
  });
  assertNoActiveShot(ctx.db, contentId, version.id, plan.lines); // the order of applyLooksToVideo's own checks: one situation, one answer
  assertProof(now);
  assertRecordings(now);
  assertOpen(ctx.db, contentId);
  // The switch went off after the masters were checked: the old refusal. `ctx.settings` is only the request's snapshot (the one verifiedMasters saw), so the
  // switch (and the layout that decides what opens the video) is read again from the settings table, one SELECT; everything else keeps using the snapshot.
  const settings = getSettings(ctx.db);
  const blocks = shotBlocks(version.package, settings);
  assertSupported(plan.lines.map((l) => (blocksLook(l.look) ? { ...l, block: blockFor(version.package, blocks, l.lineId, l.look) } : l)), shotSwitchOn(settings) ? plan.masters : {});
  assertMastersHold(ctx.db, contentId, version, plan.masters); // inside the transaction: statements and one statSync each, no hashing
  assertConfirmed(ctx.db, contentId, plan, plan.threeD);
  return { version, settings };
}

function write(ctx, contentId, plan) {
  const { db } = ctx;
  return db.tx(() => {
    const { version, settings } = assertUnmoved(ctx, contentId, plan);
    const next = applyLooks({ pkg: version.package, looks: plan.looks, pages: plan.pages, clips: plan.clips, masters: plan.masters, settings });
    const done = withLookDisclosures(withJoinedClip(db, version, next), { db, stockFootage: stockCredit(db, next) });
    const saved = saveAndRender(db, ctx.settings, contentId, done, NOTE);
    const made = currentVersion(db, contentId);
    const job = db.get('SELECT id, status FROM jobs WHERE idempotency_key = ?', `render:${made.id}`);
    // A video kept for his recording or his OK on the picture plan has no job: the answer says what it waits for (the screen must not show "making").
    return Object.freeze({ versionId: made.id, job: job ? Object.freeze({ id: job.id, status: job.status }) : null, ...(saved?.waitingFor ? { waitingFor: saved.waitingFor } : {}) });
  });
}

/** The 3D lines (and the Paper lines with a drawing he chose) of this video as shot-apply.js reads them: { lineId, look, textHash, seconds } (the words and the length of the line now). */
const threeDLinesOf = (lines) => lines.filter((l) => takesShot(l.look)).map((l) => ({ lineId: l.lineId, look: l.look, textHash: lineHash(l.text), seconds: l.timing?.seconds ?? null, spoken: l.timing?.spoken, block: l.block ?? null }));

/** What this Apply puts into the video as a saved shot (shotNoun of the verified masters that are not on their line already), or null when there is none. */
const carriedShot = (pkg, masters) => {
  const added = Object.entries(masters).filter(([lineId, m]) => !showsMaster(pkg.scenes.find((s) => s.id === lineId), m.assetId)).map(([, m]) => m);
  return added.length ? shotNoun(added) : null;
};

/**
 * `beforeWrite` = a test-only seam: runs after every outer check and before the transaction, to change what the write must re-check.
 * `deps.hashCapMs` = a test-only cap for hashing a saved 3D shot again (default HASH_CAP_MS); it has its own name because `deps` is spread into makeSignals.
 */
export async function applyLooksToVideo(ctx, contentId, { revs, versionId, confirm = false, confirmThreeD = false }, { checks, deps, beforeWrite = null }) {
  const { db } = ctx;
  const version = scriptVersion(db, contentId);
  assertSeenVersion(version, versionId); // the version the screen showed; the write rechecks it (assertUnmoved)
  const state = await makeState(ctx, contentId, { canWrite: true, checks, deps });
  assertFresh(state.lines, revs);
  assertNoActiveShot(db, contentId, version.id, state.lines);
  assertProof(state.lines);
  assertNotBlocked(state.lines); // before any "make it" or "choose": the board says the same (next.model.js blockedSentence)
  assertRecordings(state.lines);
  assertClipLimit(state.lines);
  const clips = readyClips(db, { contentId, versionId: version.id, lineIds: state.lines.filter((l) => l.look === 'clip').map((l) => l.lineId) });
  assertMade(state, version.package, clips);
  const masters = await verifiedMasters(db, contentId, threeDLinesOf(state.lines), ctx.settings, { capMs: deps?.hashCapMs ?? HASH_CAP_MS }); // the hash is made here, before any transaction
  assertSupported(state.lines, masters);
  const looks = state.lines.map((l) => ({ lineId: l.lineId, look: l.look }));
  const shotAssets = shotAssetsOf(db, contentId, version, state.shots);
  const pages = await capturedPages({ db, pkg: version.package, contentId, looks, shotAssets });
  const next = applyLooks({ pkg: version.package, looks, pages, clips, masters, settings: ctx.settings }); // 409 no_page_for_line / no_clip_for_line before anything is written
  // The video already shows these looks: nothing to put in, so no version, no render, no OK taken back and nothing to confirm.
  // It writes nothing, so it is allowed on a video that is being posted or is posted too (Post opens).
  if (sameScenes(version.package, next)) return Object.freeze({ versionId: version.id, job: null });
  assertOpen(db, contentId); // the refusals about posts come before the question to confirm
  beforeWrite?.();
  return write(ctx, contentId, { versionId: version.id, revs, confirm, confirmThreeD, looks, pages, clips, masters, threeD: carriedShot(version.package, masters), lines: state.lines });
}
