// Free AI B-roll clips (20 Oct 2026, review 125). Open-weights video models run by WanGP (pinned) in a private
// notebook on the Kaggle account chosen for AI clips (Operations → Costs): LTX-2.5 by default (tested on the free T4),
// MiniMax H3 on trial. Only the shots he approves go up: no recording, no face, no script. One run per video at a
// time. Its clips come back checked and are kept as AI-generated clips of their points, all attached in one new
// version and one render (src/cloud/ai-clips-import.js). They are always disclosed: the render's tag and both
// platform labels. Every step is a short job (dispatch, then polls), so the worker is never held while Kaggle works,
// and every run ends with its Kaggle files deleted and the deletion checked.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { enqueue } from '../jobs/queue.js';
import { endedRun } from '../jobs/run-back.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { AppError, IntegrationError, conflict, invalid, notFound } from '../core/errors.js';
import { insideDir } from '../core/safe-paths.js';
import { editablePackage } from '../content/presenter-actions.js';
import { currentVersion, getItem } from '../content/store.js';
import { subjectOf } from '../content/veo-prompt.js';
import { KAGGLE_SLUG } from './kaggle.js';
import { KAGGLE_OWNER, kaggleFor, kaggleForOwner, overBudget, slotFor, recordUsage } from './accounts.js';
import { cleanupKaggle } from './kaggle-cleanup.js';
import { ENGINES, SETUP_MINUTES, WANGP_COMMIT, blockedReason, checkedTask, cleanShot, clipMinutes, clipPlan, clipPrompt, clipTask, engineOf, estimateMinutes, framesFor, sizeFor, starterShot } from './ai-clips-rules.js';
import { attachClips, collectOutputs, keepClips } from './ai-clips-import.js';

export { ENGINES, WANGP_COMMIT, framesFor };

const here = path.dirname(fileURLToPath(import.meta.url));
const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const ACTIVE = Object.freeze(['queued', 'uploading', 'processing', 'running', 'importing']);
const CANCELLABLE = new Set(['queued', 'uploading', 'processing', 'running']);
const FINISHED = new Set(['done', 'failed', 'cancelled']);
const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
const SUGGESTED_ROLES = new Set(['context', 'explanation']);
const MAX_POLL_ERRORS = 10;
// Kaggle's answer when its GPU notebooks are all in use ("Maximum batch GPU session count of 2 reached.").
const GPU_BUSY = /GPU session count/i;
// Kaggle answers 403 about a dataset or notebook it is still creating (seen live, 4 Oct 2026).
const YOUNG_MS = 10 * MINUTE;
// The job file waits this long for its notebook to start (the GPUs busy with a render batch or his own notebook).
const START_WAIT_MS = 3 * 60 * MINUTE;
// A clean-up still unconfirmed after a day stops retrying and says so once.
const CLEANUP_RETRY_MS = 24 * 60 * MINUTE;
// The time a run's notebook may take is the setting, plus this before the run is given up.
const LATE_MINUTES = 30;
const NOTHING_MADE = Object.freeze({ resources: [], pending: [], allVerified: true });
const CLIPS_NOTE = 'Private job file of the AI Social Manager app: the shot prompts for one run of AI clips (no recordings, no faces). Deleted when the run is over.';

const asArray = (v) => (Array.isArray(v) ? v : []);
const asObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const decode = (row) => (row ? { ...row, tasks: asArray(parseJson(row.tasks_json, [])), result: asObject(parseJson(row.result_json, null)), cleanup: asObject(parseJson(row.cleanup_json, null)) } : null);
export const getClipRun = (db, id) => decode(db.get('SELECT * FROM ai_clip_runs WHERE id = ?', id));
/** Every run of a video, newest first (the approval step reads which one counts). */
export const clipRuns = (db, contentId, limit = 30) => runsOf(db, contentId, limit);
const runsOf = (db, contentId, limit = 5) => db.all('SELECT * FROM ai_clip_runs WHERE content_id = ? ORDER BY created_at DESC LIMIT ?', contentId, limit).map(decode);

function update(db, id, fields) {
  const cols = Object.keys(fields);
  db.run(`UPDATE ai_clip_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map((c) => fields[c]), nowIso(), id);
  endedRun(db, 'ai_clip_runs', 'clips', id, fields.status);
}

/** Move a run on only from the statuses given (a cancel may have come in meanwhile). True when it moved. */
function advance(db, id, from, fields) {
  const cols = Object.keys(fields);
  const moved = db.run(`UPDATE ai_clip_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`,
    ...cols.map((c) => fields[c]), nowIso(), id, ...from).changes > 0;
  if (moved) endedRun(db, 'ai_clip_runs', 'clips', id, fields.status);
  return moved;
}

// This run's own Kaggle names (the run id is made here; Kaggle derives a notebook's name from its title).
const slugPart = (runId) => String(runId).toLowerCase().replace(/_/g, '-');
const datasetSlug = (runId) => `asm-clips-${slugPart(runId)}`;
const notebookSlug = (runId) => `asm-clips-run-${slugPart(runId)}`;
const later = (ms) => new Date(Date.now() + ms).toISOString();

/**
 * The run's own job file on its own account, or null. Names are never taken from a saved row as they are (a restored
 * database could name anyone's dataset): only this run's own name, made from its id, under a valid account name.
 */
function ownDataset(run) {
  const slug = datasetSlug(run.id);
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && KAGGLE_SLUG.test(slug) && run.dataset_ref === `${run.owner}/${slug}` ? slug : null;
}

/** The name given, or the same with a number Kaggle added ("-1"): never any other name. */
const isOwnNotebookSlug = (slug, runId) => {
  const base = notebookSlug(runId);
  return KAGGLE_SLUG.test(String(slug ?? '')) && (slug === base || (slug.startsWith(`${base}-`) && /^\d{1,3}$/.test(slug.slice(base.length + 1))));
};

/** The run's own notebook on its own account, or null. */
function ownNotebook(run) {
  const [owner, slug, extra] = String(run.kernel_ref ?? '').split('/');
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && owner === run.owner && extra === undefined && isOwnNotebookSlug(slug, run.id) ? slug : null;
}

/** data/aiclips/<run>: the job file before upload, the downloads while filing, the notebook's log. */
function runDir(runId) {
  const root = path.join(paths.data, 'aiclips');
  const dir = path.join(root, String(runId));
  // A run id comes from the database (a restored backup included): never a folder outside data/aiclips.
  if (!/^[\w-]{1,60}$/.test(String(runId)) || !insideDir(root, dir)) throw new AppError('invalid', 'This AI clip run has an unsafe id');
  return dir;
}

function schedulePoll(db, runId, ms) {
  db.tx(() => {
    const n = (db.get('SELECT polls FROM ai_clip_runs WHERE id = ?', runId)?.polls ?? 0) + 1;
    db.run('UPDATE ai_clip_runs SET polls = ?, updated_at = ? WHERE id = ?', n, nowIso(), runId);
    enqueue(db, { type: 'aiclips.poll', payload: { runId }, runAfter: later(ms), idempotencyKey: `aiclips.poll:${runId}:${n}`, maxAttempts: 1 });
  });
}

const noTokenFor = (owner) => new AppError('kaggle_account_missing', `No saved Kaggle token belongs to ${owner}, the account this run is on (Setup → Secrets)`, { retryable: false });
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** What Studio shows of a run. */
export function publicRun(run) {
  const r = run.result ?? {};
  return {
    id: run.id, status: run.status, engine: engineOf(run.engine).label, points: run.tasks.map((t) => t.n), owner: run.owner,
    createdAt: run.created_at, startedAt: run.started_at, finishedAt: run.finished_at, kernelUrl: run.kernel_url, error: run.error,
    attached: r.attached ?? [], skipped: r.skipped ?? [], failed: r.failed ?? [], note: r.note ?? null,
    cleanupPending: run.cleanup && !run.cleanup.allVerified ? run.cleanup.pending ?? [] : [],
    cancellable: CANCELLABLE.has(run.status),
  };
}

/** About how many Kaggle minutes a run with a clip for each of these lines takes: one setup, then the clips. */
export const clipsMinutes = (engine, scenes, pkg, settings) => estimateMinutes(engine, scenes.map((scene) => clipPlan({ scene, pkg, settings, engine })));

const factIds = (pkg) => new Set((pkg?.claims ?? []).filter((c) => c.type !== 'advice').map((c) => c.id));

/**
 * Before the picture plan: the lines that could take a clip (the plan may still give some of them another picture, so this is the most there can be)
 * and the minutes that would take with each model: { lines, minutes: { <model>: n } }.
 */
export function clipCosts(pkg, settings) {
  const facts = factIds(pkg);
  const lines = (pkg?.scenes ?? []).filter((scene, index) => SUGGESTED_ROLES.has(scene.role) && !blockedReason(scene, index, { preview: true }) && !(scene.claimIds ?? []).some((id) => facts.has(id)));
  return { lines: lines.length, minutes: Object.fromEntries(Object.values(ENGINES).map((e) => [e.key, clipsMinutes(e, lines, pkg, settings)])) };
}

/**
 * Studio → AI clips: every point with whether it may take a clip (and why not), the suggested ones, the shot written
 * with the script (if any), where the clip plays, its size, length and GPU time; the model; this video's runs.
 */
export function aiClipChoices(db, settings, contentId) {
  const item = getItem(db, contentId);
  const pkg = currentVersion(db, contentId)?.package ?? null;
  const engine = engineOf(settings.aiClips.engine);
  const sourced = factIds(pkg);
  const points = (pkg?.scenes ?? []).map((scene, index) => {
    const blocked = blockedReason(scene, index);
    // A sourced fact said over an AI clip shows no source on screen (QC facts.onscreen): not suggested there.
    const fact = (scene.claimIds ?? []).some((id) => sourced.has(id));
    const shot = starterShot(scene);
    const plan = clipPlan({ scene, pkg, settings, engine });
    return {
      sceneId: scene.id, n: index + 1, role: scene.role, said: tidy(scene.narration).slice(0, 160), clip: scene.broll?.kind ?? 'visual',
      blocked, fact, suggested: !blocked && !scene.broll && SUGGESTED_ROLES.has(scene.role) && !fact,
      shot, hint: subjectOf(scene), prompt: shot ? clipPrompt(shot.replace(/[.!?]?$/, '.'), plan.shape) : null, ...plan,
      size: plan.resolution, gpuMinutes: Math.ceil(clipMinutes(engine, plan)),
      minutesByEngine: Object.fromEntries(Object.values(ENGINES).map((e) => [e.key, Math.ceil(clipMinutes(e, plan))])),
    };
  });
  return {
    locked: LOCKED.has(item.state) ? item.state : null,
    engine: { key: engine.key, model: engine.model, label: engine.label, license: engine.license, trial: engine.trial, note: engine.note },
    engines: Object.values(ENGINES).map((e) => ({ key: e.key, label: e.label, license: e.license, trial: e.trial, note: e.note })),
    setupMinutes: SETUP_MINUTES, maxPerRun: settings.aiClips.maxPerRun, maxMinutes: settings.aiClips.maxMinutes,
    points,
    runs: runsOf(db, contentId).map(publicRun),
  };
}

/**
 * Ask for AI clips for some points: [{ sceneId, shot }] (a shot left out takes the one written with the script).
 * Checks everything here (the video may change, a token is saved, each point may take a clip, the shots, the run's
 * time) and queues the upload. `engine` picks the model for this run (else Setup's). `preview` (the Make screen): the clips are
 * made and kept but attached to nothing (ai-clips-import.js attachClips).
 */
export function queueAiClips(db, settings, secrets, contentId, points, { engine: engineKey = null, preview = false } = {}) {
  const pkg = editablePackage(db, contentId);
  if (!slotFor(settings, secrets, 'clips')) {
    throw new AppError('kaggle_token_missing', 'No Kaggle token is saved for AI clips', { status: 412, hint: 'Save a Kaggle API token in Setup → Secrets (account 1, or the account chosen for AI clips in Operations → Costs).' });
  }
  const list = (Array.isArray(points) ? points : []).map((p) => (typeof p === 'string' ? { sceneId: p } : { sceneId: p?.sceneId, shot: p?.shot }));
  if (!list.length) throw invalid('Choose at least one point for an AI clip');
  const max = settings.aiClips.maxPerRun;
  if (list.length > max) throw invalid(`At most ${max} clip${max === 1 ? '' : 's'} per run (Setup → Advanced → AI clips)`);
  if (new Set(list.map((p) => p.sceneId)).size !== list.length) throw invalid('Choose each point once');
  if (engineKey !== null && !Object.hasOwn(ENGINES, engineKey)) throw invalid('Choose LTX-2.5, MiniMax H3 or H3 Flash, or experimental Wan2.2');
  const engine = engineOf(engineKey ?? settings.aiClips.engine);
  const tasks = list.map(({ sceneId, shot }) => {
    const index = pkg.scenes.findIndex((s) => s.id === sceneId);
    if (index < 0) throw invalid(`"${String(sceneId).slice(0, 40)}" is not a point of this video`);
    const scene = pkg.scenes[index];
    const blocked = blockedReason(scene, index, { preview });
    if (blocked) throw invalid(`Point ${index + 1}: ${blocked}`);
    const text = cleanShot(shot ?? starterShot(scene), index + 1);
    return { ...clipTask({ scene, index, pkg, shot: text, settings, engine }), seed: crypto.randomInt(1, 2 ** 31 - 1), ...(preview === true ? { preview: true } : {}) };
  });
  const minutes = estimateMinutes(engine, tasks);
  if (minutes > settings.aiClips.maxMinutes - 15) {
    throw invalid(`These clips need about ${minutes} min of Kaggle GPU, more than one run may take (${settings.aiClips.maxMinutes} min): choose fewer points, or the smaller size in Setup → Advanced → AI clips`);
  }
  return db.tx(() => {
    const busy = db.get(`SELECT id FROM ai_clip_runs WHERE content_id = ? AND status IN (${ACTIVE.map(() => '?').join(', ')})`, contentId, ...ACTIVE);
    if (busy) throw conflict('AI clips for this video are already being made', 'Wait for them (Studio → More tools → AI clips), or cancel that run first.');
    const id = newId('acr');
    const now = nowIso();
    db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)",
      id, contentId, getItem(db, contentId).current_version_id, engine.key, engine.model, JSON.stringify(tasks), now, now);
    enqueue(db, { type: 'aiclips.dispatch', payload: { runId: id }, idempotencyKey: `aiclips.dispatch:${id}`, maxAttempts: 1 });
    db.audit('owner', 'aiclips.queue', contentId, { runId: id, engine: engine.key, points: tasks.map((t) => t.sceneId), minutes });
    return getClipRun(db, id);
  });
}

/** Stop a run: one not yet sent ends here; one on Kaggle is stopped and its files deleted by the next poll. */
export function cancelClipRun(db, runId) {
  const run = getClipRun(db, runId);
  if (!run) throw notFound('AI clip run');
  if (run.status === 'cancelled') throw conflict('This run is already cancelled');
  if (!CANCELLABLE.has(run.status)) throw conflict(run.status === 'importing' ? 'The clips are being filed now: nothing to cancel' : `This run is already ${run.status}`);
  if (run.status === 'queued' && advance(db, runId, ['queued'], { status: 'cancelled', finished_at: nowIso(), cleanup_json: JSON.stringify({ at: nowIso(), ...NOTHING_MADE }) })) {
    db.audit('owner', 'aiclips.cancel', run.content_id, { runId });
    return getClipRun(db, runId);
  }
  if (!advance(db, runId, ['uploading', 'processing', 'running'], { status: 'cancelled' })) throw conflict('This run just moved on: look again');
  schedulePoll(db, runId, 0);
  db.audit('owner', 'aiclips.cancel', run.content_id, { runId });
  return getClipRun(db, runId);
}

/** End a run: its status, why, what it made, the clean-up receipt, and the GPU time of a notebook that ran. */
function finish(db, run, { status, error = null, result = null }, cleanup) {
  const at = nowIso();
  update(db, run.id, { status, error: error ? String(error).slice(0, 2000) : null, ...(result ? { result_json: JSON.stringify(result) } : {}), cleanup_json: JSON.stringify(cleanup), finished_at: at });
  if (run.started_at && run.owner) recordUsage(db, { owner: run.owner, kind: 'clips', ref: run.id, startedAt: run.started_at, finishedAt: at });
  if (!cleanup.allVerified) schedulePoll(db, run.id, (cleanup.young ? 5 : 15) * MINUTE);
}

/** Look the run's items up once: an item Kaggle has shown is "gone" on a 403 later; one never seen may be unfinished. */
async function lookFirst(db, run, kaggle, { dataset, notebook }) {
  const seen = { dataset: Boolean(run.dataset_seen), notebook: Boolean(run.notebook_seen) };
  if (dataset && !seen.dataset) {
    seen.dataset = await kaggle.datasetStatus({ owner: run.owner, slug: dataset }).then(() => true, () => false);
    if (seen.dataset) update(db, run.id, { dataset_seen: 1 });
  }
  if (notebook && !seen.notebook) {
    seen.notebook = await kaggle.kernelStatus({ owner: run.owner, slug: notebook }).then(() => true, () => false);
    if (seen.notebook) update(db, run.id, { notebook_seen: 1 });
  }
  return seen;
}

/**
 * Delete the run's own job file and notebook from Kaggle, each confirmed gone (src/cloud/kaggle-cleanup.js). A saved
 * name that is not this run's own is never deleted: it is listed in the receipt as left alone.
 */
async function cleanRun(db, run, kaggle) {
  const ds = run.dataset_ref ? ownDataset(run) : null;
  const nb = run.kernel_ref ? ownNotebook(run) : null;
  const ignored = [[run.dataset_ref, ds], [run.kernel_ref, nb]].filter(([ref, own]) => ref && !own).map(([ref]) => String(ref).slice(0, 120));
  const dataset = ds ? { slug: ds, created: true } : null;
  const notebook = nb ? { slug: nb, created: true } : null;
  if (!dataset && !notebook) return { at: nowIso(), ...NOTHING_MADE, ...(ignored.length ? { ignored } : {}) };
  if (!kaggle) {
    const what = [dataset && `${run.owner}/${ds}`, notebook && `${run.owner}/${nb}`].filter(Boolean).join(' and ');
    return { at: nowIso(), resources: [], pending: [`No saved Kaggle token belongs to ${run.owner}: delete ${what} in that account's Kaggle → Your Work (or save its token again)`], allVerified: false, ...(ignored.length ? { ignored } : {}) };
  }
  try {
    const seen = await lookFirst(db, run, kaggle, { dataset: ds, notebook: nb });
    const recent = (iso) => Date.now() - Date.parse(iso ?? run.updated_at) < YOUNG_MS;
    const young = { dataset: !seen.dataset && recent(run.submitted_at), notebook: !seen.notebook && recent(run.started_at ?? run.submitted_at) };
    const receipt = await cleanupKaggle({ kaggle, owner: run.owner, dataset, notebook, young });
    return { ...receipt, young: young.dataset || young.notebook, ...(ignored.length ? { ignored } : {}) };
  } catch (err) {
    return { at: nowIso(), resources: [], pending: [`Could not check Kaggle (${String(err?.message ?? err).slice(0, 200)}): it is tried again`], allVerified: false };
  }
}

async function failRun({ db, runId, reason, kaggle, log }) {
  const run = getClipRun(db, runId);
  log(`AI clips failed: ${reason}`, null, 'warn');
  const nb = ownNotebook(run);
  if (kaggle && nb) {
    // The notebook's log stays on this PC (the notebook is deleted).
    await kaggle.kernelOutput({ owner: run.owner, slug: nb })
      .then(({ log: text }) => { if (text) { fs.mkdirSync(runDir(runId), { recursive: true }); fs.writeFileSync(path.join(runDir(runId), 'run.log'), String(text).slice(-1_000_000)); } })
      .catch(() => {});
  }
  finish(db, run, { status: 'failed', error: reason }, await cleanRun(db, run, kaggle));
  return { status: 'failed', reason };
}

/**
 * The job file the notebook reads (no token, no path of this PC: the shots, the model, sizes, frames, seeds). Each
 * saved task is checked again first and its prompt made again (src/cloud/ai-clips-rules.js checkedTask).
 */
function jobFile(run, engine, settings) {
  if (!run.tasks.length || run.tasks.length > settings.aiClips.maxPerRun) throw invalid('This run has no valid request saved: ask for the clips again');
  return {
    runId: run.id, engine: engine.key, model: engine.model, wangpCommit: WANGP_COMMIT, maxMinutes: settings.aiClips.maxMinutes,
    // A run queued before a model was found to stop at 480p (H3, 20 Oct 2026) goes at the size that model can make.
    tasks: run.tasks.map(checkedTask).map((t) => ({ sceneId: t.sceneId, prompt: t.prompt, resolution: sizeFor(engine, t.shape, t.resolution), frames: t.frames, seconds: t.seconds, seed: t.seed })),
  };
}

/** aiclips.dispatch: upload the shots as a private Kaggle dataset on the AI clips account, then wait for it. */
export async function dispatchClipRun({ db, secrets, settings, runId, log = () => {}, client = null }) {
  const run = getClipRun(db, runId);
  // 'uploading' here means an earlier attempt was cut off (the PC slept or restarted): it starts again.
  if (!run || !['queued', 'uploading'].includes(run.status)) return { skipped: run?.status ?? 'missing' };
  const resumed = run.status === 'uploading';
  const engine = engineOf(run.engine);
  let kaggle = null;
  try {
    // A cut-off upload resumes only on its own account (its half-made job file is there).
    kaggle = client ?? (resumed ? await kaggleForOwner({ db, secrets, owner: run.owner }) : await kaggleFor({ secrets, settings, role: 'clips' }));
    if (!kaggle) throw noTokenFor(run.owner);
    const owner = await kaggle.whoami();
    if (resumed && owner !== run.owner) throw noTokenFor(run.owner);
    // An account whose Kaggle week is nearly used is not sent more: he picks another account for AI clips.
    if (!resumed && overBudget(db, settings, owner)) {
      throw new AppError('kaggle_quota', `Kaggle account ${owner} has nearly used this week's free GPU (Operations → Costs → Kaggle accounts: pick another account for AI clips)`, { retryable: false });
    }
    if (!advance(db, runId, ['queued', 'uploading'], { status: 'uploading', owner })) return { skipped: 'cancelled' };
    const slug = datasetSlug(runId);
    if (resumed) await kaggle.deleteDataset({ owner, slug }).catch(() => {});
    const dir = runDir(runId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'tasks.json');
    fs.writeFileSync(file, `${JSON.stringify(jobFile(run, engine, settings), null, 1)}\n`);
    const token = await kaggle.uploadFile(file, 'tasks.json');
    // Recorded before it is made, so a failure half-way still deletes it from Kaggle.
    update(db, runId, { dataset_ref: `${owner}/${slug}` });
    await kaggle.createDataset({ owner, slug, title: `asm clips ${runId}`.slice(0, 50), fileTokens: [token], description: CLIPS_NOTE });
    fs.rmSync(file, { force: true });
    const at = nowIso();
    if (!advance(db, runId, ['uploading'], { status: 'processing', submitted_at: at })) {
      update(db, runId, { submitted_at: at }); // cancelled meanwhile: the poll it queued deletes the job file
      return { skipped: 'cancelled' };
    }
    schedulePoll(db, runId, 20 * SECOND);
    log(`AI clips: ${run.tasks.length} shot${run.tasks.length === 1 ? '' : 's'} sent to Kaggle as ${owner} (${engine.label})`);
    return { runId, owner, status: 'processing' };
  } catch (err) {
    await failRun({ db, runId, reason: err.message, kaggle, log });
    throw new IntegrationError(`AI clips could not start: ${err.message}`, { hint: err.hint ?? null });
  }
}

/** A lookup refused while the item is only minutes old means "not made yet": look again soon. */
function notYet(db, run, err, young) {
  if (err?.code !== 'kaggle_auth' || !young) throw err;
  schedulePoll(db, run.id, 30 * SECOND);
  return { status: run.status, waiting: 'Kaggle is still creating it' };
}

const kernelCode = () => fs.readFileSync(path.join(here, 'aiclips-kernel.py'), 'utf8');

/** The job file is ready: start this run's own notebook on a T4 (or wait while the account's GPUs are busy). */
async function startNotebook({ db, settings, run, kaggle, log }) {
  const waited = Date.now() - Date.parse(run.submitted_at ?? run.created_at);
  const ds = ownDataset(run);
  if (!ds) return failRun({ db, runId: run.id, reason: 'this run names a job file this app did not make: nothing was started', kaggle, log });
  let status;
  try {
    status = await kaggle.datasetStatus({ owner: run.owner, slug: ds });
  } catch (err) {
    return notYet(db, run, err, waited < YOUNG_MS);
  }
  if (!run.dataset_seen) update(db, run.id, { dataset_seen: 1 });
  if (status === 'FAILED' || status === 'DELETED') return failRun({ db, runId: run.id, reason: `Kaggle could not process the job file (${status})`, kaggle, log });
  if (waited > START_WAIT_MS) return failRun({ db, runId: run.id, reason: 'Kaggle did not start the run within 3 hours (its GPUs stayed busy)', kaggle, log });
  if (status !== 'READY') {
    schedulePoll(db, run.id, 20 * SECOND);
    return { status: run.status, waiting: status };
  }
  const slug = notebookSlug(run.id);
  // Recorded before it is made, so a failure half-way still deletes it from Kaggle.
  update(db, run.id, { kernel_ref: `${run.owner}/${slug}` });
  let r;
  try {
    r = await kaggle.saveKernel({ owner: run.owner, slug, title: `asm clips run ${slugPart(run.id)}`, code: kernelCode(), datasets: [`${run.owner}/${ds}`], machineShape: 'NvidiaTeslaT4', timeoutSeconds: settings.aiClips.maxMinutes * 60 });
  } catch (err) {
    if (!GPU_BUSY.test(String(err?.message))) throw err;
    update(db, run.id, { poll_errors: 0 });
    log('both Kaggle GPUs of this account are busy; trying again in 2 minutes');
    schedulePoll(db, run.id, 2 * MINUTE);
    return { status: run.status, waiting: 'a free Kaggle GPU' };
  }
  // Kaggle says where the notebook ended up ("owner/slug" or "/code/owner/slug"): taken only when it is this run's own
  // notebook on this account (Kaggle may add to the name, never change it); otherwise the name it was given.
  const [refOwner, refSlug] = String(r?.ref ?? '').split('/').filter(Boolean).slice(-2);
  const kernelRef = refOwner === run.owner && isOwnNotebookSlug(refSlug, run.id) ? `${refOwner}/${refSlug}` : `${run.owner}/${slug}`;
  const at = nowIso();
  if (!advance(db, run.id, ['processing'], { status: 'running', kernel_ref: kernelRef, kernel_url: `https://www.kaggle.com/code/${kernelRef}`, started_at: at, poll_errors: 0 })) {
    update(db, run.id, { kernel_ref: kernelRef, started_at: at }); // cancelled meanwhile: the queued poll stops and deletes it
    return { status: 'cancelled' };
  }
  log(`Kaggle is making ${run.tasks.length} AI clip${run.tasks.length === 1 ? '' : 's'} with ${engineOf(run.engine).label} on a T4: https://www.kaggle.com/code/${kernelRef}`);
  schedulePoll(db, run.id, 90 * SECOND);
  return { status: 'running', url: `https://www.kaggle.com/code/${kernelRef}` };
}

/** The notebook is done: fetch, check and keep the clips, attach them, clean Kaggle up. */
async function importRun({ db, settings, run, kaggle, log }) {
  if (!advance(db, run.id, ['running', 'importing'], { status: 'importing' })) return { skipped: getClipRun(db, run.id)?.status ?? 'missing' };
  const engine = engineOf(run.engine);
  const dir = runDir(run.id);
  fs.mkdirSync(dir, { recursive: true });
  let kept;
  let failed;
  const out = path.join(dir, 'out');
  try {
    const got = await collectOutputs({ kaggle, owner: run.owner, slug: ownNotebook(run), tasks: run.tasks, dir });
    // Results that name another run are not this run's (a results file without a run id says only what went wrong).
    if (got.results?.runId && got.results.runId !== run.id) return await failRun({ db, runId: run.id, reason: 'the Kaggle output belongs to another run', kaggle, log });
    ({ kept, failed } = await keepClips({ db, run, engine, clips: got.clips, results: got.results, tooBig: got.tooBig }));
  } finally {
    fs.rmSync(out, { recursive: true, force: true }); // the clips now live in data/uploads; nothing else is kept
  }
  if (!kept.length) return failRun({ db, runId: run.id, reason: `no clip came back (${failed.join('; ').slice(0, 600) || 'see run.log'})`, kaggle, log });
  const applied = attachClips({ db, settings, run, engine, kept, log });
  const fresh = getClipRun(db, run.id);
  finish(db, fresh, { status: 'done', result: { ...applied, failed, clips: kept.map((k) => ({ sceneId: k.sceneId, assetId: k.assetId })) } }, await cleanRun(db, fresh, kaggle));
  log(`AI clips: ${kept.length} made, ${applied.attached.length} attached${failed.length ? `, ${failed.length} not made` : ''}`);
  return { status: 'done', attached: applied.attached, skipped: applied.skipped, failed };
}

/** The notebook is running: done → file the clips; stopped → fail; too long → give up; else look again. */
async function watchNotebook({ db, settings, run, kaggle, log }) {
  const ran = Date.now() - Date.parse(run.started_at ?? run.submitted_at ?? run.created_at);
  const nb = ownNotebook(run);
  if (!nb) return failRun({ db, runId: run.id, reason: 'this run names a notebook this app did not make: it was left alone', kaggle, log });
  let status;
  let failureMessage;
  try {
    ({ status, failureMessage } = await kaggle.kernelStatus({ owner: run.owner, slug: nb }));
  } catch (err) {
    return notYet(db, run, err, ran < YOUNG_MS);
  }
  if (!run.notebook_seen) update(db, run.id, { notebook_seen: 1 });
  if (status === 'COMPLETE') return importRun({ db, settings, run, kaggle, log });
  if (['ERROR', 'CANCEL_REQUESTED', 'CANCEL_ACKNOWLEDGED'].includes(status)) {
    // Kaggle's own words, which a notebook's crash can shape: no addresses, plain characters, short.
    const said = failureMessage ? String(failureMessage).replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').replace(/[^\w .,:;()%'-]/g, '').trim().slice(0, 200) : '';
    return failRun({ db, runId: run.id, reason: `the Kaggle run stopped (${status}${said ? `: ${said}` : ''})`, kaggle, log });
  }
  if (ran > (settings.aiClips.maxMinutes + LATE_MINUTES) * MINUTE) return failRun({ db, runId: run.id, reason: `Kaggle took longer than ${settings.aiClips.maxMinutes} minutes`, kaggle, log });
  update(db, run.id, { poll_errors: 0 });
  schedulePoll(db, run.id, 2 * MINUTE);
  return { status: run.status, waiting: status };
}

/**
 * A finished run: a cancelled one is stopped and cleaned up once; one whose clean-up is unconfirmed is checked again,
 * for up to a day (then a failed job says what to delete by hand).
 */
async function settle({ db, secrets, run, log, client }) {
  const first = run.status === 'cancelled' && !run.cleanup;
  // Nothing to do: cleaned up, or (after a restore) left to him by hand.
  if (!first && (!run.cleanup || run.cleanup.allVerified || run.cleanup.leftToHim)) return { skipped: run.status };
  // A day of retries is over (an end time in the future, from a restored row, counts as over too).
  const age = Date.now() - Date.parse(run.finished_at ?? run.updated_at);
  if (!first && !(age >= 0 && age <= CLEANUP_RETRY_MS)) {
    throw new AppError('aiclips_cleanup_pending', `Kaggle still holds files of AI clip run ${run.id} after a day of retries: ${(run.cleanup.pending ?? []).join(' · ')}`.slice(0, 900),
      { retryable: false, hint: 'Delete the listed dataset or notebook in Kaggle → Your Work.' });
  }
  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  const cleanup = await cleanRun(db, run, kaggle);
  if (first) finish(db, run, { status: 'cancelled' }, cleanup);
  else {
    update(db, run.id, { cleanup_json: JSON.stringify(cleanup) });
    if (!cleanup.allVerified) schedulePoll(db, run.id, (cleanup.young ? 5 : 15) * MINUTE);
  }
  log(cleanup.allVerified ? 'AI clips: Kaggle job file and notebook deleted (checked)' : `AI clips: Kaggle clean-up not confirmed yet: ${cleanup.pending.join(' | ')}`, null, cleanup.allVerified ? 'info' : 'warn');
  return { status: run.status, cleanup: cleanup.allVerified ? 'verified' : 'pending' };
}

/** A run still 'queued' or 'uploading' when a poll comes (its start job was lost): ended, and anything made deleted. */
async function lostStart({ db, secrets, run, log, client }) {
  const live = db.get("SELECT id FROM jobs WHERE type = 'aiclips.dispatch' AND status IN ('queued', 'running', 'paused') AND payload_json = ?", JSON.stringify({ runId: run.id }));
  if (live) return { skipped: 'its start is still to come' };
  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  return failRun({ db, runId: run.id, reason: 'its start was interrupted (the app stopped, or a restore cancelled it): ask for the clips again', kaggle, log });
}

/** aiclips.poll: move the run along (job file ready → notebook → done → clips filed), or finish its clean-up. */
export async function pollClipRun({ db, secrets, settings, runId, log = () => {}, client = null }) {
  const run = getClipRun(db, runId);
  if (!run) return { skipped: 'missing' };
  if (FINISHED.has(run.status)) return settle({ db, secrets, run, log, client });
  if (run.status === 'queued' || run.status === 'uploading') return lostStart({ db, secrets, run, log, client });
  let kaggle = null;
  try {
    kaggle = client ?? await kaggleForOwner({ db, secrets, owner: run.owner });
    // Its account's token is gone: the run cannot be read; its files stay listed for clean-up.
    if (!kaggle) return await failRun({ db, runId, reason: noTokenFor(run.owner).message, kaggle: null, log });
    if (run.status === 'processing') return await startNotebook({ db, settings, run, kaggle, log });
    return await watchNotebook({ db, settings, run, kaggle, log });
  } catch (err) {
    // A token problem will not fix itself; a network blip usually does.
    const errors = (db.get('SELECT poll_errors FROM ai_clip_runs WHERE id = ?', runId)?.poll_errors ?? 0) + 1;
    if (err?.code === 'kaggle_auth' || err?.code === 'kaggle_token_missing' || errors >= MAX_POLL_ERRORS) return failRun({ db, runId, reason: err.message, kaggle, log });
    update(db, runId, { poll_errors: errors });
    advance(db, runId, ['importing'], { status: 'running' }); // a cut-off filing is fetched and filed again
    log(`checking Kaggle failed (${errors}/${MAX_POLL_ERRORS}), trying again in 2 minutes: ${err.message}`, null, 'warn');
    schedulePoll(db, runId, 2 * MINUTE);
    return { retrying: errors };
  }
}

/**
 * Scheduler safety net: a run whose next step was lost (the app stopped, a restore cancelled its job) gets a poll,
 * which moves it on, ends it, or finishes its clean-up. Returns how many.
 */
export function reviveClipRuns(db, now = Date.now()) {
  const since = new Date(now - CLEANUP_RETRY_MS).toISOString();
  const rows = db.all(`SELECT id, status, cleanup_json FROM ai_clip_runs WHERE status IN (${ACTIVE.map(() => '?').join(', ')})
    OR (status = 'cancelled' AND cleanup_json IS NULL) OR (cleanup_json IS NOT NULL AND finished_at > ? AND finished_at <= ?)`, ...ACTIVE, since, new Date(now).toISOString());
  let revived = 0;
  for (const r of rows) {
    const cleanup = parseJson(r.cleanup_json, null);
    if (FINISHED.has(r.status) && r.cleanup_json && (cleanup?.allVerified !== false || cleanup?.leftToHim)) continue;
    const live = db.get("SELECT id FROM jobs WHERE type IN ('aiclips.dispatch', 'aiclips.poll') AND status IN ('queued', 'running', 'paused') AND payload_json = ?", JSON.stringify({ runId: r.id }));
    if (live) continue;
    enqueue(db, { type: 'aiclips.poll', payload: { runId: r.id }, idempotencyKey: `aiclips.poll:${r.id}:revive:${now}`, maxAttempts: 1 });
    revived += 1;
  }
  return revived;
}
