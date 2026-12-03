// Queue a riso voice run for an episode's voice step.
// Modelled on voice-runs.js queueVoiceRun; keyed by episode (not content item).
//
// Security contract:
//   • account must be explicit (from request body) or default (slot 1). Never auto-picked.
//   • an account with no saved token is refused immediately (no Kaggle API call at queue time).
//   • quota guard (overBudget) runs at dispatch time (requires whoami).
//
// Returns { runId }.
import crypto from 'node:crypto';
import { newId, nowIso, parseJson } from '../../core/util.js';
import { AppError, conflict } from '../../core/errors.js';
import { KAGGLE_OWNER, ACCOUNT_SLOTS, OWNERS_KEY, overBudget } from '../../cloud/accounts.js';
import { enqueue } from '../../jobs/queue.js';
import { insertVoiceStep } from '../steps-store.js';
import { slotsAvailable } from './slots.js';

export const RISO_ACTIVE = Object.freeze(['queued', 'uploading', 'running', 'downloading']);

export function getRisoVoiceRun(db, id) {
  return db.get('SELECT * FROM riso_voice_runs WHERE id = ?', id) ?? null;
}

export function getRisoVoiceRunByStep(db, stepId) {
  const row = db.get(
    `SELECT * FROM riso_voice_runs WHERE step_id = ? AND status IN (${RISO_ACTIVE.map(() => '?').join(', ')}) ORDER BY created_at DESC LIMIT 1`,
    stepId, ...RISO_ACTIVE,
  );
  return row ?? null;
}

export function updateRisoRun(db, id, fields) {
  const cols = Object.keys(fields);
  db.run(
    `UPDATE riso_voice_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
    ...cols.map((c) => fields[c]), nowIso(), id,
  );
}

/** sha256 of units JSON (array of {id, text} objects). Used as the units_sha for idempotency. */
export function unitsSha(units) {
  return crypto.createHash('sha256').update(JSON.stringify(units)).digest('hex');
}

/**
 * Returns [{slot, owner}] for all saved tokens whose owner is known in the settings DB.
 * Synchronous — no Kaggle API call.
 */
export function savedKaggleOwners(db, secrets) {
  const stored = parseJson(
    db.get('SELECT value_json FROM settings WHERE key = ?', OWNERS_KEY)?.value_json,
    {},
  );
  const result = [];
  for (const slot of Object.keys(ACCOUNT_SLOTS).map(Number)) {
    const key = ACCOUNT_SLOTS[slot];
    if (!secrets?.has(key)) continue;
    const owner = stored?.[slot]?.owner;
    if (owner && KAGGLE_OWNER.test(String(owner))) result.push({ slot, owner });
  }
  return result;
}

/**
 * Queue a riso voice run for an episode, creating the voice step in the same transaction.
 * The step is created with status 'queued' and input_key = 'voice:<unitsSha>'.
 * Any existing live voice step for the episode is superseded.
 *
 * @param {object} db
 * @param {object} settings - from getSettings()
 * @param {object} secrets  - the secrets map (secrets.has / secrets.get)
 * @param {object} opts
 * @param {string} opts.episodeId
 * @param {Array}  opts.units    - [{id, text, ...}] from episode.json
 * @param {string} [opts.account]  - explicit Kaggle owner username; omit for default (slot 1)
 * @param {number[]} [opts.seeds]  - seed overrides; defaults to settings.defaultSeeds
 * @returns {{ runId: string, stepId: string }}
 */
export function queueRisoVoiceRun(db, settings, secrets, { episodeId, units, account, seeds }) {
  if (!settings?.risoReels?.enabled) {
    throw new AppError('riso_disabled', 'Turn on Riso reels in Settings first.', { status: 409 });
  }

  if (!slotsAvailable(db, settings)) {
    const max = settings.risoReels?.maxKaggleVoiceRuns ?? 2;
    throw new AppError(
      'kaggle_slots_full',
      `All ${max} Kaggle voice run slots are in use. Wait for one to finish, then try again.`,
      { status: 409 },
    );
  }

  // L5: Validate unit ids before hashing — each id must match ^u\d+$.
  if (units && !units.every((u) => /^u\d+$/.test(String(u.id ?? '')))) {
    throw new AppError('units_invalid', 'Voice unit ids must follow the u<N> pattern (u01, u02, …).', { status: 422 });
  }

  // Validate account selection. NEVER auto-pick based on availability or budget.
  let ownerHint = null;
  if (account != null) {
    if (!KAGGLE_OWNER.test(String(account))) {
      throw new AppError('invalid_account', 'The account name is not a valid Kaggle username.', { status: 422 });
    }
    // Verify the account has a saved token (synchronous — no API call).
    const known = savedKaggleOwners(db, secrets);
    const found = known.find((k) => k.owner === account);
    if (!found) {
      throw new AppError(
        'kaggle_account_not_saved',
        `No saved Kaggle token belongs to ${account}. Save its token in Setup → Secrets first.`,
        { status: 412, retryable: false },
      );
    }
    ownerHint = account;
  } else {
    // Default: slot 1 (his account). Must have a saved token.
    if (!secrets?.has(ACCOUNT_SLOTS[1])) {
      throw new AppError(
        'kaggle_token_missing',
        'No Kaggle API token is saved. Save one in Setup → Secrets.',
        { status: 412, retryable: false },
      );
    }
    // ownerHint is null — dispatch learns the owner via kaggle.whoami().
  }

  const resolvedSeeds = seeds ?? settings.risoReels?.defaultSeeds ?? [7, 21, 42, 3, 11, 99, 5, 63];
  const sha = unitsSha(units ?? []);

  return db.tx(() => {
    // Create (or supersede + create) the voice step for this episode.
    const step = insertVoiceStep(db, {
      episodeId,
      inputKey: `voice:${sha}`,
      status: 'queued',
    });

    // Refuse if there is already an active run for this step (idempotency guard).
    const busy = getRisoVoiceRunByStep(db, step.id);
    if (busy) {
      throw conflict(
        'A voice run for this step is already active.',
        'Wait for it to finish, or cancel it first.',
      );
    }

    const id = newId('rvr');
    const now = nowIso();
    const runName = `asm-riso-${id.toLowerCase().replace(/_/g, '-')}`;

    db.run(
      `INSERT INTO riso_voice_runs
         (id, episode_id, step_id, status, owner, seeds_json, units_sha, run_name, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      id, episodeId, step.id,
      ownerHint ?? null,
      JSON.stringify(resolvedSeeds),
      sha,
      runName,
      now, now,
    );

    enqueue(db, {
      type: 'riso.voice.dispatch',
      payload: { runId: id },
      idempotencyKey: `riso.voice.dispatch:${id}`,
      maxAttempts: 1,
    });

    // M2: Schedule an early poll so a lost-start (dispatch job silently dropped) is detected.
    enqueue(db, {
      type: 'riso.voice.poll',
      payload: { runId: id },
      runAfter: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      idempotencyKey: `riso.voice.poll:${id}:early`,
      maxAttempts: 1,
    });

    return Object.freeze({ runId: id, stepId: step.id });
  });
}

/**
 * Cancel an active riso voice run.
 * Enqueues a riso.voice.poll at once so settle() can clean up Kaggle resources.
 */
export function cancelRisoVoiceRun(db, runId) {
  const run = getRisoVoiceRun(db, runId);
  if (!run) throw new AppError('not_found', 'Voice run not found', { status: 404 });
  const cancellable = new Set(['queued', 'uploading', 'running']);
  if (!cancellable.has(run.status)) {
    throw conflict('This voice run cannot be cancelled — it is already ' + run.status + '.');
  }
  const moved = db.run(
    `UPDATE riso_voice_runs SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status IN (${[...cancellable].map(() => '?').join(', ')})`,
    nowIso(), runId, ...[...cancellable],
  ).changes > 0;
  if (!moved) throw conflict('The voice run status changed; refresh and try again.');
  enqueue(db, {
    type: 'riso.voice.poll',
    payload: { runId },
    runAfter: new Date().toISOString(),
    idempotencyKey: `riso.voice.poll:${runId}:cancel`,
    maxAttempts: 1,
  });
  return getRisoVoiceRun(db, runId);
}
