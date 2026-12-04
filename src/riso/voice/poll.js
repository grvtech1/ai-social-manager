// riso.voice.poll: watch the Kaggle notebook for the riso takes run.
// Modelled on voice-runs.js pollVoiceRun.
//
// States polled: 'running' (notebook active), 'downloading' (collect in progress).
// Also handles: 'cancelled' (clean up), 'done'/'failed' (retry cleanup).
// Lost-start: a run still in 'queued'/'uploading' with no live dispatch job → failed.
// Enqueues riso.voice.collect when the notebook is COMPLETE.
import { nowIso } from '../../core/util.js';
import { AppError } from '../../core/errors.js';
import { kaggleForOwner } from '../../cloud/accounts.js';
import { enqueue } from '../../jobs/queue.js';
import { getRisoVoiceRun, updateRisoRun, RISO_ACTIVE } from './launch.js';
import { schedulePoll, failRun, cleanRun, advance } from './dispatch.js';
import { updateStep } from '../steps-store.js';

const MINUTE = 60_000;
const SECOND = 1000;
const MAX_POLL_ERRORS = 10;
const FINISHED = new Set(['done', 'failed', 'cancelled']);
const CLEANUP_RETRY_MS = 24 * 60 * MINUTE;

async function settle({ db, secrets, run, log, client }) {
  if (!run.cleanup_json) {
    // First settle after cancel.
    const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
    const cleanup = await cleanRun(db, run, kaggle);
    const at = nowIso();
    db.run(
      `UPDATE riso_voice_runs SET status = 'cancelled', cleanup_json = ?, finished_at = ?, updated_at = ? WHERE id = ?`,
      JSON.stringify(cleanup), at, at, run.id,
    );
    if (!cleanup.allVerified) schedulePoll(db, run.id, 15 * MINUTE, ':cleanup');
    // Step lifecycle: mark the voice step cancelled (guard against superseded steps).
    if (run.step_id) {
      try {
        const s = db.get('SELECT status FROM riso_steps WHERE id = ?', run.step_id);
        if (s && s.status !== 'superseded') updateStep(db, run.step_id, { status: 'cancelled' });
      } catch {}
    }
    log(cleanup.allVerified ? 'Riso voice run: Kaggle files deleted (verified)' : `Riso voice run: clean-up pending: ${(cleanup.pending ?? []).join(' | ')}`, null, cleanup.allVerified ? 'info' : 'warn');
    return { status: 'cancelled', cleanup: cleanup.allVerified ? 'verified' : 'pending' };
  }

  const cleanup = JSON.parse(run.cleanup_json);
  if (cleanup.allVerified || cleanup.leftToHim) return { skipped: run.status };

  const age = Date.now() - Date.parse(run.finished_at ?? run.updated_at);
  if (!(age >= 0 && age <= CLEANUP_RETRY_MS)) {
    throw new AppError('riso_cleanup_pending', `Kaggle still holds files of riso voice run ${run.id} after a day of retries.`, { retryable: false });
  }

  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  const nextCleanup = await cleanRun(db, run, kaggle);
  updateRisoRun(db, run.id, { cleanup_json: JSON.stringify(nextCleanup) });
  if (!nextCleanup.allVerified) schedulePoll(db, run.id, (nextCleanup.young ? 5 : 15) * MINUTE, ':cleanup');
  return { status: run.status, cleanup: nextCleanup.allVerified ? 'verified' : 'pending' };
}

async function lostStart({ db, secrets, run, log, client }) {
  const live = db.get(
    "SELECT id FROM jobs WHERE type IN ('riso.voice.dispatch') AND status IN ('queued','running','paused') AND payload_json = ?",
    JSON.stringify({ runId: run.id }),
  );
  if (live) {
    // M5a: Schedule a retry poll so a silently-dropped dispatch job is eventually caught.
    schedulePoll(db, run.id, 10 * MINUTE);
    return { skipped: 'start is still to come' };
  }
  const kaggle = client ?? (run.owner ? await kaggleForOwner({ db, secrets, owner: run.owner }) : null);
  return failRun({ db, runId: run.id, reason: 'start was interrupted (app stopped or restored): start the voice run again', kaggle, log });
}

async function watchNotebook({ db, settings, run, kaggle, log }) {
  const ran = Date.now() - Date.parse(run.started_at ?? run.submitted_at ?? run.created_at);
  const nbOwner = run.owner;
  const nbSlug = run.kernel_ref ? String(run.kernel_ref).split('/')[1] : null;
  if (!nbSlug || !nbOwner) {
    return failRun({ db, runId: run.id, reason: 'this run names a notebook this app did not make: left alone', kaggle, log });
  }

  let status, failureMessage;
  try {
    ({ status, failureMessage } = await kaggle.kernelStatus({ owner: nbOwner, slug: nbSlug }));
  } catch (err) {
    const young = ran < 10 * MINUTE;
    if (err?.code === 'kaggle_auth' && young) {
      schedulePoll(db, run.id, 30 * SECOND);
      return { status: run.status, waiting: 'Kaggle is still creating it' };
    }
    throw err;
  }

  if (!run.notebook_seen) updateRisoRun(db, run.id, { notebook_seen: 1 });

  if (status === 'COMPLETE') {
    // Hand off to riso.voice.collect.
    if (!advance(db, run.id, ['running'], { status: 'downloading' })) return { skipped: 'cancelled' };
    const n = (db.get('SELECT polls FROM riso_voice_runs WHERE id = ?', run.id)?.polls ?? 0) + 1;
    db.run('UPDATE riso_voice_runs SET polls = ?, updated_at = ? WHERE id = ?', n, nowIso(), run.id);
    enqueue(db, {
      type: 'riso.voice.collect',
      payload: { runId: run.id },
      idempotencyKey: `riso.voice.collect:${run.id}`,
      maxAttempts: 2,
    });
    return { status: 'downloading', collect: 'queued' };
  }

  if (['ERROR', 'CANCEL_REQUESTED', 'CANCEL_ACKNOWLEDGED'].includes(status)) {
    const said = failureMessage ? String(failureMessage).replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').replace(/[^\w .,:;()%'-]/g, '').trim().slice(0, 200) : '';
    return failRun({ db, runId: run.id, reason: `Kaggle run stopped (${status}${said ? `: ${said}` : ''})`, kaggle, log });
  }

  const maxMs = (settings.risoReels?.voiceRunMinutes ?? 150) * MINUTE;
  const lateMs = 20 * MINUTE;
  if (ran > maxMs + lateMs) {
    return failRun({ db, runId: run.id, reason: `Kaggle took longer than ${settings.risoReels?.voiceRunMinutes ?? 150} minutes`, kaggle, log });
  }

  updateRisoRun(db, run.id, { poll_errors: 0 });
  schedulePoll(db, run.id, 2 * MINUTE);
  return { status: run.status, waiting: status };
}

/**
 * riso.voice.poll: move the run along (running → collect → done) or clean up.
 * Injectable `client` for tests.
 */
export async function pollRisoVoiceRun({ db, secrets, settings, runId, log = () => {}, client = null }) {
  const run = getRisoVoiceRun(db, runId);
  if (!run) return { skipped: 'missing' };
  if (FINISHED.has(run.status)) return settle({ db, secrets, run, log, client });
  if (['queued', 'uploading'].includes(run.status)) return lostStart({ db, secrets, run, log, client });
  if (run.status === 'downloading') {
    // M2: A stale 'downloading' means collect stopped mid-run. Push back to 'running' and re-queue collect.
    if (advance(db, runId, ['downloading'], { status: 'running' })) {
      const n = (db.get('SELECT polls FROM riso_voice_runs WHERE id = ?', runId)?.polls ?? 0) + 1;
      db.run('UPDATE riso_voice_runs SET polls = ?, updated_at = ? WHERE id = ?', n, nowIso(), runId);
      enqueue(db, {
        type: 'riso.voice.collect',
        payload: { runId },
        idempotencyKey: `riso.voice.collect:${runId}:${n}`,
        maxAttempts: 2,
      });
    }
    return { status: 'running', collecting: 're-queued' };
  }

  let kaggle = null;
  try {
    kaggle = client ?? await kaggleForOwner({ db, secrets, owner: run.owner });
    if (!kaggle) {
      return failRun({ db, runId, reason: `No saved token for Kaggle account ${run.owner}`, kaggle: null, log });
    }
    return await watchNotebook({ db, settings, run, kaggle, log });
  } catch (err) {
    const errors = (db.get('SELECT poll_errors FROM riso_voice_runs WHERE id = ?', runId)?.poll_errors ?? 0) + 1;
    if (err?.code === 'kaggle_auth' || err?.code === 'kaggle_token_missing' || errors >= MAX_POLL_ERRORS) {
      return failRun({ db, runId, reason: err.message, kaggle, log });
    }
    updateRisoRun(db, runId, { poll_errors: errors });
    log(`Kaggle check failed (${errors}/${MAX_POLL_ERRORS}), retrying: ${err.message}`, null, 'warn');
    schedulePoll(db, runId, 2 * MINUTE);
    return { retrying: errors };
  }
}
