// Covers for a render (Studio → Cover): make candidates as a job, list them, and record the one he chooses.
// Only a cover he chose is ever sent to YouTube or Instagram; the render's own automatic cover never is. The chosen
// cover is part of the approval (its sha256): a cover changed after approval holds the post until he approves again.
// Paths from the database (a restored backup can bring any value) never reach a program as they are: each is
// resolved to its real path, checked, and only that checked path is used (14 Oct security review).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { nowIso, parseJson, sha256File } from '../core/util.js';
import { presenterMode } from '../content/presenter.js';
import { findAnswer, packageUnits } from '../content/hook-answer.js';
import { recordPick } from '../ai-picks/store.js';
import { COVER_ID, KNOWN_LOOKS, RUN_NAME, defaultRunners, listCoverRuns, makeCovers, newRunDir, redrawCovers } from './covers.js';
import { ffmpeg } from './ffmpeg.js';
import { lookFilter } from './look.js';
import { filmDeletedAt, filmDeletedLine } from './film-gone.js';

const TAKE_KINDS = Object.freeze({ camera: 'presenter_video', avatar: 'avatar_video' });
const TAKE_TYPES = /\.(mp4|mov|m4v|webm|mkv)$/i;
const MAX_RUNS = 12; // sets of covers kept per render: older ones he did not choose (and nothing draws on) go
const MIN_FREE_BYTES = 1.5 * 1024 ** 3; // a run writes up to ~60 MB; the laptop has run out of disk before

/** `file` resolved to its real path when that is a regular file inside `root` (also resolved); else null. */
export function realFileIn(root, file) {
  try {
    if (typeof file !== 'string' || !path.isAbsolute(file) || isNetworkPath(file)) return null;
    // .native: the OS resolves the path in one call (the JS realpath lstats every folder: ~140 ms of /api/posts on Windows)
    const real = fs.realpathSync.native(file);
    return insideDir(fs.realpathSync.native(root), real) && fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * A render folder (from the database) resolved to its real path when it exists inside the (also resolved) media
 * folder and its covers folder, if any, does not lead out of it; else null. Callers use the returned real path from
 * then on, never the stored string: a junction in the media folder, or a `covers` junction inside a real render
 * folder, pointing elsewhere is refused (a string check alone let it pass: 5 Dec security review).
 */
export function realRenderDir(dir) {
  try {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return null;
    // String checks first, so a refused value is never opened: realpath on a UNC path from a restored backup would
    // contact that server and send his Windows login hash (6 Dec security review).
    if (isNetworkPath(dir) || !insideDir(paths.media, dir)) return null;
    const real = fs.realpathSync.native(dir);
    if (!insideDir(fs.realpathSync.native(paths.media), real) || !fs.statSync(real).isDirectory()) return null;
    const covers = path.join(real, 'covers');
    if (fs.existsSync(covers) && !insideDir(real, fs.realpathSync.native(covers))) return null;
    return real;
  } catch {
    return null;
  }
}

// The render row with its folder checked; `dir` is the checked real folder.
function renderFor(db, renderId) {
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  if (!render) throw notFound('Render');
  const dir = render.status === 'succeeded' ? realRenderDir(render.dir) : null;
  if (!dir) throw conflict('This render has no finished video yet.', 'Render the video first.');
  return { ...render, dir };
}

// While the video is going out, its cover stays as it is.
function assertNotPublishing(db, render) {
  const state = db.get('SELECT state FROM content_items WHERE id = ?', render.content_id)?.state;
  if (state === 'uploading') throw conflict('This video is being published right now.', 'Change the cover after the upload finishes.');
}

/** The clip a render was made from (his original take, never the edited final), and whether it is the AI avatar. */
function takeFor(db, render) {
  const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', render.version_id)?.package_json, null);
  const mode = pkg ? presenterMode(pkg) : 'none';
  if (!TAKE_KINDS[mode]) throw conflict('Covers are made from a clip of you, and this video has none.', 'Use a camera or AI avatar clip as the presenter (Studio → Layout & media).');
  const asset = pkg.presenter.assetId ? db.get('SELECT kind, path, original_name FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
  const take = asset?.kind === TAKE_KINDS[mode] ? realFileIn(paths.uploads, asset.path) : null;
  if (!take || !TAKE_TYPES.test(take)) throw conflict('The clip this video was made from is missing.', 'Upload it again in Studio → Layout & media.');
  // The name he knows the clip by (the phone's file name), not the app's own copy name.
  return { take, name: String(asset.original_name || path.basename(take)).slice(0, 120), avatar: mode === 'avatar' };
}

// The run folders whose frame files a run draws on (a word change keeps pointing at the run that made the frames).
const frameSources = (run) => (Array.isArray(run.frames) ? run.frames : [])
  .flatMap((f) => [f?.still, f?.cutout, f?.outline])
  .map((p) => String(p ?? '').split('/')[0])
  .filter((name) => RUN_NAME.test(name));

// Room for the run about to be made, within MAX_RUNS: the oldest runs go first, never the chosen run, the run the new
// one reads (`from`), nor a run whose frame files any run draws on.
function pruneRuns(render, from, log) {
  const runs = listCoverRuns(render.dir); // newest first
  let extra = runs.length - (MAX_RUNS - 1);
  if (extra <= 0) return;
  const chosenRun = parseJson(render.cover_choice_json, null)?.run;
  const needed = new Set([chosenRun, from, ...runs.flatMap(frameSources)].filter(Boolean));
  for (const r of [...runs].reverse()) {
    if (extra <= 0) break;
    if (needed.has(r.run)) continue;
    fs.rmSync(path.join(render.dir, 'covers', r.run), { recursive: true, force: true });
    log(`older covers removed: ${r.run}`);
    extra -= 1;
  }
}

/**
 * For full-AI videos (presenter mode 'none'): the render's own final video becomes the cover
 * source — frames of the finished video + the title, through the same makeCovers pipeline.
 * Camera and avatar presenter paths are unchanged.
 * Exported for unit tests.
 */
export function sourceForCover(db, render) {
  const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', render.version_id)?.package_json, null);
  const mode = pkg ? presenterMode(pkg) : 'none';
  // Camera or avatar: the original clip (throws when it is missing). Any other mode than a full-AI video ('none'),
  // e.g. a photo-only presenter, still has no clip of him to make covers from, as before.
  // 'animated' mode: covers are not supported through this path — the animated render pipeline
  // handles everything.  Reaching here means the caller used the wrong route.
  if (mode === 'animated') throw conflict('Animated videos do not use the cover maker — the animated render pipeline handles the final video directly.', 'Use the animated video workflow.');
  if (TAKE_KINDS[mode] || mode !== 'none') return takeFor(db, render);
  // Full-AI video: use the render's own video path.
  // Pinned to render.dir (not just paths.media) to prevent path-traversal via a tampered render row.
  // Also requires a video extension: cover frames can only come from a video file.
  const gone = filmDeletedAt(render);
  if (gone) throw conflict(filmDeletedLine(gone));
  const videoPath = realFileIn(render.dir, render.video_path);
  if (!videoPath || !TAKE_TYPES.test(videoPath)) throw conflict('The render video is missing or is not a video file; render again before making covers.', 'Render the video first.');
  return { take: videoPath, name: path.basename(videoPath), avatar: false, fullAi: true };
}

/**
 * The line of the video that answers its hook (src/content/hook-answer.js): what the cover's number is checked against, or null when
 * the package has no hook or no line answers it (the number is then "not checked"). The eyes detector stays unset: that is the owner's call.
 */
function hookAnswerClaim(db, render) {
  const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', render.version_id)?.package_json, null);
  const hook = pkg?.hooks?.[pkg.recommendedHook ?? 0]?.text;
  if (!hook) return null;
  const units = packageUnits(pkg);
  const answer = findAnswer(String(hook), units);
  return units.find((u) => u.id === answer?.sceneId)?.text ?? null;
}

/**
 * Job content.covers: a new run folder of candidates for one render, from his original clip, or (`from`, a run
 * name) new words on the frames of that earlier run in seconds. A failed run leaves no half-made folder.
 */
export async function coverJob({ db, renderId, request, from = null, log = () => {}, run = null, statfs = fs.statfsSync }) {
  const render = renderFor(db, renderId);
  const source = from ? null : sourceForCover(db, render);
  try {
    const s = statfs(render.dir);
    if (s.bavail * s.bsize < MIN_FREE_BYTES) throw new AppError('disk_low', 'Less than 1.5 GB free on this PC.', { hint: 'Free some disk space, then make the covers again.' });
  } catch (err) {
    if (err.code === 'disk_low') throw err; // a failed reading is not a reason to refuse
  }
  pruneRuns(render, from, log);
  const { name, dir } = newRunDir(render.dir);
  // The render's look, as measured on its clip: the cover frames take the same curve (PLAYBOOK §19).
  const measured = parseJson(render.timings_json, {})?.look;
  const look = measured ? lookFilter(measured) : null;
  const checks = { claim: hookAnswerClaim(db, render) }; // used only by crops; no detector is set (open question 3)
  try {
    const manifest = from
      ? await redrawCovers({ fromRun: from, dir, request, log, checks })
      : await makeCovers({ take: source.take, takeName: source.name, dir, request, avatar: source.avatar, run: run ?? defaultRunners(), log, look, checks });
    return { renderId, run: name, covers: manifest.candidates.length };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * The cover he chose for this render, re-checked every time it is used: the file is rebuilt from the stored run and
 * id (never the stored path) and must be a real PNG inside this render's covers folder. { ...choice, file } or null.
 */
export function chosenCover(render) {
  const choice = parseJson(render?.cover_choice_json, null);
  if (!choice || !RUN_NAME.test(String(choice.run ?? '')) || !COVER_ID.test(String(choice.id ?? '')) || !KNOWN_LOOKS.includes(choice.look)) return null;
  const dir = realRenderDir(render?.dir);
  if (!dir) return null;
  const file = realFileIn(path.join(dir, 'covers'), path.join(dir, 'covers', choice.run, `cover-${choice.id}-${choice.look}.png`));
  return file ? { ...choice, file } : null;
}

// A cover named by what identifies it (never a file or folder: those are re-derived and checked when it is used).
const coverRef = (c) => (c && RUN_NAME.test(String(c.run ?? '')) && COVER_ID.test(String(c.id ?? '')) ? { run: c.run, id: c.id, look: c.look } : null);

/**
 * Keep an AI cover change for the Script screen's note and its Undo (src/ai-picks). Only an actor that is not him is the AI.
 * Advisory: when the note cannot be written the cover still changes, and the audit log says so.
 */
function recordAiCover(db, render, actor, before, after, reason) {
  if (OWNER_ACTORS.includes(actor)) return;
  // The same cover chosen again changes nothing: no note. (His own re-pick of the cover the AI chose is not detected here: the
  // Script screen confirms before he does that.)
  if (before && after && before.run === after.run && before.id === after.id) return;
  try {
    recordPick(db, { contentId: render.content_id, versionId: render.version_id, kind: 'cover', target: render.id, before, after, reason, actor });
  } catch (err) {
    db.audit(actor, 'ai_pick.record_failed', render.id, { kind: 'cover', error: String(err.message).slice(0, 200) });
  }
}

/**
 * Why `target` ({ run, id } or null: no cover) cannot become this render's cover right now: { message, code } in plain words, or
 * null when it can. code is 'cover_gone' (the candidate was pruned: the automatic cover is still possible), else the AppError's
 * code. For Undo's dry check.
 */
export function coverChoiceProblem(db, renderId, target = null) {
  try {
    const render = renderFor(db, renderId);
    assertNotPublishing(db, render);
    if (!target) return null;
    const candidate = RUN_NAME.test(String(target.run ?? '')) && COVER_ID.test(String(target.id ?? ''))
      ? listCoverRuns(render.dir).find((r) => r.run === target.run)?.candidates.find((c) => c.id === target.id)
      : null;
    const file = candidate && realFileIn(path.join(render.dir, 'covers'), path.join(render.dir, 'covers', target.run, `cover-${target.id}-${candidate.look}.png`));
    return file ? null : { message: 'That cover is gone', code: 'cover_gone' };
  } catch (err) {
    if (err instanceof AppError) return { message: err.message, code: err.code };
    throw err;
  }
}

/** The sha256 of the chosen cover (null: none chosen). The approval keeps it; the publish step compares. */
export async function chosenCoverSha(render) {
  const cover = chosenCover(render);
  return cover ? sha256File(cover.file) : null;
}

// The people who choose by hand: him on the laptop or on his phone. Any other actor (claude-code: the Paper drawing importer) is the AI.
const OWNER_ACTORS = Object.freeze(['owner', 'phone']);

/** Who chose the render's cover, from the newest cover.choose / cover.clear in the audit log: 'ai', 'owner', or null (none chosen). */
function chosenByOf(db, renderId, chosen) {
  if (!chosen) return null;
  // A cover carried over to a new render (src/media/cover-carryover.js) writes no audit row for that render, so chosenBy is
  // null there and no AI PICK note shows. That fails safe: the cover is still chosen, it is only not labelled as the AI's pick.
  const last = db.get("SELECT actor, action FROM audit_log WHERE target = ? AND action IN ('cover.choose', 'cover.clear') ORDER BY id DESC LIMIT 1", renderId);
  if (last?.action !== 'cover.choose') return null;
  return OWNER_ACTORS.includes(last.actor) ? 'owner' : 'ai';
}

/** All runs of a render, newest first, the chosen cover, and who chose it ('ai' | 'owner' | null). */
export function coverRuns(db, renderId) {
  const render = renderFor(db, renderId);
  const chosen = chosenCover(render);
  return { renderId, contentId: render.content_id, dir: render.dir, runs: listCoverRuns(render.dir), chosen, chosenBy: chosenByOf(db, renderId, chosen) };
}

/** He picks candidate `id` of run `run`: it becomes the render's cover (export, Telegram, Home and publishing). */
export function chooseCover(db, renderId, { run, id }, actor = 'owner') {
  if (!RUN_NAME.test(String(run ?? '')) || !COVER_ID.test(String(id ?? ''))) throw new AppError('validation_failed', 'Unknown cover', { status: 422 });
  const render = renderFor(db, renderId);
  assertNotPublishing(db, render);
  const found = listCoverRuns(render.dir).find((r) => r.run === run);
  const candidate = found?.candidates.find((c) => c.id === id);
  if (!candidate) throw notFound('Cover');
  const file = realFileIn(path.join(render.dir, 'covers'), path.join(render.dir, 'covers', run, `cover-${id}-${candidate.look}.png`));
  if (!file) throw notFound('Cover');
  const choice = { run, id, look: candidate.look, take: found.take, t: candidate.t, line: found.line, avatar: Boolean(found.avatar), chosenAt: nowIso() };
  db.tx(() => {
    db.run('UPDATE renders SET cover_choice_json = ?, cover_path = ? WHERE id = ?', JSON.stringify(choice), file, renderId);
    db.audit(actor, 'cover.choose', renderId, { run, id, look: candidate.look });
    recordAiCover(db, render, actor, coverRef(parseJson(render.cover_choice_json, null)), coverRef(choice), 'The AI chose this cover.');
  });
  return { ...choice, file };
}

/**
 * The chosen cover as a JPEG next to it (small enough for YouTube's 2 MB and Instagram's cover), made once and made
 * again when the picture is newer. FFmpeg writes a temporary name that becomes the real one only when it finished,
 * so a stopped conversion never leaves half a JPEG to be uploaded.
 */
export async function uploadableCover(file) {
  const out = file.replace(/\.png$/i, '.upload.jpg');
  if (out === file) return file;
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
  const part = `${out}.${process.pid}-${Date.now()}.part.jpg`;
  try {
    // Only a local file is read (a path that is really a URL would make FFmpeg fetch it).
    await ffmpeg(['-protocol_whitelist', 'file', '-i', file, '-frames:v', '1', '-q:v', '2', part], { timeoutMs: 60_000 });
    fs.renameSync(part, out);
  } finally {
    fs.rmSync(part, { force: true });
  }
  return out;
}

/** Back to the render's own automatic cover (which is never uploaded). */
export function clearCover(db, renderId, actor = 'owner') {
  const render = renderFor(db, renderId);
  assertNotPublishing(db, render);
  const auto = realFileIn(render.dir, path.join(render.dir, 'cover.png'));
  db.tx(() => {
    db.run('UPDATE renders SET cover_choice_json = NULL, cover_path = ? WHERE id = ?', auto, renderId);
    db.audit(actor, 'cover.clear', renderId);
    // Going back to the automatic cover only changes something when a cover was chosen.
    const before = coverRef(parseJson(render.cover_choice_json, null));
    if (before) recordAiCover(db, render, actor, before, null, 'The AI went back to the automatic cover.');
  });
  return { renderId, chosen: null };
}
