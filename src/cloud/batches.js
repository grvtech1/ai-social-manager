// Cloud rendering on Kaggle. Videos that need a render are collected for a few minutes (so a
// recording session becomes one batch), packed into one job file, uploaded as a private Kaggle
// dataset, rendered by a private Kaggle notebook on a free GPU, and filed back like laptop renders.
// Every step is a short job: the laptop's single worker is never held while Kaggle works.
// If anything fails, the videos are rendered on this PC instead (Setup → Cloud rendering).
import crypto from 'node:crypto';
import { insideDir } from '../core/safe-paths.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../config.js';
import { enqueue } from '../jobs/queue.js';
import { waitsForJoin } from '../content/editor-source.js';
import { holdIfWaiting, planHeldFor } from '../content/presenter-actions.js';
import { currentVersion } from '../content/store.js';
import { canReuseRender } from '../media/render.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { AppError, IntegrationError, conflict } from '../core/errors.js';
import { buildCloudBundle, BUNDLE_FILE } from './bundle.js';
import { promisedLimits } from './render-promise.js';
import { hearForCloud } from './prehear.js';
import { KAGGLE_SLUG } from './kaggle.js';
import { kaggleFor, kaggleForOwner, overBudget, slotFor } from './accounts.js';
import { importCloudResults, RESULT_FILE } from './import.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_PER_BATCH = 12; // ~10 min each keeps a batch well inside Kaggle's 12-hour session
const ACTIVE = ['uploading', 'processing', 'running', 'importing'];
const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
const MAX_POLL_ERRORS = 10;
// A batch still collecting with no activity for this long lost its dispatch (its requests are
// old): it is closed without uploading, and anything still unrendered is rendered on this PC.
const ORPHAN_HOURS = 12;
// Kaggle's answer when its GPU notebooks are all in use ("Maximum batch GPU session count of 2 reached.").
const GPU_BUSY = /GPU session count/i;
const SECOND = 1000;
const CLEANUP_RETRY_MS = 24 * 3600 * SECOND;   // a clean-up still unconfirmed after a day stops retrying and says so once

// On when he turned the cloud on and a token is saved for the job type's account (or account 1).
export const cloudConfigured = (settings, secrets, role = 'render') => Boolean(settings.cloud?.enabled && slotFor(settings, secrets, role));

const decode = (row) => (row ? { ...row, contentIds: parseJson(row.content_ids_json, []), sent: parseJson(row.sent_json, []), result: parseJson(row.result_json, null), cleanupPending: parseJson(row.cleanup_pending_json, null) } : null);
export const getBatch = (db, id) => decode(db.get('SELECT * FROM cloud_batches WHERE id = ?', id));
export const listBatches = (db, limit = 20) => db.all('SELECT * FROM cloud_batches ORDER BY created_at DESC LIMIT ?', limit).map(decode);

function update(db, id, fields) {
  const cols = Object.keys(fields);
  db.run(`UPDATE cloud_batches SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map((c) => fields[c]), nowIso(), id);
}

const later = (ms) => new Date(Date.now() + ms).toISOString();
const datasetSlug = (batchId) => `asm-job-${batchId.replace(/_/g, '-')}`.toLowerCase();

/**
 * This install's own notebook on Kaggle ("asm render <id>" → slug asm-render-<id>; Kaggle derives
 * the slug from the title). The id is made once and kept in the database, so the app only ever
 * replaces or deletes a notebook it made — never one of yours, nor another install's.
 */
export function kernelName(db) {
  const row = db.get("SELECT value_json FROM settings WHERE key = 'cloud_install'");
  let id = parseJson(row?.value_json, null)?.id;
  if (!/^[0-9a-f]{8}$/.test(id ?? '')) {
    id = crypto.randomBytes(4).toString('hex');
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('cloud_install', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at", JSON.stringify({ id }), nowIso());
  }
  return { slug: `asm-render-${id}`, title: `asm render ${id}` };
}
const kernelSlugOf = (batch) => batch.kernel_ref?.split('/')[1] ?? null;

/** What a run reports about its machine, kept to known, short fields (it is shown in Setup). */
function machineInfo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
  const steps = Object.fromEntries(Object.entries(raw.steps ?? {}).filter(([k, v]) => /^[\w ]{1,40}$/.test(k) && Number.isFinite(v)).slice(0, 12));
  return { gpu: text(raw.gpu, 100), gpuUsed: raw.gpuUsed === true, node: text(raw.versions?.node, 100), ffmpeg: text(raw.versions?.ffmpeg, 200), steps };
}

/** Add a video to the batch being collected; its upload starts after the batch delay. Returns the batch id. */
export function queueCloudRender(db, settings, contentId) {
  return db.tx(() => {
    let row = db.get("SELECT * FROM cloud_batches WHERE status = 'collecting' ORDER BY created_at LIMIT 1");
    if (row && parseJson(row.content_ids_json, []).length >= MAX_PER_BATCH && !parseJson(row.content_ids_json, []).includes(contentId)) {
      db.run("UPDATE cloud_batches SET status = 'collecting_full', updated_at = ? WHERE id = ?", nowIso(), row.id);
      enqueue(db, { type: 'cloud.dispatch', payload: { batchId: row.id }, idempotencyKey: `cloud.dispatch:${row.id}:full` });
      row = null;
    }
    if (!row) {
      const id = newId('cb');
      db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES (?, 'kaggle', 'collecting', '[]', ?, ?)", id, nowIso(), nowIso());
      row = db.get('SELECT * FROM cloud_batches WHERE id = ?', id);
    }
    const ids = parseJson(row.content_ids_json, []);
    if (!ids.includes(contentId)) db.run('UPDATE cloud_batches SET content_ids_json = ?, updated_at = ? WHERE id = ?', JSON.stringify([...ids, contentId]), nowIso(), row.id);
    // One pending dispatch per batch (requests within the delay share it). If the batch's earlier
    // dispatch already ran and it is still collecting (it waited behind another batch), a new one
    // is queued: before 7 Oct 2026 the same key blocked it and the batch never left "collecting".
    enqueue(db, { type: 'cloud.dispatch', payload: { batchId: row.id }, runAfter: later(settings.cloud.batchDelayMinutes * 60 * SECOND), idempotencyKey: `cloud.dispatch:${row.id}`, allowRepeat: true });
    return row.id;
  });
}

/**
 * Scheduler safety net: every batch still collecting gets a dispatch job if none is pending.
 * dispatchBatch then sends it, or closes it when it has been orphaned for hours. Returns how many.
 */
export function reviveOrphanBatches(db) {
  let revived = 0;
  for (const { id } of db.all("SELECT id FROM cloud_batches WHERE status IN ('collecting', 'collecting_full')")) {
    const live = db.get("SELECT id FROM jobs WHERE type = 'cloud.dispatch' AND status IN ('queued', 'running', 'paused') AND payload_json = ?", JSON.stringify({ batchId: id }));
    if (live) continue;
    enqueue(db, { type: 'cloud.dispatch', payload: { batchId: id }, idempotencyKey: `cloud.dispatch:${id}:revive`, allowRepeat: true });
    revived += 1;
  }
  // A batch that is past dispatching (processing/running/importing) also needs a poll driver.
  // This covers the window between "status = processing" and the first schedulePoll when a crash
  // occurs, as well as any future scenario where the poll job disappears unexpectedly.
  for (const { id } of db.all("SELECT id FROM cloud_batches WHERE status IN ('processing', 'running', 'importing')")) {
    const live = db.get("SELECT id FROM jobs WHERE type = 'cloud.poll' AND status IN ('queued', 'running', 'paused') AND payload_json = ?", JSON.stringify({ batchId: id }));
    if (live) continue;
    const n = db.get('SELECT polls FROM cloud_batches WHERE id = ?', id)?.polls ?? 0;
    enqueue(db, { type: 'cloud.poll', payload: { batchId: id }, idempotencyKey: `cloud.poll:${id}:revive:${n}`, allowRepeat: true });
    revived += 1;
  }
  return revived;
}

function schedulePoll(db, batchId, ms) {
  db.tx(() => {
    const n = db.get('SELECT polls FROM cloud_batches WHERE id = ?', batchId)?.polls ?? 0;
    db.run('UPDATE cloud_batches SET polls = ?, updated_at = ? WHERE id = ?', n + 1, nowIso(), batchId);
    enqueue(db, { type: 'cloud.poll', payload: { batchId }, runAfter: later(ms), idempotencyKey: `cloud.poll:${batchId}:${n + 1}`, maxAttempts: 1 });
  });
}

/**
 * The Kaggle client for a batch: a new batch goes to the account chosen for renders; a batch already on Kaggle is
 * always checked, read and cleaned up with the token of the account it ran on (`owner`), whatever is chosen now —
 * or null when no saved token belongs to that account (another account's token would see its files as "gone").
 */
async function clientFor({ db, secrets, settings, owner = null }, injected) {
  if (injected) return injected;
  if (owner) return kaggleForOwner({ db, secrets, owner });
  return kaggleFor({ secrets, settings, role: 'render' });
}
const noTokenFor = (owner) => new AppError('kaggle_account_missing', `No saved Kaggle token belongs to ${owner}, the account this batch is on (Setup → Secrets)`, { retryable: false });

/** Render on this PC instead: each video of the batch whose script is unchanged and still unrendered. */
function fallBackToLaptop(db, settings, batch, contentIds, log) {
  if (!settings.cloud.fallbackToLaptop) return [];
  const sent = new Map(batch.sent.map((s) => [s.contentId, s.versionId]));
  const queued = [];
  for (const contentId of contentIds) {
    const item = db.get('SELECT state, current_version_id FROM content_items WHERE id = ?', contentId);
    if (!item?.current_version_id || LOCKED.has(item.state)) continue;
    const versionId = item.current_version_id;
    if (sent.has(contentId) && sent.get(contentId) !== versionId) continue; // a newer version has its own render request
    if (db.get("SELECT id FROM renders WHERE version_id = ? AND status = 'succeeded'", versionId)) continue;
    if (holdIfWaiting(db, settings, contentId)) continue; // no voice recording yet: held, rendered when it arrives (9 Dec: 14 failed renders)
    enqueue(db, { type: 'content.render', payload: { contentId, chain: true, local: true }, idempotencyKey: `render-local:${versionId}:${batch.id}`, maxAttempts: 2 });
    queued.push(contentId);
  }
  if (queued.length) log(`rendering ${queued.length} video(s) on this PC instead`);
  return queued;
}

/** A recording in this video was promised "this laptop" (it arrived while the batch waited): the video is made here, whatever the fallback setting says. */
function makeHere(db, settings, batchId, contentId, versionId, log) {
  log('a video of this batch is made on this PC: the page said its recording stays on this laptop');
  if (holdIfWaiting(db, settings, contentId)) return;
  // The change that brought the recording may have asked for this render already, or made it.
  if (db.get("SELECT id FROM jobs WHERE type = 'content.render' AND status IN ('queued', 'running', 'paused') AND json_extract(payload_json, '$.contentId') = ?", contentId)) return;
  if (canReuseRender(db, settings, contentId)) return;
  enqueue(db, { type: 'content.render', payload: { contentId, chain: true, local: true }, idempotencyKey: `render-local:${versionId}:${batchId}`, maxAttempts: 2 });
}

/** The batch ends with nothing to send. The job file a cut-off attempt left on Kaggle (his recordings) is checked like any other batch's, until it is gone. */
async function endEmpty({ db, settings, batchId, kaggle, log }) {
  const batch = getBatch(db, batchId);
  const { allVerified } = batch.dataset_ref ? await verifiedCleanUp(kaggle, db, batch, settings, log) : { allVerified: true };
  update(db, batchId, { status: 'done', finished_at: nowIso(), content_ids_json: '[]', result_json: JSON.stringify({ outcomes: [] }) });
  if (!allVerified) schedulePoll(db, batchId, 5 * 60 * SECOND);
  return { empty: true };
}

const runLogFile = (batchId) => path.join(paths.data, 'cloud', batchId, 'run.log');

/** Keep the notebook's log on this PC (data/cloud/<batch>/run.log): the notebook itself is deleted afterwards. */
async function saveRunLog(kaggle, batch, runLog = null) {
  if (runLog === null && !kernelSlugOf(batch)) return;
  const text = runLog ?? (await kaggle.kernelOutput({ owner: batch.owner, slug: kernelSlugOf(batch) }).catch(() => ({ log: '' }))).log;
  if (!text) return;
  fs.mkdirSync(path.dirname(runLogFile(batch.id)), { recursive: true });
  fs.writeFileSync(runLogFile(batch.id), String(text).slice(-1_000_000));
}

/**
 * After a batch, the job file (it holds your recordings) and the notebook (it holds the rendered
 * videos) are deleted from Kaggle, unless Setup says to keep them.
 *
 * Each resource is deleted then immediately looked up. Kaggle answers 403 (not 404) for items
 * that no longer exist, so a non-retryable error on lookup means gone. If any resource cannot
 * be confirmed gone, the pending list is stored durably on the batch row and a cloud.poll job
 * is scheduled to retry (up to the usual max-wait limit).
 */
async function verifiedCleanUp(kaggle, db, batch, settings, log) {
  if (settings.cloud.keepOnKaggle || !batch.owner) {
    update(db, batch.id, { cleanup_verified_at: nowIso() });
    return { notes: [], allVerified: true };
  }
  const pending = await confirmGone(kaggle, batch);
  recordCleanup(db, batch, pending, log);
  return { notes: pending, allVerified: pending.length === 0 };
}

/**
 * Retry path (cloud.poll on a finished batch with pending cleanup): the same check as after the batch, so an item
 * that is still there is deleted again, and one the first delete already removed is simply confirmed gone.
 * Returns true when all are confirmed gone.
 */
async function retryCleanupVerify(kaggle, db, batch, log) {
  const pending = await confirmGone(kaggle, batch);
  recordCleanup(db, batch, pending, log);
  return pending.length === 0;
}

/**
 * The job file (his recordings) and the notebook, each confirmed gone: looked up first, deleted if still there,
 * looked up again. Kaggle answers 401 and 403 alike (kaggle_auth) and also 403 for an item that no longer exists,
 * so "gone" is only trusted after the token itself was accepted (whoami): an expired or revoked token must never
 * read as "deleted" (review 13 Oct). Returns the list of what is still to do (empty = verified).
 */
async function confirmGone(kaggle, batch) {
  let who;
  try {
    who = await kaggle.whoami();
  } catch (err) {
    return [`Kaggle did not accept the token, so the clean-up of ${batch.dataset_ref ?? batch.id} could not be checked (${String(err.message).slice(0, 160)}) — it is retried; or delete it in Kaggle → Your Work`];
  }
  // Another account's token sees the owner's private items as 403 = "gone" without deleting anything.
  if (who !== batch.owner) {
    return [`The Kaggle token now belongs to ${who}, but this batch's files are on ${batch.owner}: delete ${[batch.dataset_ref, batch.kernel_ref].filter(Boolean).join(' and ')} in that account's Kaggle → Your Work (or put its token back)`];
  }
  // A dataset Kaggle is still creating also answers 403 ("not visible yet"), which would read as deleted: within
  // 10 minutes of the batch's last change the delete is tried but nothing is confirmed; the next poll checks again.
  const young = Date.now() - Date.parse(batch.submitted_at ?? batch.updated_at ?? batch.created_at) < 10 * 60 * SECOND;
  const items = [];
  if (batch.dataset_ref) {
    const [owner, slug] = batch.dataset_ref.split('/');
    items.push({ what: 'dataset', ref: batch.dataset_ref, lookup: () => kaggle.datasetStatus({ owner, slug }), remove: () => kaggle.deleteDataset({ owner, slug }) });
  }
  const kSlug = kernelSlugOf(batch);
  if (kSlug) {
    items.push({ what: 'notebook', ref: batch.kernel_ref ?? `${batch.owner}/${kSlug}`, lookup: () => kaggle.kernelStatus({ owner: batch.owner, slug: kSlug }), remove: () => kaggle.deleteKernel({ owner: batch.owner, slug: kSlug }) });
  }
  const pending = [];
  for (const item of items) {
    try {
      if (!(await ensureGone(item.lookup, item.remove, young))) pending.push(`Kaggle ${item.what} ${item.ref} is still listed — delete it in Kaggle → Your Work`);
      else if (young) pending.push(`Kaggle ${item.what} ${item.ref} was only just created; it is checked again in a few minutes`);
    } catch (err) {
      pending.push(`Could not check Kaggle ${item.what} ${item.ref}: ${String(err.message).slice(0, 200)} — delete it in Kaggle → Your Work`);
    }
  }
  return pending;
}

/**
 * true when Kaggle no longer finds the item; a dropped connection throws. Normally looked up first and deleted only
 * if still there (a second delete of a removed item would answer 403); `deleteFirst` (a just-created item that may
 * not be visible yet) always tries the delete, ignoring "not found / refused".
 */
async function ensureGone(lookup, remove, deleteFirst = false) {
  const missing = async () => {
    try {
      await lookup();
      return false;
    } catch (err) {
      if (err?.retryable) throw err;
      return true;
    }
  };
  if (deleteFirst) {
    try {
      await remove();
    } catch (err) {
      if (err?.retryable) throw err;
    }
    return missing();
  }
  if (await missing()) return true;
  await remove();
  return missing();
}

function recordCleanup(db, batch, pending, log) {
  if (pending.length === 0) {
    update(db, batch.id, { cleanup_verified_at: nowIso(), cleanup_pending_json: null });
    return;
  }
  update(db, batch.id, { cleanup_pending_json: JSON.stringify(pending) });
  for (const p of pending) log(`WARNING: ${p}`, null, 'warn');
}

/** The local job file (your recordings again) is not needed once the batch is over; the run log stays. */
function removeLocalJob(batchId) {
  const root = path.join(paths.data, 'cloud');
  const dir = path.join(root, String(batchId));
  // A batch id comes from the database (a restored backup included): never delete outside data/cloud.
  if (!/^[\w-]+$/.test(String(batchId)) || !insideDir(root, dir)) return;
  for (const f of [BUNDLE_FILE, 'job.json', 'out']) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
}

async function failBatch({ db, settings, batchId, reason, kaggle, log }) {
  const batch = getBatch(db, batchId);
  log(`cloud render failed: ${reason}`);
  if (kaggle && batch.kernel_ref) await saveRunLog(kaggle, batch).catch(() => {});
  let cleanup;
  if (kaggle) cleanup = await verifiedCleanUp(kaggle, db, batch, settings, log);
  else if (!settings.cloud.keepOnKaggle && (batch.dataset_ref || batch.kernel_ref)) {
    // No usable token (missing / refused): the files are still on Kaggle, so this is recorded and retried, never skipped.
    const pending = [`No Kaggle token to clean up ${[batch.dataset_ref, batch.kernel_ref].filter(Boolean).join(' and ')} — it is retried; or delete them in Kaggle → Your Work`];
    recordCleanup(db, batch, pending, log);
    cleanup = { notes: pending, allVerified: false };
  } else cleanup = { notes: [], allVerified: true };
  const { notes, allVerified } = cleanup;
  removeLocalJob(batchId);
  // The fallback renders and the batch's end are written together.
  const local = db.tx(() => {
    const queued = fallBackToLaptop(db, settings, batch, batch.sent.length ? batch.sent.map((s) => s.contentId) : batch.contentIds, log);
    update(db, batchId, { status: 'failed', error: String(reason).slice(0, 2000), finished_at: nowIso(), result_json: JSON.stringify({ fallback: queued, notes }) });
    return queued;
  });
  if (!allVerified) schedulePoll(db, batchId, 5 * 60 * SECOND);
  return { failed: true, reason, fallback: local };
}

/** cloud.dispatch: pack the batch, upload it to Kaggle as a private dataset, then wait for it to be ready. */
export async function dispatchBatch({ db, secrets, settings, batchId, log = () => {}, client = null }) {
  const batch = getBatch(db, batchId);
  // 'uploading' here means an earlier attempt was cut off (PC asleep or restarted): it starts again.
  if (!batch || !['collecting', 'collecting_full', 'uploading'].includes(batch.status)) return { skipped: batch?.status ?? 'missing' };
  // Nothing is uploaded for a batch that was orphaned for hours, or after cloud rendering was turned off.
  if (batch.status !== 'uploading') {
    const idleMs = Date.now() - Date.parse(batch.updated_at ?? batch.created_at);
    if (idleMs > ORPHAN_HOURS * 3600 * SECOND) return failBatch({ db, settings, batchId, reason: `never sent: no activity since ${batch.updated_at ?? batch.created_at}`, kaggle: null, log });
    if (!settings.cloud?.enabled) return failBatch({ db, settings, batchId, reason: 'cloud rendering is turned off', kaggle: null, log });
  }
  let kaggle = null;
  try {
    kaggle = await clientFor({ db, secrets, settings, owner: batch.status === 'uploading' ? batch.owner : null }, client);
    // A cut-off upload resumes only on its own account (its half-made job file is there); without that token it is
    // given up here and the job file stays listed for cleanup.
    if (!kaggle) throw noTokenFor(batch.owner);
    // One batch on Kaggle at a time (one notebook). A batch that stopped reporting long ago is given up.
    const busy = db.get(`SELECT id, updated_at FROM cloud_batches WHERE status IN (${ACTIVE.map(() => '?').join(', ')}) AND id != ?`, ...ACTIVE, batchId);
    if (busy) {
      const stale = Date.now() - Date.parse(busy.updated_at) > (settings.cloud.maxWaitMinutes + 30) * 60 * SECOND;
      if (!stale) {
        // Every wait schedules the next look (a repeated key once ended the chain), and marks this
        // batch as alive so it is not mistaken for an orphan.
        db.run('UPDATE cloud_batches SET updated_at = ? WHERE id = ?', nowIso(), batchId);
        enqueue(db, { type: 'cloud.dispatch', payload: { batchId }, runAfter: later(5 * 60 * SECOND), idempotencyKey: `cloud.dispatch:${batchId}:after:${busy.id}`, allowRepeat: true });
        log(`waiting for cloud batch ${busy.id} to finish`);
        return { waiting: busy.id };
      }
      const stuck = getBatch(db, busy.id);
      await failBatch({ db, settings, batchId: busy.id, reason: 'stopped reporting progress', kaggle: await clientFor({ db, secrets, settings, owner: stuck?.owner }, client), log });
    }
    const resumed = batch.status === 'uploading';
    const owner = await kaggle.whoami();
    // An account whose Kaggle week is nearly used is not sent more: this PC renders, and he picks another account.
    if (!resumed && overBudget(db, settings, owner)) {
      throw new AppError('kaggle_quota', `Kaggle account ${owner} has nearly used this week's free GPU (Operations → Costs → Kaggle accounts: pick another account for renders)`, { retryable: false });
    }
    update(db, batchId, { status: 'uploading' });
    // A cut-off attempt may have left this batch's job file half made on Kaggle.
    if (resumed) await kaggle.deleteDataset({ owner, slug: datasetSlug(batchId) }).catch(() => {});
    update(db, batchId, { owner });
    const sendable = (list) => list.filter((id) => {
      const item = db.get('SELECT state, current_version_id FROM content_items WHERE id = ?', id);
      if (!item?.current_version_id || LOCKED.has(item.state)) return false;
      // An AI-voice video whose plan changed while the batch waited stays out: his OK on the new plan queues its render again.
      const version = currentVersion(db, id);
      const pkg = version.package;
      if (planHeldFor(db, settings, id, pkg)) return false;
      if (waitsForJoin(db, version)) return false; // his takes are not joined for the edit he has now: its render is queued when they are
      if (!promisedLimits(db, settings, id, pkg).noCloud) return true;
      makeHere(db, settings, batchId, id, item.current_version_id, log);
      return false;
    });
    let ids = sendable(batch.contentIds);
    // A video left out is not listed as being made.
    if (ids.length !== batch.contentIds.length) update(db, batchId, { content_ids_json: JSON.stringify(ids) });
    if (!ids.length) return await endEmpty({ db, settings, batchId, kaggle, log });
    // His recordings heard here first (Deepgram, when Setup times captions with it): the cloud gets no keys.
    await hearForCloud({ db, secrets, settings, contentIds: ids, log }).catch((err) => log(`recordings not heard on this PC first (${String(err?.message ?? err).slice(0, 160)}): the cloud times them itself`, null, 'warn'));
    // The awaits above took time: a change made meanwhile is looked at again right before the job file is made.
    ids = sendable(ids);
    if (!ids.length) return await endEmpty({ db, settings, batchId, kaggle, log });
    update(db, batchId, { content_ids_json: JSON.stringify(ids) });
    const dir = path.join(paths.data, 'cloud', batchId);
    // Making the job file takes time too: a plan changed meanwhile is looked at again right before it is sent, and its video is left out of the file.
    let bundle = null;
    for (let tries = 0; ids.length && !bundle; tries += 1) {
      if (tries === 3) throw conflict('A video changed again while the job file was made: send the batch again');
      const made = await buildCloudBundle({ db, settings, contentIds: ids, dir, batchId });
      const still = sendable(ids);
      if (still.length === ids.length) bundle = made;
      else {
        fs.rmSync(made.file, { force: true });
        ids = still;
        update(db, batchId, { content_ids_json: JSON.stringify(ids) });
      }
    }
    if (!bundle) return await endEmpty({ db, settings, batchId, kaggle, log });
    update(db, batchId, { sent_json: JSON.stringify(bundle.jobs), bytes: bundle.bytes, code_hash: bundle.codeHash });
    log(`job file ready: ${ids.length} video(s), ${(bundle.bytes / 1024 ** 2).toFixed(0)} MB — uploading to Kaggle as ${owner}`);
    const t0 = Date.now();
    const token = await kaggle.uploadFile(bundle.file, BUNDLE_FILE);
    log(`uploaded in ${Math.round((Date.now() - t0) / SECOND)} s`);
    const slug = datasetSlug(batchId);
    // Recorded before it is made, so a failure half-way still deletes it from Kaggle.
    update(db, batchId, { dataset_ref: `${owner}/${slug}` });
    await kaggle.createDataset({ owner, slug, title: `asm job ${batchId}`.slice(0, 50), fileTokens: [token] });
    fs.rmSync(bundle.file, { force: true });
    // Atomic: the status change and the first poll job are a single transaction.
    // A crash between them would leave the batch in 'processing' with no poll driver;
    // reviveOrphanBatches catches that, but avoiding it is cheaper.
    db.tx(() => {
      update(db, batchId, { status: 'processing', submitted_at: nowIso() });
      schedulePoll(db, batchId, 20 * SECOND);
    });
    return { batchId, videos: ids.length, bytes: bundle.bytes };
  } catch (err) {
    const r = await failBatch({ db, settings, batchId, reason: err.message, kaggle, log });
    throw new IntegrationError(`Cloud render could not start: ${err.message}${r.fallback.length ? ' — rendering on this PC instead' : ''}`, { hint: err.hint ?? null });
  }
}

/** Download the run's results (only the files a result may contain), then file them. */
async function collect({ db, settings, batch, kaggle, log }) {
  const out = path.join(paths.data, 'cloud', batch.id, 'out');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const { files, log: runLog } = await kaggle.kernelOutput({ owner: batch.owner, slug: kernelSlugOf(batch) });
  await saveRunLog(kaggle, batch, runLog || '');
  const sentIds = new Set(batch.sent.map((s) => s.contentId));
  for (const f of files) {
    const rel = String(f.fileName ?? '').replace(/^\.?\//, '').replace(/^out\//, '');
    const parts = rel.split('/');
    const json = parts.length === 1 && ['results.json', 'machine.json'].includes(parts[0]);
    const wanted = json || (parts.length === 2 && sentIds.has(parts[0]) && RESULT_FILE.test(parts[1]));
    if (!wanted || !f.url) continue;
    fs.mkdirSync(path.join(out, ...parts.slice(0, -1)), { recursive: true });
    await kaggle.download(f.url, path.join(out, ...parts), json ? 20 * 1024 ** 2 : parts[1] === 'final.mp4' ? 2 * 1024 ** 3 : 50 * 1024 ** 2);
  }
  if (!fs.existsSync(path.join(out, 'results.json'))) return { invalid: 'the Kaggle run finished without results (see run.log)' };
  const results = parseJson(fs.readFileSync(path.join(out, 'results.json'), 'utf8'), {});
  if (results.batchId !== batch.id) return { notYet: true }; // not (yet) this batch's output
  // Results made by different code than this PC sent are not filed.
  if (results.codeHash !== batch.code_hash) return { invalid: 'the results were not made by the code this PC sent' };
  const outcomes = await importCloudResults({ db, settings, outDir: out, sent: batch.sent, batchId: batch.id, log });
  const machine = machineInfo(fs.existsSync(path.join(out, 'machine.json')) ? parseJson(fs.readFileSync(path.join(out, 'machine.json'), 'utf8'), null) : null);
  fs.rmSync(out, { recursive: true, force: true }); // the videos now live in data/media
  return { outcomes, machine };
}

/** cloud.poll: move the batch along (dataset ready → start the notebook → wait → import). */
export async function pollBatch({ db, secrets, settings, batchId, log = () => {}, client = null }) {
  const batch = getBatch(db, batchId);
  // A finished batch with pending cleanup retries the verification lookup (no re-delete).
  if (['done', 'failed'].includes(batch?.status) && batch.cleanupPending?.length) {
    if (Date.now() - Date.parse(batch.finished_at ?? batch.updated_at ?? batch.created_at) > CLEANUP_RETRY_MS) {
      // A failed job reaches his phone (failure alert) once; no further retries are scheduled.
      throw new AppError('cloud_cleanup_pending', `Kaggle still holds files of cloud batch ${batch.id} after a day of retries: ${batch.cleanupPending.join(' · ')}`.slice(0, 900),
        { retryable: false, hint: 'Delete the listed dataset/notebook in Kaggle → Your Work (they hold your recordings).' });
    }
    let kaggle = null;
    try {
      kaggle = await clientFor({ db, secrets, settings, owner: batch.owner }, client);
      if (!kaggle) throw noTokenFor(batch.owner);
      const allGone = await retryCleanupVerify(kaggle, db, batch, log);
      if (!allGone) {
        schedulePoll(db, batchId, 15 * 60 * SECOND);
        return { cleanupPending: true };
      }
      return { cleanupVerified: true };
    } catch (err) {
      log(`cleanup retry failed: ${err.message}`, null, 'warn');
      schedulePoll(db, batchId, 15 * 60 * SECOND);
      return { cleanupPending: true };
    }
  }
  // 'importing' here means an import was cut off: the results are fetched and filed again (filing is idempotent).
  if (!batch || !['processing', 'running', 'importing'].includes(batch.status)) return { skipped: batch?.status ?? 'missing' };
  let kaggle = null;
  try {
    kaggle = await clientFor({ db, secrets, settings, owner: batch.owner }, client);
    // Its account's token is gone: the run cannot be read, so this PC renders and its files stay listed for cleanup.
    if (!kaggle) return await failBatch({ db, settings, batchId, reason: noTokenFor(batch.owner).message, kaggle: null, log });
    const waited = Date.now() - Date.parse(batch.submitted_at ?? batch.created_at);
    if (waited > settings.cloud.maxWaitMinutes * 60 * SECOND) return await failBatch({ db, settings, batchId, reason: `Kaggle took longer than ${settings.cloud.maxWaitMinutes} minutes`, kaggle, log });

    // Kaggle answers 403 about a job file or notebook it has not finished creating (seen live,
    // 4 Oct 2026): for the first minutes that means "not yet", not a refused token.
    const young = waited < 10 * 60 * SECOND; // since the job file was submitted; a refused token still fails after that
    const notYet = (err) => {
      if (err.code !== 'kaggle_auth' || !young) throw err;
      schedulePoll(db, batchId, 30 * SECOND);
      return { waiting: 'Kaggle is still creating it' };
    };

    if (batch.status === 'processing') {
      let status;
      try {
        status = await kaggle.datasetStatus({ owner: batch.owner, slug: batch.dataset_ref.split('/')[1] });
      } catch (err) {
        return notYet(err);
      }
      if (status === 'FAILED' || status === 'DELETED') return await failBatch({ db, settings, batchId, reason: `Kaggle could not process the job file (${status})`, kaggle, log });
      if (status !== 'READY') {
        schedulePoll(db, batchId, 20 * SECOND);
        return { waiting: status };
      }
      const code = fs.readFileSync(path.join(here, 'kaggle-kernel.py'), 'utf8');
      const accelerator = settings.cloud.accelerator === 'none' ? null : settings.cloud.accelerator;
      const name = kernelName(db);
      // A fresh notebook every batch (only this install's own): its status can then only be this batch's run.
      if (!settings.cloud.keepOnKaggle) await kaggle.deleteKernel({ owner: batch.owner, slug: name.slug }).catch(() => {});
      let r;
      try {
        r = await kaggle.saveKernel({ owner: batch.owner, slug: name.slug, title: name.title, code, datasets: [batch.dataset_ref], machineShape: accelerator, timeoutSeconds: settings.cloud.maxWaitMinutes * 60 });
      } catch (err) {
        // Kaggle runs two GPU notebooks at a time; when both are busy (another batch, or a notebook
        // you started yourself) this waits for one, up to the usual time limit, instead of counting errors.
        if (!GPU_BUSY.test(err.message)) throw err;
        update(db, batchId, { poll_errors: 0 });
        log('both Kaggle GPUs are busy; trying again in 2 minutes');
        schedulePoll(db, batchId, 120 * SECOND);
        return { waiting: 'a free Kaggle GPU' };
      }
      // Kaggle says where the notebook ended up; that is the one checked, read and deleted later.
      const [refOwner, refSlug] = String(r.ref ?? '').split('/').filter(Boolean).slice(-2); // "owner/slug" or "/code/owner/slug"
      const kernelRef = refOwner === batch.owner && KAGGLE_SLUG.test(refSlug ?? '') ? `${refOwner}/${refSlug}` : `${batch.owner}/${name.slug}`;
      update(db, batchId, { status: 'running', kernel_ref: kernelRef, kernel_url: `https://www.kaggle.com/code/${kernelRef}`, kernel_version: r.versionNumber ?? null, poll_errors: 0 });
      log(`Kaggle is rendering ${batch.sent.length} video(s) on ${accelerator ?? 'CPU'}: ${r.url ?? ''}`);
      schedulePoll(db, batchId, 90 * SECOND);
      return { started: true, url: r.url ?? null };
    }

    let status;
    let failureMessage;
    try {
      ({ status, failureMessage } = await kaggle.kernelStatus({ owner: batch.owner, slug: kernelSlugOf(batch) }));
    } catch (err) {
      return notYet(err);
    }
    if (status === 'COMPLETE') {
      update(db, batchId, { status: 'importing' });
      const got = await collect({ db, settings, batch, kaggle, log });
      if (got.invalid) return await failBatch({ db, settings, batchId, reason: got.invalid, kaggle, log });
      if (got.notYet) {
        update(db, batchId, { status: 'running' });
        schedulePoll(db, batchId, 60 * SECOND);
        return { waiting: 'previous run' };
      }
      const bad = got.outcomes.filter((o) => ['failed', 'missing'].includes(o.status));
      const freshBatch = getBatch(db, batchId);
      const { notes, allVerified } = await verifiedCleanUp(kaggle, db, freshBatch, settings, log);
      removeLocalJob(batchId);
      const fallback = db.tx(() => {
        const queued = fallBackToLaptop(db, settings, batch, bad.map((o) => o.contentId), log);
        update(db, batchId, { status: 'done', finished_at: nowIso(), error: bad.length ? bad.map((o) => `${o.contentId}: ${o.error}`).join('; ').slice(0, 2000) : null, result_json: JSON.stringify({ outcomes: got.outcomes, machine: got.machine, fallback: queued, notes }) });
        return queued;
      });
      if (!allVerified) schedulePoll(db, batchId, 5 * 60 * SECOND);
      log(`cloud batch done: ${got.outcomes.filter((o) => o.status === 'imported').length} imported${bad.length ? `, ${bad.length} failed` : ''}`);
      return { done: true, outcomes: got.outcomes };
    }
    if (['ERROR', 'CANCEL_REQUESTED', 'CANCEL_ACKNOWLEDGED'].includes(status)) {
      return await failBatch({ db, settings, batchId, reason: `the Kaggle run stopped (${status}${failureMessage ? `: ${failureMessage}` : ''})`, kaggle, log });
    }
    update(db, batchId, { poll_errors: 0 });
    schedulePoll(db, batchId, 60 * SECOND);
    return { waiting: status };
  } catch (err) {
    // A token problem will not fix itself; a network blip usually does.
    const errors = (db.get('SELECT poll_errors FROM cloud_batches WHERE id = ?', batchId)?.poll_errors ?? 0) + 1;
    if (err.code === 'kaggle_auth' || err.code === 'kaggle_token_missing' || errors >= MAX_POLL_ERRORS) {
      return failBatch({ db, settings, batchId, reason: err.message, kaggle, log });
    }
    try {
      update(db, batchId, { poll_errors: errors, status: batch.status === 'importing' ? 'running' : batch.status });
      log(`checking Kaggle failed (${errors}/${MAX_POLL_ERRORS}), trying again in 2 minutes: ${err.message}`, null, 'warn');
      schedulePoll(db, batchId, 120 * SECOND);
    } catch (scheduleErr) {
      // Without a next check the batch would wait forever: end it now (and render here).
      return failBatch({ db, settings, batchId, reason: `${err.message}; the next check could not be scheduled (${scheduleErr.message})`, kaggle, log });
    }
    return { retrying: errors };
  }
}

/** Setup → "Check Kaggle": the account renders use. */
export async function checkKaggle({ db, secrets, settings, client = null }) {
  const kaggle = await clientFor({ db, secrets, settings }, client);
  return { username: await kaggle.whoami() };
}
