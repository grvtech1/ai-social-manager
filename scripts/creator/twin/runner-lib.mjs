// The AI-twin Kaggle runner's logic, separate from its command line so it can be tested with a
// mocked Kaggle client and throw-away folders (run-kaggle.mjs is the command).
// Rules it keeps:
// - Every attempt writes into a NEW folder. Nothing is ever deleted or emptied here: an explicitly
//   chosen output folder must be new or empty, and may not overlap the inputs, the repository, the
//   app's data folder or any protected folder (originals). Earlier results stay where they are.
// - Technical success needs a COMPLETE cloud run, no stage errors, and the required outputs
//   present and decodable with the planned length and scenes. Diagnostics are kept on failure.
//   Technical success is never a quality approval (that stays "not-reviewed").
// - The private dataset and notebook are deleted and the deletion is checked (cleanup.json).
import fs from 'node:fs';
import path from 'node:path';
import { cleanupKaggle } from '../kaggle-cleanup.mjs';

export class RunnerError extends Error {
  constructor(message) {
    super(message);
    this.code = 'twin_runner';
  }
}

export const DATA_FILES = ['voice-note.wav', 'ref.wav', 'base.mp4', 'speech.json', 'plan.json', 'narration.wav', 'markers.json', 'sentences.json']; // sources.json stays local (it only protects the originals)
export const CODE_FILES = ['voice.py', 'voice_rules.py', 'lipsync_driver.py'];
export const REQUIRED_OUTPUTS = ['report.json', 'twin.mp4', 'narration.wav', 'markers.json'];
// Results, the unstretched voice baseline and (plan "stages": true) the per-stage evidence videos.
const OUTPUT_NAME = /^((report|markers|voice-report|sentences)(-unstretched)?\.json|narration(-unstretched)?\.wav|twin\.mp4|ls-gpu\d\.log|s\d+-stage-(gen512|orig512|noenh)\.mp4)$/;
const FINAL_STATUSES = ['COMPLETE', 'ERROR', 'CANCEL_ACKNOWLEDGED'];
const DURATION_TOLERANCE_S = 0.2;

const within = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const same = (a, b) => path.relative(a, b) === '';

/**
 * Create this attempt's result folder and return its absolute path. `requested` (optional) must not
 * exist yet or be empty, and must not be inside or contain the work folder's `in/` or any protected
 * folder. Without it, a new `<work>/runs/run-<id>` folder is made (never reused).
 */
export function prepareRunDir({ work, requested = null, protectedRoots = [], id, fsImpl = fs }) {
  const workAbs = path.resolve(work);
  const guarded = [path.join(workAbs, 'in'), ...protectedRoots.filter(Boolean).map((p) => path.resolve(p))];
  if (requested) {
    const dir = path.resolve(requested);
    if (same(dir, workAbs)) throw new RunnerError(`The output folder cannot be the work folder itself (${dir}). Nothing was changed.`);
    for (const g of guarded) {
      if (within(dir, g) || within(g, dir)) throw new RunnerError(`The output folder ${dir} overlaps a protected folder (${g}). Choose a new folder; nothing was changed.`);
    }
    if (fsImpl.existsSync(dir)) {
      if (fsImpl.readdirSync(dir).length) throw new RunnerError(`The output folder ${dir} is not empty. Earlier results are kept: choose a new folder (nothing was deleted).`);
      return dir;
    }
    fsImpl.mkdirSync(path.dirname(dir), { recursive: true });
    fsImpl.mkdirSync(dir);
    return dir;
  }
  if (!/^[a-z0-9-]+$/.test(String(id))) throw new RunnerError(`Bad run id ${id}`);
  const runs = path.join(workAbs, 'runs');
  for (const g of guarded.slice(1)) {
    if (within(runs, g) || within(g, runs)) throw new RunnerError(`The work folder ${workAbs} is inside a protected folder (${g}): results would be written next to the originals. Use a work folder elsewhere; nothing was changed.`);
  }
  fsImpl.mkdirSync(runs, { recursive: true });
  const dir = path.join(runs, `run-${id}`);
  fsImpl.mkdirSync(dir); // fails if it exists: an attempt never writes into another's folder
  return dir;
}

/**
 * plan.json must name scenes as "all" or one unbroken ascending run ([2, 3, 4]). The kernel joins
 * the chosen scenes' video and takes the narration from the first chosen scene to the last, so a
 * gap ([0, 2]) would play scene 1's voice over scene 2's face.
 */
export function validatePlan(plan) {
  if (!plan || typeof plan !== 'object') throw new RunnerError('plan.json is not a JSON object');
  const { scenes } = plan;
  if (scenes !== 'all') {
    if (!Array.isArray(scenes) || !scenes.length || !scenes.every((s) => Number.isInteger(s) && s >= 0)) {
      throw new RunnerError('plan.json "scenes" must be "all" or a list of scene numbers');
    }
    for (let i = 1; i < scenes.length; i += 1) {
      if (scenes[i] !== scenes[i - 1] + 1) {
        throw new RunnerError(`plan.json scenes ${JSON.stringify(scenes)} are not one unbroken run in order: the narration would not match the faces. Use e.g. [${scenes[0]}, ${scenes[0] + 1}] or make separate runs.`);
      }
    }
  }
  const sw = Array.isArray(plan.switchAt) ? plan.switchAt : [plan.switchAt];
  if (!sw.length || !sw.every((s) => typeof s === 'number' && s >= 0) || sw.some((s, i) => i && s <= sw[i - 1])) {
    throw new RunnerError('plan.json needs "switchAt": seconds into base.mp4 where each joined stretch starts (one number, or an ascending list)');
  }
  for (const k of ['steps', 'guidance']) {
    if (plan[k] !== undefined && !(typeof plan[k] === 'number' && plan[k] > 0)) throw new RunnerError(`plan.json "${k}" must be a positive number`);
  }
  return plan;
}

/** The inputs a run needs, checked before anything is uploaded. */
export function checkInputs(work, fsImpl = fs) {
  const dir = path.join(path.resolve(work), 'in');
  if (!fsImpl.existsSync(dir)) throw new RunnerError(`${dir} does not exist`);
  for (const f of ['base.mp4', 'speech.json', 'plan.json']) {
    if (!fsImpl.existsSync(path.join(dir, f))) throw new RunnerError(`${f} is missing in ${dir}`);
  }
  if (!['ref.wav', 'voice-note.wav', 'narration.wav'].some((f) => fsImpl.existsSync(path.join(dir, f)))) {
    throw new RunnerError(`No voice input in ${dir}: give ref.wav, voice-note.wav or narration.wav`);
  }
  return validatePlan(JSON.parse(fsImpl.readFileSync(path.join(dir, 'plan.json'), 'utf8')));
}

/**
 * Technical outcome of a finished cloud run. `probe` is the decoded twin.mp4 ({ ok, duration,
 * video, audio, error }) or null when it is missing. Quality approval is always "not-reviewed".
 */
export function classifyOutcome({ status, failureMessage = null, present = [], report = null, probe = null, plan = null }) {
  const reasons = [];
  if (status !== 'COMPLETE') reasons.push(`cloud run ended ${status ?? 'UNKNOWN'}${failureMessage ? `: ${String(failureMessage).slice(0, 300)}` : ''}`);
  if (!report) reasons.push('report.json is missing or unreadable');
  for (const [stage, msg] of Object.entries(report?.errors ?? {})) reasons.push(`stage "${stage}" failed: ${String(msg).slice(0, 300)}`);
  if (report?.outcome === 'failed') reasons.push('the kernel reported a failed run');
  for (const f of REQUIRED_OUTPUTS) if (!present.includes(f)) reasons.push(`${f} was not produced`);
  if (present.includes('twin.mp4')) {
    if (!probe?.ok) reasons.push(`twin.mp4 does not decode${probe?.error ? ` (${probe.error})` : ''}`);
    else {
      if (!probe.video) reasons.push('twin.mp4 has no video stream');
      if (!probe.audio) reasons.push('twin.mp4 has no narration audio');
      const span = report?.twin ? Number(report.twin.to) - Number(report.twin.from) : null;
      if (!(span > 0)) reasons.push('report.json does not say which part of the narration twin.mp4 covers');
      else if (Math.abs(probe.duration - span) > DURATION_TOLERANCE_S) reasons.push(`twin.mp4 is ${probe.duration.toFixed(2)} s; the plan covers ${span.toFixed(2)} s`);
    }
  }
  if (Array.isArray(plan?.scenes) && report?.twin && JSON.stringify(report.twin.scenes) !== JSON.stringify(plan.scenes)) {
    reasons.push(`twin.mp4 holds scenes ${JSON.stringify(report.twin.scenes)}, the plan asked for ${JSON.stringify(plan.scenes)}`);
  }
  return { state: reasons.length ? 'failed' : 'technical-complete', reasons, approval: 'not-reviewed' };
}

const readJson = (fsImpl, file) => {
  try {
    return JSON.parse(fsImpl.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * One cloud attempt. Pre-flight problems (bad inputs, bad output folder) throw RunnerError before
 * any upload. After upload, every ending returns { state, reasons, runDir, cleanup } and leaves
 * run-state.json, outcome.json and cleanup.json in runDir.
 */
export async function runTwinJob({ work, requestedOut = null, protectedRoots = [], client, codeDir, kernelCode, probe, fsImpl = fs, sleep, log = () => {}, id = Date.now().toString(36), pollMs = 60_000, datasetPollMs = 15_000, maxMinutes = 250 }) {
  const plan = checkInputs(work, fsImpl);
  const runDir = prepareRunDir({ work, requested: requestedOut, protectedRoots, id, fsImpl });
  const owner = await client.whoami();
  const dataset = { slug: `asm-twin-data-${id}`, created: false };
  const notebook = { slug: `asm-twin-run-${id}`, created: false };
  const state = { id, owner, runDir, dataset, notebook, plan, startedAt: new Date().toISOString(), phase: 'uploading' };
  // Written before anything goes up, and after every change: a crash never loses what to clean up.
  const save = () => fsImpl.writeFileSync(path.join(runDir, 'run-state.json'), `${JSON.stringify(state, null, 2)}\n`);
  save();
  let status = null;
  let failureMessage = null;
  let thrown = null;
  try {
    const tokens = [];
    const files = [...DATA_FILES.map((f) => [path.join(work, 'in', f), f]), ...CODE_FILES.map((f) => [path.join(codeDir, f), f])];
    for (const [p, name] of files) {
      if (!fsImpl.existsSync(p)) continue;
      tokens.push(await client.uploadFile(p, name));
      log(`uploaded ${name}`);
    }
    await client.createDataset({ owner, slug: dataset.slug, title: `asm twin data ${id}`, fileTokens: tokens });
    dataset.created = true;
    state.phase = 'dataset';
    save();
    for (let i = 0; ; i += 1) {
      await sleep(datasetPollMs);
      const st = await client.datasetStatus({ owner, slug: dataset.slug }).catch((e) => (e.code === 'kaggle_auth' || i < 20 ? 'NOT_VISIBLE' : Promise.reject(e)));
      if (st === 'READY') break;
      if (st === 'FAILED' || i > 80) throw new Error(`dataset ${st}`);
    }
    const r = await client.saveKernel({ owner, slug: notebook.slug, title: `asm twin run ${id}`, code: kernelCode, datasets: [`${owner}/${dataset.slug}`], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 4 * 3600 });
    notebook.created = true;
    state.phase = 'running';
    state.notebookUrl = r?.url ?? null;
    save();
    log(`running: ${r?.url ?? notebook.slug}`);
    for (let waited = 0; ; waited += pollMs) {
      await sleep(pollMs);
      ({ status, failureMessage = null } = await client.kernelStatus({ owner, slug: notebook.slug }).catch(() => ({ status: 'UNKNOWN' })));
      if (FINAL_STATUSES.includes(status)) break;
      if (waited > maxMinutes * 60_000) throw new Error(`no result after ${maxMinutes} minutes (last status ${status})`);
    }
    state.phase = 'downloading';
    state.cloudStatus = status;
    save();
    log(`notebook ${status}; downloading into ${runDir}`);
    const { files: outputs, log: runLog } = await client.kernelOutput({ owner, slug: notebook.slug });
    fsImpl.writeFileSync(path.join(runDir, 'run.log'), typeof runLog === 'string' ? runLog : JSON.stringify(runLog ?? ''));
    for (const f of outputs ?? []) {
      const name = path.basename(String(f.fileName));
      if (OUTPUT_NAME.test(name)) await client.download(f.url, path.join(runDir, name), 800 * 1024 ** 2);
    }
  } catch (err) {
    thrown = err;
  }
  let cleanup = null;
  try {
    cleanup = await cleanupKaggle({ kaggle: client, owner, dataset, notebook, dir: runDir });
  } catch (err) {
    cleanup = { allVerified: false, pending: [`cleanup crashed: ${err.message}; check Kaggle → Your Work for ${dataset.slug} and ${notebook.slug}`] };
  }
  const present = fsImpl.readdirSync(runDir);
  const report = present.includes('report.json') ? readJson(fsImpl, path.join(runDir, 'report.json')) : null;
  const decoded = present.includes('twin.mp4') ? await probe(path.join(runDir, 'twin.mp4')) : null;
  const outcome = classifyOutcome({ status: thrown ? 'NOT_FINISHED' : status, failureMessage, present, report, probe: decoded, plan });
  if (thrown) outcome.reasons.unshift(`runner stopped: ${String(thrown.message).slice(0, 300)}`);
  const result = { ...outcome, runDir, cloudStatus: status, cleanup: cleanup.allVerified ? 'verified' : 'pending', cleanupPending: cleanup.pending, finishedAt: new Date().toISOString() };
  fsImpl.writeFileSync(path.join(runDir, 'outcome.json'), `${JSON.stringify(result, null, 2)}\n`);
  state.phase = 'finished';
  save();
  return result;
}
