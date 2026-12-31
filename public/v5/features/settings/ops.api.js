// App v5 (UI3 Settings slice C3): the Operations cards' calls to the existing API (src/web/api-core.js). No new endpoint and no new request shape.
// `request(method, path, body)` is the Settings screen's own (v2's transport: the page's CSRF header, timeouts for reads, no timeout for writes), so
// nothing here ever calls fetch itself. The state of the app (GET /api/ops) is read through the Safety panel's own call; a change is sent through its
// own sender. Every read below only reads. The requests of a change are built by ops.model.js (an action that is not on its list builds none).
import { loadOps, sendChange } from './safety.api.js';
import { OPS_PATHS, jobPath } from './ops.model.js';
import { readFilms } from './ops.films.model.js';
import { readJobs, readJobDetail, readDoctor, readPulse, readCosts, readCloud, readBatches, readFlows, readLogs, readOpsParts, readRisoGate, readRisoEngine, readTakeSpace } from './ops.read.model.js';

export { sendChange };

const ask = (request, path) => request('GET', path);

/** A reading that may fail without the rest failing: its failure is { error } and the readers above turn damaged answers into null. */
const soft = async (read) => {
  try {
    return { value: await read() };
  } catch (err) {
    return { error: err };
  }
};

/** GET /api/ops -> { system, backups, vault } or null (damaged). A failed request throws. */
export async function readOpsState(request) {
  return readOpsParts(await loadOps(request));
}

/** GET /api/films -> the films of posted videos that are on this computer, or null (damaged). */
export async function readFilmsState(request) {
  return readFilms(await ask(request, OPS_PATHS.films));
}

/** GET /api/jobs -> the jobs, or null (damaged). */
export async function readJobList(request) {
  return readJobs(await ask(request, OPS_PATHS.jobs));
}

/** GET /api/jobs/<id> -> one job and its log, or null (damaged). The id was checked by the model that built the request. */
export async function readJob(request, id) {
  return readJobDetail(await ask(request, jobPath(id)));
}

/** The connection check (it must read) and how jobs have gone (it may fail alone): { doctor, pulse }. */
export async function readHealthState(request) {
  const [doctor, pulse] = await Promise.all([ask(request, OPS_PATHS.health), soft(() => ask(request, OPS_PATHS.pulse))]);
  return { doctor: readDoctor(doctor), pulse: pulse.error ? null : readPulse(pulse.value) };
}

/** GET /api/costs -> the numbers, or null (damaged). */
export async function readCostState(request) {
  return readCosts(await ask(request, OPS_PATHS.costs));
}

/** The accounts (they must read) and the recent cloud batches (they may fail alone): { cloud, batches }. */
export async function readCloudState(request) {
  const [accounts, batches] = await Promise.all([ask(request, OPS_PATHS.cloud), soft(() => ask(request, OPS_PATHS.batches))]);
  return { cloud: readCloud(accounts), batches: batches.error ? null : readBatches(batches.value) };
}

/** Where the data goes and today's log; each may fail alone, both failing is a failed read: { flows, logs }. */
export async function readDataState(request) {
  const [flows, logs] = await Promise.all([soft(() => ask(request, OPS_PATHS.flows)), soft(() => ask(request, OPS_PATHS.logs))]);
  if (flows.error && logs.error) throw flows.error;
  return { flows: flows.error ? null : readFlows(flows.value), logs: logs.error ? null : readLogs(logs.value) };
}

/**
 * The Riso card: the saved Riso switch first (GET /api/settings; only whether it is exactly on is kept), and only when it is on, the engine pack
 * (GET /api/riso/engine, which the app answers only then). { enabled, engine }: engine is null when it could not be read. A damaged settings answer is a failed read.
 */
export async function readRisoState(request) {
  const enabled = readRisoGate(await ask(request, OPS_PATHS.settings));
  if (enabled === null) return null;
  if (!enabled) return Object.freeze({ enabled: false, engine: null });
  const [engine, takes] = await Promise.all([soft(() => ask(request, OPS_PATHS.riso)), soft(() => ask(request, OPS_PATHS.takes))]);
  return Object.freeze({ enabled: true, engine: engine.error ? null : readRisoEngine(engine.value), takes: takes.error ? null : readTakeSpace(takes.value) });
}
