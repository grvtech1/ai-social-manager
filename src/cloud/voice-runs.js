// IndicF5 voice pipeline on Kaggle (Wave H2, 24 Oct 2026): the creator's reference clip + the
// script's Devanagari tokens go to his own private Kaggle dataset; a notebook runs IndicF5,
// picks the best take per unit and assembles the final narration. The outputs (vo.wav and
// vo_timeline.json) come back as a voice_narration asset; a fullai.next job is then enqueued.
//
// Mirrors src/cloud/ai-clips.js exactly in structure: private dataset + notebook, back-off
// polls, download only the expected outputs, verified cleanup, usage ledger, quota guard.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { enqueue } from '../jobs/queue.js';
import { endedRun, runBack } from '../jobs/run-back.js';
import { newId, nowIso, parseJson, sha256File } from '../core/util.js';
import { AppError, IntegrationError, conflict, notFound } from '../core/errors.js';
import { insideDir } from '../core/safe-paths.js';
import { getItem } from '../content/store.js';
import { KAGGLE_SLUG } from './kaggle.js';
import { KAGGLE_OWNER, kaggleFor, kaggleForOwner, overBudget, slotFor, recordUsage } from './accounts.js';
import { slotsAvailable } from '../riso/voice/slots.js';
import { cleanupKaggle } from './kaggle-cleanup.js';
import { segmentUnits } from '../voice/segment-units.js';
import { transliterate } from '../voice/transliterate.js';
import { spellUnits, NeedsWordsError } from '../voice/word-step.js';
import { SEED_NAME } from '../voice/seed-build.js';
import { zonosTools } from '../voice/zonos-tools.js';
import { makeZonosNarration } from '../voice/zonos.js';
import { structuredCall } from '../ai/llm.js';
import { speechText } from '../media/tts.js';
import { assertNotHisWords } from '../content/his-words.js';
import { importVoiceCandidates,verifyCandidateNarration } from '../content/voice-candidates.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
// An active run is one whose notebook may still be on Kaggle.
const ACTIVE = Object.freeze(['queued', 'transliterating', 'uploading', 'running', 'downloading']);
const CANCELLABLE = new Set(['queued', 'transliterating', 'uploading', 'running']);
const FINISHED = new Set(['done', 'failed', 'cancelled']);
const MAX_POLL_ERRORS = 10;
// Kaggle's GPU-busy error.
const GPU_BUSY = /GPU session count/i;
// "Not yet created" window for 403s.
const YOUNG_MS = 10 * MINUTE;
const START_WAIT_MS = 3 * 60 * MINUTE;
const CLEANUP_RETRY_MS = 24 * 60 * MINUTE;
// A voice run may take up to this many minutes (IndicF5 + ASR + assemble).
const VOICE_MAX_MINUTES = 60;
const LATE_MINUTES = 20;
const NOTHING_MADE = Object.freeze({ resources: [], pending: [], allVerified: true });
const VOICE_NOTE = 'Private job file of the AI Social Manager app: reference clip and narration units for one voice run. Deleted when done.';
// GPU-busy: max retries before giving up, and per-retry wait (minutes).
const MAX_GPU_RETRIES = 5;
const GPU_RETRY_WAIT_MIN = [2, 5, 10, 20, 30];

/**
 * sha256 fingerprint of the spoken narration of `scenes` in order.
 * Uses the same normalisation as speechText() so a voice run made from
 * any version of the script can be found at render time.
 */
function narrationFingerprint(scenes) {
  return crypto.createHash('sha256')
    .update(scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n'))
    .digest('hex');
}

const asArray = (v) => (Array.isArray(v) ? v : []);
const asObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

function decode(row) {
  if (!row) return null;
  return {
    ...row,
    units: asArray(parseJson(row.units_json, [])),
    result: asObject(parseJson(row.result_json, null)),
    cleanup: asObject(parseJson(row.cleanup_json, null)),
  };
}

export const getVoiceRun = (db, id) => decode(db.get('SELECT * FROM voice_runs WHERE id = ?', id));

export const latestVoiceRun = (db, contentId) => decode(db.get('SELECT * FROM voice_runs WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', contentId));

/** The active run for a content item (one of the ACTIVE statuses), or null. */
export const activeVoiceRun = (db, contentId) => decode(
  db.get(`SELECT * FROM voice_runs WHERE content_id = ? AND status IN (${ACTIVE.map(() => '?').join(', ')}) ORDER BY created_at DESC LIMIT 1`, contentId, ...ACTIVE),
);

/** Is a voice run going (one of the ACTIVE statuses)? */
export const voiceRunGoing = (db, runId) => ACTIVE.includes(db.get('SELECT status FROM voice_runs WHERE id = ?', runId)?.status);

/** A run in downloading is only stopped when no poll job is left for it (one left over would never end): a download that is going stays protected. */
const stoppable = (db, run) => CANCELLABLE.has(run.status) || (run.status === 'downloading'
  && !db.get("SELECT 1 AS x FROM jobs WHERE type = 'voice.poll' AND status IN ('queued', 'running') AND json_extract(payload_json, '$.runId') = ?", run.id));

/**
 * Cancel a CANCELLABLE run. Queues a voice.poll so settle() can clean up.
 * Throws conflict when the run is not cancellable (already done/failed/cancelled).
 */
export function cancelVoiceRun(db, runId) {
  const run = getVoiceRun(db, runId);
  if (!run) throw notFound('Voice run');
  if (!stoppable(db, run)) throw conflict('This voice run cannot be cancelled — use Studio → Poori AI video → Stop');
  const moved = advance(db, runId, [...CANCELLABLE, 'downloading'], { status: 'cancelled' });
  if (!moved) throw conflict('This voice run is no longer active');
  schedulePoll(db, runId, 0);
  return getVoiceRun(db, runId);
}

function updateRun(db, id, fields) {
  const cols = Object.keys(fields);
  db.run(`UPDATE voice_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
    ...cols.map((c) => fields[c]), nowIso(), id);
  endedRun(db, 'voice_runs', 'voice', id, fields.status);
}

/** Move the run on only from one of `from` statuses. True when it moved. */
function advance(db, id, from, fields) {
  const cols = Object.keys(fields);
  const moved = db.run(
    `UPDATE voice_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`,
    ...cols.map((c) => fields[c]), nowIso(), id, ...from,
  ).changes > 0;
  if (moved) endedRun(db, 'voice_runs', 'voice', id, fields.status);
  return moved;
}

// Kaggle names derived from the run id.
const slugPart = (runId) => String(runId).toLowerCase().replace(/_/g, '-');
const datasetSlug = (runId) => `asm-voice-${slugPart(runId)}`;
const notebookSlug = (runId) => `asm-voice-run-${slugPart(runId)}`;
const later = (ms) => new Date(Date.now() + ms).toISOString();

function ownDataset(run) {
  const slug = datasetSlug(run.id);
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && KAGGLE_SLUG.test(slug) && run.dataset_ref === `${run.owner}/${slug}` ? slug : null;
}

const isOwnNotebookSlug = (slug, runId) => {
  const base = notebookSlug(runId);
  return KAGGLE_SLUG.test(String(slug ?? '')) && (slug === base || (slug.startsWith(`${base}-`) && /^\d{1,3}$/.test(slug.slice(base.length + 1))));
};

function ownNotebook(run) {
  const [owner, slug, extra] = String(run.kernel_ref ?? '').split('/');
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && owner === run.owner && extra === undefined && isOwnNotebookSlug(slug, run.id) ? slug : null;
}

/** data/voice/<run>: job files, downloads, log. */
function runDir(runId) {
  const root = path.join(paths.data, 'voice');
  const dir = path.join(root, String(runId));
  if (!/^[\w-]{1,60}$/.test(String(runId)) || !insideDir(root, dir)) throw new AppError('invalid', 'This voice run has an unsafe id');
  return dir;
}

function schedulePoll(db, runId, ms) {
  db.tx(() => {
    const n = (db.get('SELECT polls FROM voice_runs WHERE id = ?', runId)?.polls ?? 0) + 1;
    db.run('UPDATE voice_runs SET polls = ?, updated_at = ? WHERE id = ?', n, nowIso(), runId);
    enqueue(db, { type: 'voice.poll', payload: { runId }, runAfter: later(ms), idempotencyKey: `voice.poll:${runId}:${n}`, maxAttempts: 1 });
  });
}

const noTokenFor = (owner) => new AppError('kaggle_account_missing', `No saved Kaggle token belongs to ${owner} (Setup → Secrets)`, { retryable: false });

/** What Studio and the full-AI panel show of a run. */
export function publicVoiceRun(run) {
  return {
    id: run.id,
    status: run.status,
    step: run.engine === 'zonos' && run.status === 'uploading' ? 'running' : run.status, // nothing is uploaded
    error: run.error ?? null,
    startedAt: run.started_at ?? null,
    finishedAt: run.finished_at ?? null,
    kernelUrl: run.kernel_url ?? null,
    cancellable: CANCELLABLE.has(run.status),
    needsWords: run.status === 'failed' && run.result?.code === 'needs_words' ? asArray(run.result.words) : [], // the stop-and-ask list
    cleanupPending: run.cleanup && !run.cleanup.allVerified ? run.cleanup.pending ?? [] : [],
  };
}

const FAILED_PREFIX = 'Poori AI video: voice failed — ';

/** Set the item's state_reason on failure (so Studio shows why the full-AI flow stopped). */
function failItem(db, contentId, reason) {
  const short = String(reason ?? 'unknown').slice(0, 500);
  db.run("UPDATE content_items SET state_reason = ? WHERE id = ?", `${FAILED_PREFIX}${short}`, contentId);
}

/** A voice that starts again no longer "needs words": clear that reason on the video (and only that one). */
function clearNeedsWordsReason(db, contentId) {
  db.run('UPDATE content_items SET state_reason = NULL WHERE id = ? AND state_reason LIKE ?', contentId, `${FAILED_PREFIX}needs words%`);
}

/** End a run with its status and (on success) its cleanup receipt. */
function finish(db, run, { status, error = null, result = null }, cleanup) {
  const at = nowIso();
  updateRun(db, run.id, {
    status,
    error: error ? String(error).slice(0, 2000) : null,
    ...(result ? { result_json: JSON.stringify(result) } : {}),
    cleanup_json: JSON.stringify(cleanup),
    finished_at: at,
  });
  if (run.started_at && run.owner) recordUsage(db, { owner: run.owner, kind: 'voice', ref: run.id, startedAt: run.started_at, finishedAt: at });
  if (!cleanup.allVerified) schedulePoll(db, run.id, (cleanup.young ? 5 : 15) * MINUTE);
}

async function lookFirst(db, run, kaggle, { dataset, notebook }) {
  const seen = { dataset: Boolean(run.dataset_seen), notebook: Boolean(run.notebook_seen) };
  if (dataset && !seen.dataset) {
    seen.dataset = await kaggle.datasetStatus({ owner: run.owner, slug: dataset }).then(() => true, () => false);
    if (seen.dataset) updateRun(db, run.id, { dataset_seen: 1 });
  }
  if (notebook && !seen.notebook) {
    seen.notebook = await kaggle.kernelStatus({ owner: run.owner, slug: notebook }).then(() => true, () => false);
    if (seen.notebook) updateRun(db, run.id, { notebook_seen: 1 });
  }
  return seen;
}

async function cleanRun(db, run, kaggle) {
  const ds = run.dataset_ref ? ownDataset(run) : null;
  const nb = run.kernel_ref ? ownNotebook(run) : null;
  const ignored = [[run.dataset_ref, ds], [run.kernel_ref, nb]].filter(([ref, own]) => ref && !own).map(([ref]) => String(ref).slice(0, 120));
  const dataset = ds ? { slug: ds, created: true } : null;
  const notebook = nb ? { slug: nb, created: true } : null;
  if (!dataset && !notebook) return { at: nowIso(), ...NOTHING_MADE, ...(ignored.length ? { ignored } : {}) };
  if (!kaggle) {
    const what = [dataset && `${run.owner}/${ds}`, notebook && `${run.owner}/${nb}`].filter(Boolean).join(' and ');
    return { at: nowIso(), resources: [], pending: [`No token for ${run.owner}: delete ${what} in Kaggle → Your Work`], allVerified: false };
  }
  try {
    const seen = await lookFirst(db, run, kaggle, { dataset: ds, notebook: nb });
    const recent = (iso) => Date.now() - Date.parse(iso ?? run.updated_at) < YOUNG_MS;
    const young = { dataset: !seen.dataset && recent(run.submitted_at), notebook: !seen.notebook && recent(run.started_at ?? run.submitted_at) };
    const receipt = await cleanupKaggle({ kaggle, owner: run.owner, dataset, notebook, young });
    return { ...receipt, young: young.dataset || young.notebook, ...(ignored.length ? { ignored } : {}) };
  } catch (err) {
    return { at: nowIso(), resources: [], pending: [`Could not check Kaggle (${String(err?.message ?? err).slice(0, 200)}): retrying`], allVerified: false };
  }
}

async function failRun({ db, runId, reason, kaggle, log, result = null }) {
  const run = getVoiceRun(db, runId);
  log(`Voice run failed: ${reason}`, null, 'warn');
  if (kaggle) {
    const nb = ownNotebook(run);
    if (nb) {
      await kaggle.kernelOutput({ owner: run.owner, slug: nb })
        .then(({ log: text }) => { if (text) { fs.mkdirSync(runDir(runId), { recursive: true }); fs.writeFileSync(path.join(runDir(runId), 'run.log'), String(text).slice(-1_000_000)); } })
        .catch(() => {});
    }
  }
  finish(db, run, { status: 'failed', error: reason, result }, await cleanRun(db, run, kaggle));
  failItem(db, run.content_id, reason);
  return { status: 'failed', reason };
}

// ── Queue ────────────────────────────────────────────────────────────────────

/**
 * Queue an IndicF5 voice run for a content version.
 * Returns `{ runId }`.
 */
// Kaggle-based voice engines: the run stores the engine so dispatch can pick the right kernel.
// Exported for consumers that need to distinguish Kaggle-run engines from render-time engines.
export const KAGGLE_VOICE_ENGINES = new Set(['indicf5', 'voxcpm2']);
/** Every engine whose narration is made by a voice run, before the render: the Kaggle ones, and ZONOS on this laptop. */
export const VOICE_RUN_ENGINES = new Set([...KAGGLE_VOICE_ENGINES, 'zonos']);

export function queueVoiceRun(db, settings, secrets, { contentId, versionId, refAssetId, engine: engineOverride = null }) {
  assertNotHisWords(db, contentId); // his own words need no AI voice, and the notebook would get them
  // engine: explicit override wins (from full-ai voiceEngine), else settings provider, else 'indicf5'
  const rawProvider = engineOverride ?? settings.production?.voice?.provider ?? 'indicf5';
  const engine = VOICE_RUN_ENGINES.has(rawProvider) ? rawProvider : 'indicf5';
  if (engine === 'zonos') {
    const { missing } = zonosTools();
    if (missing.length) throw new AppError('zonos_missing', missing.join('; '), { status: 412 });
  } else if (!slotFor(settings, secrets, 'voice')) {
    throw new AppError('kaggle_token_missing', 'No Kaggle token is saved for voice runs (Setup → Secrets)', { status: 412, hint: 'Save a Kaggle API token in Setup → Secrets.' });
  }
  // M5: Both tables share the same Kaggle GPU slots — check combined count before inserting.
  if (engine !== 'zonos' && !slotsAvailable(db, settings)) {
    const max = settings?.risoReels?.maxKaggleVoiceRuns ?? 2;
    throw new AppError('kaggle_slots_full', `All ${max} Kaggle voice run slots are in use (including riso runs). Wait for one to finish.`, { status: 409 });
  }
  return db.tx(() => {
    const busy = db.get(`SELECT id FROM voice_runs WHERE content_id = ? AND status IN (${ACTIVE.map(() => '?').join(', ')})`, contentId, ...ACTIVE);
    if (busy) throw conflict('A voice run for this video is already active', 'Wait for it to finish, or cancel it first.');
    const id = newId('vr');
    const now = nowIso();
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, '[]', ?, ?, ?)",
      id, contentId, versionId, refAssetId ?? null, engine, now, now,
    );
    enqueue(db, { type: 'voice.transliterate', payload: { runId: id }, idempotencyKey: `voice.transliterate:${id}`, maxAttempts: 1 });
    clearNeedsWordsReason(db, contentId);
    db.audit('owner', 'voice.queue', contentId, { runId: id, versionId });
    return { runId: id };
  });
}

// ── Job: transliterateVoice ──────────────────────────────────────────────────

/**
 * voice.transliterate: call the LLM to get Devanagari/Roman token pairs for each scene's
 * narration, validate them, store in units_json, and advance to 'uploading'.
 * Injectable `call` defaults to the app's structuredCall (for tests).
 */
export async function transliterateVoice({ db, secrets, settings, runId, log = () => {}, call = null }) {
  const run = getVoiceRun(db, runId);
  if (!run || !['queued', 'transliterating'].includes(run.status)) return { skipped: run?.status ?? 'missing' };

  if (!advance(db, runId, ['queued', 'transliterating'], { status: 'transliterating' })) return { skipped: 'cancelled' };

  try {
    // Load the current version's package to get scene narrations.
    const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', run.version_id);
    if (!version) throw new Error('Content version not found');
    assertNotHisWords(db, run.content_id); // he may have recorded since the run was queued
    const pkg = JSON.parse(version.package_json);
    const scenes = (pkg.scenes ?? []).filter((s) => s.narration);

    // Segment the narration into 2-3-sentence units.
    const rawUnits = segmentUnits(scenes);

    // Injectable call: tests supply a fake; production uses structuredCall. The task names the
    // cost_ledger row (operation is NOT NULL: without it the voice run failed, 9 Dec).
    const ask = call ?? structuredCall;
    const callFn = (args) => ask({ db, secrets, settings, task: 'transliterate', contentId: run.content_id, ...args });

    // ZONOS: the dictionary first, the provider only for the words it lacks. The Kaggle engines keep the whole-line call.
    const translatedUnits = run.engine === 'zonos'
      ? await spellUnits(db, rawUnits, { engine: 'zonos', call: callFn, seedFile: path.join(paths.data, SEED_NAME), log })
      : await transliterate(rawUnits, scenes, { call: callFn });

    // Store units_json and advance to 'uploading'.
    if (!advance(db, runId, ['transliterating'], { status: 'uploading', units_json: JSON.stringify(translatedUnits) })) {
      return { skipped: 'cancelled' };
    }

    // Enqueue dispatchVoiceRun.
    enqueue(db, { type: 'voice.dispatch', payload: { runId }, idempotencyKey: `voice.dispatch:${runId}`, maxAttempts: 1 });
    log(`Voice run transliterated: ${translatedUnits.length} units`);
    return { runId, units: translatedUnits.length };
  } catch (err) {
    if (getVoiceRun(db, runId)?.status !== 'transliterating') return { skipped: 'cancelled' }; // he stopped it while the provider was answering
    // Words the dictionary and the provider could not spell: the run stops with the list (the raw provider error goes to the log only).
    const result = err instanceof NeedsWordsError ? { code: 'needs_words', words: err.words } : null;
    if (err.cause) log(`The helper that spells words did not answer: ${err.cause.message}`, null, 'warn');
    await failRun({ db, runId, reason: err.message, kaggle: null, log, result });
    return { status: 'failed', reason: err.message };
  }
}

// ── Job: dispatchVoiceRun ────────────────────────────────────────────────────

// VoxCPM2 runs longer (3 seeds × tightening × ASR) — allow 75 min.
const VOXCPM2_MAX_MINUTES = 75;

const indicf5KernelCode = () => fs.readFileSync(path.join(here, 'indicf5-kernel.py'), 'utf8');
const voxcpm2KernelCode = () => fs.readFileSync(path.join(here, 'voxcpm2-kernel.py'), 'utf8');

/** Select the right kernel source for the run's engine. */
const kernelCode = (engine) => (engine === 'voxcpm2' ? voxcpm2KernelCode() : indicf5KernelCode());

// A check this long after a ZONOS run starts: the job itself ends within 45 minutes, so by then it is done or the app lost it.
const LOCAL_CHECK_MS = 60 * MINUTE;

/** A ZONOS run: the narration is made here, inside the job ('uploading' = being made, so it can be cancelled between two lines). */
async function makeLocally({ db, run, log, local }) {
  const stopped = () => getVoiceRun(db, run.id)?.status !== 'uploading';
  const dir = runDir(run.id);
  schedulePoll(db, run.id, LOCAL_CHECK_MS);
  updateRun(db, run.id, { started_at: nowIso() });
  try {
    assertNotHisWords(db, run.content_id);
    const made = await makeZonosNarration({ units: run.units, dir, stopped, log, ...local });
    if (!made || !advance(db, run.id, ['uploading'], { status: 'downloading' })) return { skipped: 'cancelled' };
    const assetId = await storeNarration({ db, run, voPath: made.voPath, timeline: made.timeline });
    finish(db, run, { status: 'done', result: { assetId, scenes: made.timeline.scenes.length, takes: made.report } }, NOTHING_MADE);
    log(`Voice made on this laptop: ${made.timeline.scenes.length} scenes`);
    return { status: 'done', assetId };
  } catch (err) {
    if (getVoiceRun(db, run.id)?.status === 'cancelled') return { skipped: 'cancelled' };
    return failRun({ db, runId: run.id, reason: err.message, kaggle: null, log });
  } finally {
    // Windows may hold a file for a moment: a folder left behind never turns a finished voice into a failed job.
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (err) { log(`Voice scratch folder left behind: ${err.message}`, null, 'warn'); }
  }
}

/**
 * voice.dispatch: upload the reference clip and units file as a private Kaggle dataset,
 * then start the notebook. Mirrors ai-clips.js dispatchClipRun.
 */
export async function dispatchVoiceRun({ db, secrets, settings, runId, log = () => {}, client = null, local = {} }) {
  const run = getVoiceRun(db, runId);
  if (!run || !['uploading'].includes(run.status)) return { skipped: run?.status ?? 'missing' };
  if (run.engine === 'zonos') return makeLocally({ db, run, log, local });

  let kaggle = null;
  try {
    kaggle = client ?? await kaggleFor({ secrets, settings, role: 'voice' });
    if (!kaggle) throw noTokenFor('voice account');
    const owner = await kaggle.whoami();
    if (overBudget(db, settings, owner)) {
      throw new AppError('kaggle_quota', `Kaggle account ${owner} has nearly used this week's free GPU`, { retryable: false });
    }
    if (!advance(db, runId, ['uploading'], { status: 'uploading', owner })) return { skipped: 'cancelled' };

    // Get the reference clip path and transcript from the asset.
    const refAsset = run.ref_asset_id ? db.get('SELECT path, kind, voice_consent, meta_json FROM assets WHERE id = ?', run.ref_asset_id) : null;
    if (!refAsset) throw new Error('Voice reference clip not found (Setup → Voice → IndicF5 reference clip)');
    if (refAsset.kind !== 'voice_ref') throw new Error('The saved reference clip has an unexpected kind — upload a new one in Setup → Voice');
    if (!refAsset.voice_consent) throw new Error('The reference clip does not have voice consent — upload a new one in Setup → Voice');
    if (!fs.existsSync(refAsset.path)) throw new Error('Voice reference clip file is missing on disk');

    // Read the ref transcript: prefer asset meta (Fix 9), fall back to settings.
    const refMeta = parseJson(refAsset.meta_json, {});
    const refText = refMeta.refText || settings.production?.voice?.indicf5RefText || '';

    const dir = runDir(runId);
    fs.mkdirSync(dir, { recursive: true });

    const slug = datasetSlug(runId);
    const units = run.units;

    // Write units.json (with token pairs).
    const unitsFile = path.join(dir, 'units.json');
    fs.writeFileSync(unitsFile, JSON.stringify({ units }, null, 1));

    // Write run_meta.json: refText goes here, NOT in kernelEnvVars (which kaggle.js ignores).
    // The kernel reads it with json.load(open(find('run_meta.json')))['refText'].
    const metaFile = path.join(dir, 'run_meta.json');
    fs.writeFileSync(metaFile, JSON.stringify({ runId: run.id, contentId: run.content_id, versionId: run.version_id, refText }, null, 1));

    // Engine-specific upload: IndicF5 includes vocab.txt; VoxCPM2 does not.
    const isVoxcpm2 = run.engine === 'voxcpm2';
    assertNotHisWords(db, run.content_id); // asked again right before the words leave
    const [tokUnits, tokMeta, tokRef] = await Promise.all([
      kaggle.uploadFile(unitsFile, 'units.json'),
      kaggle.uploadFile(metaFile, 'run_meta.json'),
      kaggle.uploadFile(refAsset.path, 'ref.wav'),
    ]);
    const fileTokens = [tokUnits, tokMeta, tokRef];
    if (!isVoxcpm2) {
      // IndicF5 kernel verifies the vocab SHA-1 on startup.
      const vocabSrc = path.join(here, '..', 'voice', 'indicf5-vocab.txt');
      const tokVocab = await kaggle.uploadFile(vocabSrc, 'vocab.txt');
      fileTokens.push(tokVocab);
    }

    // Record dataset_ref before creating it.
    updateRun(db, runId, { dataset_ref: `${owner}/${slug}` });
    await kaggle.createDataset({
      owner, slug,
      title: `asm voice ${runId}`.slice(0, 50),
      fileTokens,
      description: VOICE_NOTE,
    });

    // Clean up local copies of the run data (reference clip stays in data/uploads).
    fs.rmSync(unitsFile, { force: true });
    fs.rmSync(metaFile, { force: true });

    const at = nowIso();
    if (!advance(db, runId, ['uploading'], { status: 'running', submitted_at: at, result_json:JSON.stringify({expectedCandidateManifestVersion:1}) })) {
      updateRun(db, runId, { submitted_at: at });
      return { skipped: 'cancelled' };
    }

    // Start the notebook — engine-specific kernel, timeout, and env vars.
    const nb = notebookSlug(runId);
    updateRun(db, runId, { kernel_ref: `${owner}/${nb}` });
    const timeoutSeconds = isVoxcpm2 ? VOXCPM2_MAX_MINUTES * 60 : VOICE_MAX_MINUTES * 60;
    // IndicF5 env vars: SEEDS, NFE, SPEED, CFG. VoxCPM2: SEEDS, CFG only (no speed control).
    const kernelEnvVars = isVoxcpm2
      ? [
          { key: 'SEEDS', value: '7,21,42' },
          { key: 'CFG', value: '2.0' },
        ]
      : [
          { key: 'SEEDS', value: '7,21,42' },
          { key: 'NFE', value: '32' },
          { key: 'SPEED', value: '1.0' },
          { key: 'CFG', value: '2.0' },
        ];
    let r;
    try {
      r = await kaggle.saveKernel({
        owner, slug: nb,
        title: `asm voice run ${slugPart(runId)}`,
        code: kernelCode(run.engine),
        datasets: [`${owner}/${slug}`],
        machineShape: 'NvidiaTeslaT4',
        timeoutSeconds,
        kernelEnvVars,
      });
    } catch (err) {
      if (GPU_BUSY.test(String(err?.message))) {
        // Revert to 'uploading' so the next dispatch attempt can retry saveKernel.
        advance(db, runId, ['running'], { status: 'uploading' });
        const retries = (db.get('SELECT poll_errors FROM voice_runs WHERE id = ?', runId)?.poll_errors ?? 0) + 1;
        updateRun(db, runId, { poll_errors: retries });
        if (retries >= MAX_GPU_RETRIES) {
          await failRun({ db, runId, reason: `GPU busy — no free Kaggle GPU found after ${MAX_GPU_RETRIES} tries (try again later)`, kaggle, log });
          return { status: 'failed', reason: 'GPU busy' };
        }
        const waitMin = GPU_RETRY_WAIT_MIN[retries - 1] ?? 30;
        log(`GPU busy (${retries}/${MAX_GPU_RETRIES}), voice.dispatch retry in ${waitMin} min`);
        enqueue(db, { type: 'voice.dispatch', payload: { runId }, runAfter: later(waitMin * MINUTE), idempotencyKey: `voice.dispatch:${runId}:retry:${retries}`, maxAttempts: 1 });
        return { status: 'uploading', waiting: 'free Kaggle GPU', retry: retries };
      }
      throw err;
    }

    const [refOwner, refSlug] = String(r?.ref ?? '').split('/').filter(Boolean).slice(-2);
    const kernelRef = refOwner === owner && isOwnNotebookSlug(refSlug, runId) ? `${refOwner}/${refSlug}` : `${owner}/${nb}`;
    const started = nowIso();
    if (!advance(db, runId, ['running'], { status: 'running', kernel_ref: kernelRef, kernel_url: `https://www.kaggle.com/code/${kernelRef}`, started_at: started, poll_errors: 0 })) {
      updateRun(db, runId, { kernel_ref: kernelRef, started_at: started });
      return { status: 'cancelled' };
    }
    schedulePoll(db, runId, 2 * MINUTE);
    log(`Voice run on Kaggle as ${owner}: https://www.kaggle.com/code/${kernelRef}`);
    return { runId, owner, status: 'running' };
  } catch (err) {
    await failRun({ db, runId, reason: err.message, kaggle, log });
    throw new IntegrationError(`Voice run could not start: ${err.message}`, { hint: err.hint ?? null });
  }
}

// ── Job: pollVoiceRun ────────────────────────────────────────────────────────

/** Keep a finished narration (vo.wav + its timeline) as the video's voice_narration asset, and let the video carry on. Returns the asset id. */
async function storeNarration({ db, run, voPath, timeline, voiceCandidates = null }) {
  // Compute narration fingerprint from the version's scenes so render-time lookup
  // works even after the storyboard and approval add later versions.
  let fp = null;
  try {
    const vRow = db.get('SELECT package_json FROM content_versions WHERE id = ?', run.version_id);
    if (vRow) {
      const vPkg = JSON.parse(vRow.package_json);
      fp = narrationFingerprint(vPkg.scenes ?? []);
    }
  } catch { /* fingerprint is optional — render falls back to missing-narration error */ }

  // Store vo.wav as a voice_narration asset.
  const assetId = newId('ast');
  const destPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.renameSync(voPath, destPath);
  const voSha = await sha256File(destPath);
  const meta = {
    versionId: run.version_id,
    scenes: timeline.scenes,
    words: timeline.words ?? {},
    runId: run.id,
    ...(voiceCandidates ? { voiceCandidates } : {}),
    ...(fp ? { narrationFingerprint: fp } : {}),
  };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
      usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked,
      content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', ?, 'vo.wav', ?, 'generated', NULL, NULL,
             'owned', NULL, '["youtube","instagram"]', 1, 0, 1, ?, ?, ?)`,
    assetId, destPath, voSha, run.content_id, nowIso(), JSON.stringify(meta),
  );

  // Enqueue fullai.next.
  runBack(db, { contentId: run.content_id, kind: 'voice', runId: run.id, ok: true });
  return assetId;
}

/** Download the notebook's output files and store the narration as an asset. */
async function importRun({ db, settings, run, kaggle, log }) {
  if (!advance(db, run.id, ['running', 'downloading'], { status: 'downloading' })) return { skipped: getVoiceRun(db, run.id)?.status ?? 'missing' };
  const dir = runDir(run.id);
  fs.mkdirSync(dir, { recursive: true });
  const nb = ownNotebook(run);
  let candidateOutputs = run.result?.expectedCandidateManifestVersion===1;
  try {
    const { files } = await kaggle.kernelOutput({ owner: run.owner, slug: nb });
    candidateOutputs ||= (files ?? []).some(f => f.name === 'voice_candidates.json');
    const expected = new Set(['vo.wav', 'vo_timeline.json', 'report.json']);
    const fileMap = Object.fromEntries((files ?? []).filter((f) => expected.has(f.name)).map((f) => [f.name, f.url]));

    if (!fileMap['vo.wav'] || !fileMap['vo_timeline.json']) {
      if (candidateOutputs) throw new Error('Kernel candidate outputs exist but the joined narration or timeline is missing');
      return failRun({ db, runId: run.id, reason: 'kernel did not produce vo.wav or vo_timeline.json', kaggle, log });
    }

    const voPath = path.join(dir, 'vo.wav');
    const tlPath = path.join(dir, 'vo_timeline.json');
    const rptPath = path.join(dir, 'report.json');
    await kaggle.download(fileMap['vo.wav'], voPath, 200 * 1024 ** 2);
    await kaggle.download(fileMap['vo_timeline.json'], tlPath, 2 * 1024 ** 2);
    if (fileMap['report.json']) await kaggle.download(fileMap['report.json'], rptPath, 1 * 1024 ** 2).catch(() => {});
    if (fs.existsSync(rptPath) && parseJson(fs.readFileSync(rptPath,'utf8'),{})?.candidateManifestVersion === 1) {
      candidateOutputs = true;
      if (!(files ?? []).some(f=>f.name==='voice_candidates.json')) throw new Error('The candidate manifest is missing from a run that promised preserved takes');
    }
    if (candidateOutputs && !(files ?? []).some(f=>f.name==='voice_candidates.json')) throw new Error('The promised candidate manifest was not recovered; retain this private run');

    // Validate the timeline.
    const timeline = parseJson(fs.readFileSync(tlPath, 'utf8'), null);
    if (!timeline || !Array.isArray(timeline.scenes)) {
      if (candidateOutputs) throw new Error('vo_timeline.json is invalid; retain candidate outputs for recovery');
      return failRun({ db, runId: run.id, reason: 'vo_timeline.json is invalid', kaggle, log });
    }
    // Preserve and verify every bounded line candidate before private cloud output cleanup.
    const voiceCandidates = await importVoiceCandidates({db,run,files:files ?? [],kaggle,dir});
    if (voiceCandidates) verifyCandidateNarration(db,voPath,timeline,voiceCandidates);

    const assetId = await storeNarration({ db, run, voPath, timeline, voiceCandidates });

    // report.json is optional — it holds Kaggle stats; the narration is already safe.
    let report = {};  // eslint-disable-line no-unused-vars
    try {
      if (fs.existsSync(rptPath)) {
        report = parseJson(fs.readFileSync(rptPath, 'utf8').replace(/undefined/g, 'null'), null) ?? {};
      }
    } catch { /* report is informational only */ }

    finish(db, run, { status: 'done', result: { assetId, scenes: timeline.scenes.length } }, await cleanRun(db, run, kaggle));

    log(`Voice run done: ${timeline.scenes.length} scenes, asset ${assetId}`);
    return { status: 'done', assetId };
  } catch (err) {
    if (candidateOutputs) {
      const reason = `Voice output recovery needs attention: ${String(err.message).slice(0,500)}. Private run retained; no cleanup was attempted.`;
      updateRun(db,run.id,{status:'failed',error:reason,finished_at:nowIso(),cleanup_json:JSON.stringify({allVerified:false,retainedForRecovery:true,pending:['Private candidate outputs retained until every local file is verified.']})});
      if (run.started_at && run.owner) recordUsage(db,{owner:run.owner,kind:'voice',ref:run.id,startedAt:run.started_at,finishedAt:nowIso()});
      failItem(db,run.content_id,reason);
      log(reason,null,'warn');
      return {status:'failed',retainedForRecovery:true};
    }
    return failRun({ db, runId: run.id, reason: err.message, kaggle, log });
  } finally {
    // Clean up temporary downloads.
    for (const f of ['vo_timeline.json', 'report.json']) {
      fs.rmSync(path.join(dir, f), { force: true });
    }
  }
}

function notYet(db, run, err, young) {
  if (err?.code !== 'kaggle_auth' || !young) throw err;
  schedulePoll(db, run.id, 30 * SECOND);
  return { status: run.status, waiting: 'Kaggle is still creating it' };
}

async function watchNotebook({ db, settings, run, kaggle, log }) {
  const ran = Date.now() - Date.parse(run.started_at ?? run.submitted_at ?? run.created_at);
  const nb = ownNotebook(run);
  if (!nb) return failRun({ db, runId: run.id, reason: 'this run names a notebook this app did not make: left alone', kaggle, log });
  let status;
  let failureMessage;
  try {
    ({ status, failureMessage } = await kaggle.kernelStatus({ owner: run.owner, slug: nb }));
  } catch (err) {
    return notYet(db, run, err, ran < YOUNG_MS);
  }
  if (!run.notebook_seen) updateRun(db, run.id, { notebook_seen: 1 });
  if (status === 'COMPLETE') return importRun({ db, settings, run, kaggle, log });
  if (['ERROR', 'CANCEL_REQUESTED', 'CANCEL_ACKNOWLEDGED'].includes(status)) {
    const said = failureMessage ? String(failureMessage).replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').replace(/[^\w .,:;()%'-]/g, '').trim().slice(0, 200) : '';
    return failRun({ db, runId: run.id, reason: `Kaggle run stopped (${status}${said ? `: ${said}` : ''})`, kaggle, log });
  }
  if (ran > (VOICE_MAX_MINUTES + LATE_MINUTES) * MINUTE) {
    return failRun({ db, runId: run.id, reason: `Kaggle took longer than ${VOICE_MAX_MINUTES} minutes`, kaggle, log });
  }
  updateRun(db, run.id, { poll_errors: 0 });
  schedulePoll(db, run.id, 2 * MINUTE);
  return { status: run.status, waiting: status };
}

async function settle({ db, secrets, run, log, client }) {
  if (run.cleanup?.retainedForRecovery) return { skipped:run.status,retainedForRecovery:true };
  const first = run.status === 'cancelled' && !run.cleanup;
  if (!first && (!run.cleanup || run.cleanup.allVerified || run.cleanup.leftToHim)) return { skipped: run.status };
  const age = Date.now() - Date.parse(run.finished_at ?? run.updated_at);
  if (!first && !(age >= 0 && age <= CLEANUP_RETRY_MS)) {
    throw new AppError('voice_cleanup_pending', `Kaggle still holds files of voice run ${run.id} after a day of retries`, { retryable: false });
  }
  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  const cleanup = await cleanRun(db, run, kaggle);
  if (first) finish(db, run, { status: 'cancelled' }, cleanup);
  else {
    updateRun(db, run.id, { cleanup_json: JSON.stringify(cleanup) });
    if (!cleanup.allVerified) schedulePoll(db, run.id, (cleanup.young ? 5 : 15) * MINUTE);
  }
  log(cleanup.allVerified ? 'Voice run: Kaggle files deleted (verified)' : `Voice run: clean-up pending: ${cleanup.pending?.join(' | ')}`, null, cleanup.allVerified ? 'info' : 'warn');
  return { status: run.status, cleanup: cleanup.allVerified ? 'verified' : 'pending' };
}

async function lostStart({ db, secrets, run, log, client }) {
  const live = db.get("SELECT id FROM jobs WHERE type IN ('voice.transliterate','voice.dispatch') AND status IN ('queued','running','paused') AND payload_json = ?", JSON.stringify({ runId: run.id }));
  if (live) return { skipped: 'start is still to come' };
  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  return failRun({ db, runId: run.id, reason: 'start was interrupted (app stopped or restored): ask for the voice run again', kaggle, log });
}

/**
 * voice.poll: move the run along (dataset ready → notebook → done → asset stored), or clean up.
 */
export async function pollVoiceRun({ db, secrets, settings, runId, log = () => {}, client = null }) {
  const run = getVoiceRun(db, runId);
  if (!run) return { skipped: 'missing' };
  if (FINISHED.has(run.status)) return settle({ db, secrets, run, log, client });
  if (['queued', 'transliterating', 'uploading'].includes(run.status)) return lostStart({ db, secrets, run, log, client });
  let kaggle = null;
  try {
    kaggle = client ?? await kaggleForOwner({ db, secrets, owner: run.owner });
    if (!kaggle) return await failRun({ db, runId, reason: noTokenFor(run.owner).message, kaggle: null, log });
    return await watchNotebook({ db, settings, run, kaggle, log });
  } catch (err) {
    const errors = (db.get('SELECT poll_errors FROM voice_runs WHERE id = ?', runId)?.poll_errors ?? 0) + 1;
    if (err?.code === 'kaggle_auth' || err?.code === 'kaggle_token_missing' || errors >= MAX_POLL_ERRORS) {
      return failRun({ db, runId, reason: err.message, kaggle, log });
    }
    updateRun(db, runId, { poll_errors: errors });
    advance(db, runId, ['downloading'], { status: 'running' });
    log(`Kaggle check failed (${errors}/${MAX_POLL_ERRORS}), retrying: ${err.message}`, null, 'warn');
    schedulePoll(db, runId, 2 * MINUTE);
    return { retrying: errors };
  }
}
