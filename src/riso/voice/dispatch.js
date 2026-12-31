// riso.voice.dispatch: upload lines.json + ref.wav to a private Kaggle dataset, start
// the voxcpm2-takes-kernel notebook. Modelled on voice-runs.js dispatchVoiceRun.
//
// Security contract:
//   • The kernel file is loaded from src/cloud/voxcpm2-takes-kernel.py (app-managed copy).
//   • GPU-busy → revert to 'uploading' and re-enqueue with exponential back-off.
//   • "Lost start" check: after saveKernel, the notebook must be visible (3 launched → 2 created).
//   • The quota guard (overBudget) runs AFTER whoami (needs the actual owner).
//   • Tokens are only decrypted by kaggleFor/kaggleForOwner — never logged or put in DB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso } from '../../core/util.js';
import { AppError } from '../../core/errors.js';
import { createKaggleClient } from '../../cloud/kaggle.js';
import { ACCOUNT_SLOTS, OWNERS_KEY, kaggleForOwner, overBudget, recordUsage, KAGGLE_OWNER } from '../../cloud/accounts.js';
import { cleanupKaggle } from '../../cloud/kaggle-cleanup.js';
import { enqueue } from '../../jobs/queue.js';
import { assertNotHisReel, getRisoVoiceRun, updateRisoRun, unitsSha, RISO_ACTIVE } from './launch.js';
import { readManifest } from '../from-content/folder.js';
import { updateStep } from '../steps-store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const KERNEL_PATH = path.join(here, '..', '..', 'cloud', 'voxcpm2-takes-kernel.py');

const MINUTE = 60_000;
const GPU_BUSY = /GPU session count/i;
const YOUNG_MS = 10 * MINUTE;
const MAX_GPU_RETRIES = 5;
const GPU_RETRY_WAIT_MIN = Object.freeze([2, 5, 10, 20, 30]);

/** Advance the run only from one of `from` statuses. Returns true if it moved. */
function advance(db, id, from, fields) {
  const cols = Object.keys(fields);
  return db.run(
    `UPDATE riso_voice_runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?
       WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`,
    ...cols.map((c) => fields[c]), nowIso(), id, ...from,
  ).changes > 0;
}

function later(ms) {
  return new Date(Date.now() + ms).toISOString();
}

function schedulePoll(db, runId, ms, suffix = '') {
  const n = (db.get('SELECT polls FROM riso_voice_runs WHERE id = ?', runId)?.polls ?? 0) + 1;
  db.run('UPDATE riso_voice_runs SET polls = ?, updated_at = ? WHERE id = ?', n, nowIso(), runId);
  enqueue(db, {
    type: 'riso.voice.poll',
    payload: { runId },
    runAfter: later(ms),
    idempotencyKey: `riso.voice.poll:${runId}:${n}${suffix}`,
    maxAttempts: 1,
  });
}

async function failRun({ db, runId, reason, kaggle, log }) {
  const run = getRisoVoiceRun(db, runId);
  if (!run) return { skipped: 'missing' };
  log(`Riso voice run failed: ${reason}`, null, 'warn');
  const cleanup = await cleanRun(db, run, kaggle);
  const at = nowIso();
  db.run(
    `UPDATE riso_voice_runs SET status = 'failed', error = ?, cleanup_json = ?, finished_at = ?, updated_at = ? WHERE id = ?`,
    String(reason ?? 'unknown').slice(0, 2000), JSON.stringify(cleanup), at, at, runId,
  );
  if (run.started_at && run.owner) {
    recordUsage(db, { owner: run.owner, kind: 'voice', ref: run.id, startedAt: run.started_at, finishedAt: at });
  }
  if (!cleanup.allVerified) schedulePoll(db, runId, 15 * MINUTE, ':cleanup');
  // Step lifecycle: mark the voice step failed (guard against superseded steps).
  if (run.step_id) {
    try {
      const s = db.get('SELECT status FROM riso_steps WHERE id = ?', run.step_id);
      if (s && s.status !== 'superseded') updateStep(db, run.step_id, { status: 'failed', error: String(reason ?? 'unknown').slice(0, 2000) });
    } catch {}
  }
  return { status: 'failed', reason };
}

async function cleanRun(db, run, kaggle) {
  const NOTHING = Object.freeze({ resources: [], pending: [], allVerified: true });
  const ds = run.dataset_ref ? ownDataset(run) : null;
  const nb = run.kernel_ref ? ownNotebook(run) : null;
  if (!ds && !nb) return { at: nowIso(), ...NOTHING };
  if (!kaggle) {
    const what = [ds && `${run.owner}/${ds}`, nb && `${run.owner}/${nb}`].filter(Boolean).join(' and ');
    return { at: nowIso(), resources: [], pending: [`No token for ${run.owner}: delete ${what} in Kaggle → Your Work`], allVerified: false };
  }
  try {
    // LOW 7: use created_at as fallback — updated_at is bumped by every poll and would stay "young" forever.
    const recent = (iso) => Date.now() - Date.parse(iso ?? run.created_at) < YOUNG_MS;
    const young = {
      dataset: !run.dataset_seen && recent(run.submitted_at),
      notebook: !run.notebook_seen && recent(run.started_at ?? run.submitted_at),
    };
    const receipt = await cleanupKaggle({ kaggle, owner: run.owner, dataset: ds ? { slug: ds, created: true } : null, notebook: nb ? { slug: nb, created: true } : null, young });
    return { ...receipt, young: young.dataset || young.notebook };
  } catch (err) {
    return { at: nowIso(), resources: [], pending: [`Could not check Kaggle (${String(err?.message ?? err).slice(0, 200)}): retrying`], allVerified: false };
  }
}

const slugPart = (runName) => String(runName).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50);
const datasetSlug = (runName) => `riso-takes-${slugPart(runName)}`;
const notebookSlug = (runName) => `riso-takes-nb-${slugPart(runName)}`;
const KAGGLE_SLUG = /^[a-z0-9][a-z0-9-]{0,49}$/;

function ownDataset(run) {
  const slug = datasetSlug(run.run_name);
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && KAGGLE_SLUG.test(slug) && run.dataset_ref === `${run.owner}/${slug}` ? slug : null;
}

function ownNotebook(run) {
  const slug = notebookSlug(run.run_name);
  return KAGGLE_OWNER.test(String(run.owner ?? '')) && KAGGLE_SLUG.test(slug) && run.kernel_ref === `${run.owner}/${slug}` ? slug : null;
}

export { ownDataset, ownNotebook, cleanRun, schedulePoll, failRun, advance };

/**
 * riso.voice.dispatch: upload the voice units + ref clip to Kaggle and start the kernel.
 * Injectable `client` for tests (default null → real Kaggle from secrets).
 */
export async function dispatchRisoVoiceRun({ db, secrets, settings, runId, log = () => {}, client = null, make = createKaggleClient, _workDir = null, _refDir = null, _reelsRoot = null }) {
  const run = getRisoVoiceRun(db, runId);
  if (!run || run.status !== 'uploading') {
    if (run?.status === 'queued') {
      // Advance from queued → uploading before starting.
      if (!advance(db, runId, ['queued'], { status: 'uploading' })) return { skipped: 'cancelled' };
    } else {
      return { skipped: run?.status ?? 'missing' };
    }
  }
  if (!advance(db, runId, ['queued', 'uploading'], { status: 'uploading' })) return { skipped: 'cancelled' };

  let kaggle = null;
  try {
    // Determine the right token: if owner is already known, use kaggleForOwner; else slot 1.
    if (run.owner && KAGGLE_OWNER.test(run.owner)) {
      kaggle = client ?? await kaggleForOwner({ db, secrets, owner: run.owner });
      if (!kaggle) throw new AppError('kaggle_account_missing', `No saved Kaggle token belongs to ${run.owner}.`, { retryable: false });
    } else {
      // H1: Default path always uses slot 1 directly — never allows settings.cloud.accounts.voice
      // to redirect to a brother's slot (kaggleFor would do that).
      if (!client) {
        const token = await secrets.get(ACCOUNT_SLOTS[1]);
        if (!token) throw new AppError('kaggle_token_missing', 'No Kaggle API token is saved.', { retryable: false });
        kaggle = make({ token });
      } else {
        kaggle = client;
      }
    }

    const owner = await kaggle.whoami();
    if (!KAGGLE_OWNER.test(owner)) throw new AppError('kaggle_auth', 'Kaggle token is invalid.', { retryable: false });

    // H1: Owner mismatch checks — refuse if the token belongs to someone unexpected.
    if (run.owner && KAGGLE_OWNER.test(run.owner) && owner !== run.owner) {
      throw new AppError('kaggle_auth', `Token returned unexpected owner '${owner}' (expected '${run.owner}').`, { retryable: false });
    }
    if (!run.owner) {
      // Default path (slot 1): verify against cached known owner if available.
      const cachedRow = db.get('SELECT value_json FROM settings WHERE key = ?', OWNERS_KEY);
      if (cachedRow?.value_json) {
        try {
          const cached = JSON.parse(cachedRow.value_json);
          const knownOwner = cached?.['1']?.owner;
          if (knownOwner && KAGGLE_OWNER.test(knownOwner) && owner !== knownOwner) {
            throw new AppError('kaggle_auth', `Slot 1 token now belongs to '${owner}', expected '${knownOwner}' — check Kaggle account in Setup.`, { retryable: false });
          }
        } catch (err) {
          if (err?.code === 'kaggle_auth') throw err;
        }
      }
    }
    if (overBudget(db, settings, owner)) {
      throw new AppError('kaggle_quota', `Kaggle account ${owner} has nearly used this week's free GPU.`, { retryable: false });
    }
    updateRisoRun(db, runId, { owner });

    // Prepare the data files.
    const units = JSON.parse(run.seeds_json ?? '[]'); // seeds are in seeds_json; units_sha was set at queue time
    // Load the voice units from the step's episode to build lines.json.
    const stepRow = db.get('SELECT s.id, e.reel_rel FROM riso_steps s JOIN riso_episodes e ON s.episode_id = e.id WHERE s.id = ?', run.step_id);
    if (!stepRow) throw new Error('Voice step not found in DB');

    const tools = (await import('../../core/local-tools.js')).localTools();
    const workDir = _workDir ?? tools.risoWorkDir;
    if (!workDir) throw new Error('risoWorkDir is not configured in local-tools.json');

    // His reference clip + its text (the folder the outside launcher uses: AI-PopUp-review/180-VOICESTUDIO-BLIND/ref),
    // named as risoVoiceRefDir in data/local-tools.json. No guessing: unset -> the run stops before any upload.
    const refDirSetting = _refDir || tools.risoVoiceRefDir || (_workDir ? path.join(_workDir, 'voice', 'ref') : '');
    if (!refDirSetting) throw new Error('Name the voice reference folder as risoVoiceRefDir in data/local-tools.json.');
    // LOW 12: Reject relative paths BEFORE resolving — path.resolve() silently makes them absolute,
    // hiding the misconfiguration. Only the fallback (_workDir/voice/ref) may be relative internally.
    if (!_refDir && refDirSetting !== path.join(_workDir ?? '', 'voice', 'ref') && tools.risoVoiceRefDir && !path.isAbsolute(tools.risoVoiceRefDir)) {
      throw new Error('risoVoiceRefDir must be an absolute path in local-tools.json.');
    }
    if (_refDir && !path.isAbsolute(_refDir)) {
      throw new Error('risoVoiceRefDir must be an absolute path in local-tools.json.');
    }
    const refDir = path.resolve(refDirSetting);
    const refClip = path.join(refDir, 'ref_plus.wav');
    if (!fs.existsSync(refClip)) throw new Error('Voice reference clip ref_plus.wav not found in the voice reference folder');

    // M7: Refuse symlinks, verify path is inside voice/ref, enforce 50 MB cap.
    const refStat = fs.lstatSync(refClip);
    if (refStat.isSymbolicLink()) throw new Error('Voice reference clip is a symlink — refusing to upload.');
    const refReal = fs.realpathSync(refClip);
    const refRel = path.relative(fs.realpathSync(refDir), refReal);
    if (refRel !== 'ref_plus.wav') throw new Error('Voice reference clip is outside the voice reference folder.');
    const REF_MAX_BYTES = 50 * 1024 * 1024;
    if (refStat.size > REF_MAX_BYTES) throw new Error(`Voice reference clip is too large (${refStat.size} bytes, max 50 MB).`);

    // H4a: The reference text must accompany the reference clip.
    const refText = path.join(refDir, 'ref_text.txt');
    const refTextStat = fs.existsSync(refText) ? fs.lstatSync(refText) : null;
    if (!refTextStat || !refTextStat.isFile()) throw new Error('Voice reference text ref_text.txt not found in the voice reference folder');
    // LOW 12: risoVoiceRefDir must be absolute; ref_text.txt must not exceed 64 KB.
    if (!path.isAbsolute(refDir)) throw new Error('risoVoiceRefDir must be an absolute path in local-tools.json.');
    const REF_TEXT_MAX_BYTES = 64 * 1024;
    if (refTextStat.size > REF_TEXT_MAX_BYTES) throw new Error(`Voice reference text ref_text.txt exceeds the 64 KB limit (${refTextStat.size} bytes).`);

    // Load the voice units from the episode's voice/job-inputs/units_v1.json.
    const resolvedRoot = _reelsRoot ?? ((await import('../../web/reels-paths.js')).reelsProjectsRoot?.() ?? null);
    const unitsFile = resolvedRoot ? path.join(resolvedRoot, stepRow.reel_rel, 'voice', 'job-inputs', 'units_v1.json') : null;
    if (!unitsFile || !fs.existsSync(unitsFile)) throw new Error('Voice units file not found (voice/job-inputs/units_v1.json)');

    const rawUnits = JSON.parse(fs.readFileSync(unitsFile, 'utf8'));
    const lines = Array.isArray(rawUnits) ? rawUnits : (rawUnits.units ?? []);

    // L5: Validate unit ids and verify units match what was hashed at queue time.
    const linesForUpload = lines.map((u) => ({ id: u.id, text: u.text }));
    // HIGH: Use ^u\d+[a-z]?$ to allow alternate takes like u1600b, u707a.
    if (!linesForUpload.every((u) => /^u\d+[a-z]?$/.test(u.id))) {
      throw new AppError('units_invalid', 'Voice unit ids must follow the u<N> or u<N><letter> pattern (u01, u1600b, …).', { retryable: false });
    }
    if (run.units_sha && unitsSha(linesForUpload) !== run.units_sha) {
      throw new AppError('units_mismatch', 'Voice units on disk changed since the run was queued — cancel and re-queue.', { retryable: false });
    }

    const seeds = JSON.parse(run.seeds_json ?? '[]');

    const dataDir = path.join(workDir, 'voice-data', run.id);
    fs.mkdirSync(dataDir, { recursive: true });

    // Write lines.json: [{id, text}] subset.
    const linesFile = path.join(dataDir, 'lines.json');
    fs.writeFileSync(linesFile, JSON.stringify(linesForUpload));

    // H4b: Inject SEEDS as an os.environ assignment at the top of the kernel.
    // kernelEnvVars is not passed through by kaggle.js, so we patch the code directly.
    const kernelBody = fs.readFileSync(KERNEL_PATH, 'utf8');
    // L6: The pip install line in the kernel is intentionally left as-is (network allowed on Kaggle).
    const kernelCode = `import os\nos.environ["SEEDS"] = ${JSON.stringify(seeds.join(','))}\n${kernelBody}`;

    const dsSlug = datasetSlug(run.run_name);
    const nbSlug = notebookSlug(run.run_name);
    const NOTE = 'Private riso takes dataset of the AI Social Manager app. Deleted when done.';

    // LOW 11: Cancel check BEFORE uploading blobs — the user cancelled but blobs are already staged.
    if (!advance(db, runId, ['uploading'], { status: 'uploading' })) return { status: 'cancelled' };

    // Upload the data files (lines, ref clip, ref text). Never what he said himself: asked right before the words leave.
    assertNotHisReel(db, run.episode_id, readManifest(path.join(resolvedRoot, stepRow.reel_rel))?.contentId);
    const [tokLines, tokRef, tokRefText] = await Promise.all([
      kaggle.uploadFile(linesFile, 'lines.json'),
      kaggle.uploadFile(refClip, 'ref.wav'),
      kaggle.uploadFile(refText, 'ref_text.txt'),
    ]);

    // Clean up local copies.
    fs.rmSync(linesFile, { force: true });

    // M4: Re-check cancel status before each Kaggle write.
    if (!advance(db, runId, ['uploading'], { status: 'uploading' })) return { status: 'cancelled' };

    // Create the dataset.
    updateRisoRun(db, runId, { dataset_ref: `${owner}/${dsSlug}` });
    await kaggle.createDataset({ owner, slug: dsSlug, title: `riso takes ${run.id}`.slice(0, 50), fileTokens: [tokLines, tokRef, tokRefText], description: NOTE });

    // M4: Re-check cancel status before kernel save.
    if (!advance(db, runId, ['uploading'], { status: 'uploading' })) return { status: 'cancelled' };

    // Start the notebook.
    const timeoutSeconds = (settings.risoReels?.voiceRunMinutes ?? 150) * 60;
    updateRisoRun(db, runId, { kernel_ref: `${owner}/${nbSlug}` });
    let r;
    try {
      r = await kaggle.saveKernel({
        owner, slug: nbSlug,
        // M3: title must equal the slug words so Kaggle never derives a different slug from it.
        title: nbSlug.slice(0, 50),
        code: kernelCode,
        datasets: [`${owner}/${dsSlug}`],
        machineShape: 'NvidiaTeslaT4',
        timeoutSeconds,
        // Note: kernelEnvVars is intentionally omitted — kaggle.js drops it.
        // SEEDS is injected directly into the kernel code (see H4b above).
      });
    } catch (err) {
      if (GPU_BUSY.test(String(err?.message))) {
        advance(db, runId, ['uploading'], { status: 'uploading' }); // keep at uploading
        const retries = (db.get('SELECT gpu_retries FROM riso_voice_runs WHERE id = ?', runId)?.gpu_retries ?? 0) + 1;
        updateRisoRun(db, runId, { gpu_retries: retries });
        if (retries >= MAX_GPU_RETRIES) {
          await failRun({ db, runId, reason: `GPU busy — no free Kaggle GPU found after ${MAX_GPU_RETRIES} tries (try again later)`, kaggle, log });
          return { status: 'failed', reason: 'GPU busy' };
        }
        const waitMin = GPU_RETRY_WAIT_MIN[retries - 1] ?? 30;
        log(`GPU busy (${retries}/${MAX_GPU_RETRIES}), riso.voice.dispatch retry in ${waitMin} min`);
        enqueue(db, {
          type: 'riso.voice.dispatch',
          payload: { runId },
          runAfter: later(waitMin * MINUTE),
          idempotencyKey: `riso.voice.dispatch:${runId}:retry:${retries}`,
          maxAttempts: 1,
        });
        return { status: 'uploading', waiting: 'free Kaggle GPU', retry: retries };
      }
      throw err;
    }

    // M2 (was L3): After saveKernel returns, always advance to running.
    // The old kernelStatus check here used wrong error codes — the real Kaggle client throws
    // kaggle_auth (403) and IntegrationError/502 (not kaggle_not_found/404) so the
    // "confirmed 404 → lost start" branch never fired in production, but a transient 502 would
    // incorrectly leave the run stuck in 'uploading'. Now: always set running + notebook_seen=0
    // and let watchNotebook's young logic handle any real failure on the first poll.
    const at = nowIso();
    if (!advance(db, runId, ['uploading'], { status: 'running', submitted_at: at, started_at: at, notebook_seen: 0 })) {
      return { status: 'cancelled' };
    }
    // M1: Trust only our pre-computed slug — never adopt a slug from Kaggle's response.
    const kernelRef = `${owner}/${nbSlug}`;
    updateRisoRun(db, runId, {
      kernel_ref: kernelRef,
      kernel_url: `https://www.kaggle.com/code/${kernelRef}`,
      // L4: Store the uploaded lines count so collect can verify wavs = lines × seeds.
      result_json: JSON.stringify({ linesCount: linesForUpload.length }),
    });
    schedulePoll(db, runId, 2 * MINUTE);
    log(`Riso voice run on Kaggle as ${owner}: https://www.kaggle.com/code/${kernelRef}`);
    return { runId, owner, status: 'running' };
  } catch (err) {
    // Security: never store a raw error message that might echo a token value.
    // kaggle_auth errors from whoami can contain the token if the client echoes it.
    const safeReason = err?.code === 'kaggle_auth' ? (err.message.includes('expected') || err.message.includes('owner') ? err.message : 'Kaggle authentication failed.') : err.message;
    return failRun({ db, runId, reason: safeReason, kaggle, log });
  }
}
