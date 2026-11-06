// R4-V2 P7-S1: System data and actions: safety (emergency stop, pauses), backups, jobs, health, costs, data flows and logs.
// Reads use the shared query (deduped, dropped when the route changes). Every change refreshes what it changed. Real endpoints: public/js/views/operations.js
// (v1) and src/web/api-core.js / api-ops. Backups, restores and clean-ups are laptop only on the server (a phone gets laptop_only).
import { query, invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { saveSettings } from './settings-a.api.js';
import { waitForJob } from './system.model.js';

const TTL_MS = 2_000;
const OPS_KEY = 'settings:ops';

const read = (deps, key, path, ttl = TTL_MS) => (deps.ask ?? query)(key, () => (deps.call ?? lazyApi)('GET', path), { ttl });
const post = (deps, path, body) => (deps.call ?? lazyApi)('POST', path, body);
const soft = async (promise) => { try { return await promise; } catch (err) { if (err?.name === 'AbortError') throw err; return null; } };

/** { ops: { emergencyStop, paused }, worker, lastSchedulerTick, sleepGaps, vault, backups, lastBackup }. */
export const loadOps = (deps = {}) => read(deps, OPS_KEY, '/api/ops', 0);
export const loadJobs = (deps = {}) => read(deps, 'settings:jobs', '/api/jobs', 0);
export const loadDataFlows = (deps = {}) => read(deps, 'settings:dataflows', '/api/dataflows', 30_000);
export const loadLogs = (deps = {}) => read(deps, 'settings:logs', '/api/logs', 0);

export async function loadHealth(deps = {}) {
  const [doctor, pulse] = await Promise.all([read(deps, 'settings:doctor', '/api/ops/health', 0), soft(read(deps, 'settings:pulse', '/api/ops/pulse', 0))]);
  return { doctor, pulse };
}

export async function loadCosts(deps = {}) {
  const [costs, kaggle] = await Promise.all([read(deps, 'settings:costs', '/api/costs', 0), soft(read(deps, 'settings:kaggle', '/api/cloud/accounts', 0))]);
  return { costs, kaggle };
}

/** Switches the emergency stop; the top-bar banner follows through the same event v1 sends. Resolves the new state. */
export async function setEmergencyStop(on, deps = {}) {
  const ops = await post(deps, '/api/ops/emergency-stop', { on: Boolean(on) });
  invalidate(OPS_KEY);
  globalThis.dispatchEvent?.(new CustomEvent('app:estop-changed', { detail: ops }));
  globalThis.dispatchEvent?.(new Event('app:settings-changed'));
  return Boolean(ops?.emergencyStop);
}

/** Pauses or resumes one part. The app is told (as Today's Resume does) so the top-bar pill reads the new state. */
export async function setPause(component, paused, deps = {}) {
  await post(deps, '/api/ops/pause', { component, paused: Boolean(paused) });
  invalidate(OPS_KEY);
  globalThis.dispatchEvent?.(new Event('app:settings-changed'));
}

/**
 * Starts a backup and follows it (bounded: waitForJob). Resolves { queued: true } when the background worker is paused (it runs on resume),
 * otherwise { job } when it ended. A failed job throws a sentence.
 */
export async function backupNow(deps = {}) {
  const job = await post(deps, '/api/ops/backup');
  const fresh = await read(deps, OPS_KEY, '/api/ops', 0);
  if (fresh.ops.paused.worker) return { queued: true };
  const get = (id) => (deps.call ?? lazyApi)('GET', `/api/jobs/${encodeURIComponent(id)}`);
  const done = await waitForJob(get, job.id, { signal: deps.signal, sleep: deps.sleep });
  invalidate(OPS_KEY);
  if (done.status !== 'succeeded') throw new Error(done.last_error ?? done.status);
  return { job: done };
}

export const verifyBackup = (name, deps = {}) => post(deps, '/api/ops/backup/verify', { name });
export const restoreBackup = (name, deps = {}) => post(deps, '/api/ops/restore', { name });
export const verifyVault = (stamp, deps = {}) => post(deps, '/api/ops/backup/vault/verify', { stamp });

export async function deleteBackup(name, deps = {}) {
  await post(deps, '/api/ops/backup/delete', { name });
  invalidate(OPS_KEY);
}

/** Restores from the backup folder. A snapshot another app wrote answers untrusted_snapshot: the caller asks, then sends trustUnknown once. */
export const restoreVault = (stamp, { trustUnknown = false } = {}, deps = {}) => post(deps, '/api/ops/backup/vault/restore', trustUnknown ? { stamp, trustUnknown: true } : { stamp });

/** Deletes old rows from the job logs and the AI cache (the audit trail is never pruned). Resolves what was removed. */
export async function pruneOldRows(deps = {}) {
  const queued = await post(deps, '/api/jobs/run/ops.prune');
  const get = (id) => (deps.call ?? lazyApi)('GET', `/api/jobs/${encodeURIComponent(id)}`);
  const done = await waitForJob(get, queued.id, { signal: deps.signal, sleep: deps.sleep });
  return done.result ?? {};
}

export const runJob = (type, deps = {}) => post(deps, `/api/jobs/run/${encodeURIComponent(type)}`);
export const jobAction = (id, action, deps = {}) => post(deps, `/api/jobs/${encodeURIComponent(id)}/${action === 'retry' ? 'retry' : 'cancel'}`);
export const loadJobLog = (id, deps = {}) => (deps.call ?? lazyApi)('GET', `/api/jobs/${encodeURIComponent(id)}`);

export const checkKaggleAccounts = (deps = {}) => post(deps, '/api/cloud/accounts/check');
export const checkKaggleConnection = (deps = {}) => post(deps, '/api/cloud/check', {});

/** Which Kaggle account does which job: { render: 1, transcribe: 2, ... }. */
export const saveKaggleRoles = (accounts, deps = {}) => saveSettings({ cloud: { accounts } }, deps);

export { saveSettings };

/** { active, batches } of the cloud renders (GET /api/cloud/batches). */
export const loadCloudBatches = (deps = {}) => read(deps, 'settings:batches', '/api/cloud/batches', 0);

/** Saves the series list (text already checked as a list). Resolves the fresh settings answer. */
export const saveSeries = (series, deps = {}) => saveSettings({ series }, deps);
