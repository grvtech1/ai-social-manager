// riso.voice.collect: download the raw takes from the Kaggle notebook output.
// Modelled on voice-runs.js importRun; hardened for the security concerns below.
//
// Security contract:
//   • TAKES_ALLOW_RE: only files matching the allow-list are downloaded (no path traversal).
//   • Each Kaggle filename is validated: no ../, no absolute paths.
//   • No symlinks in the destination folder are allowed.
//   • Size cap: individual files and total download are bounded.
//   • Count check: downloaded wav count must equal unitCount × seedCount.
//   • Cleanup via kaggle-cleanup.js; retried after 24 h on failure.
//   • The .app-run.json marker is written last (atomic indicator that the download is complete).
//   • No token values are ever written to disk, logged, or put in result_json.
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from '../../core/util.js';
import { AppError } from '../../core/errors.js';
import { kaggleForOwner, recordUsage } from '../../cloud/accounts.js';
import { cleanupKaggle } from '../../cloud/kaggle-cleanup.js';
import { localTools } from '../../core/local-tools.js';
import { getRisoVoiceRun, updateRisoRun, RISO_ACTIVE } from './launch.js';
import { schedulePoll, failRun, cleanRun, ownDataset, ownNotebook, advance } from './dispatch.js';

const MINUTE = 60_000;

/** Download allow-list: only these filenames are accepted from Kaggle output. */
export const TAKES_ALLOW_RE = /^(report\.json|run\.log|asr\.json|v_[A-Za-z0-9_]+\.wav)$/;

// Size caps per file and total.
const MAX_WAV_BYTES = 20 * 1024 * 1024;    // 20 MB per wav take
const MAX_JSON_BYTES = 10 * 1024 * 1024;   // 10 MB for asr.json / report.json
const MAX_LOG_BYTES = 1 * 1024 * 1024;     // 1 MB for run.log
const MAX_TOTAL_BYTES = 500 * 1024 * 1024; // 500 MB total

function sizeCap(name) {
  if (name.endsWith('.wav')) return MAX_WAV_BYTES;
  if (name === 'run.log') return MAX_LOG_BYTES;
  return MAX_JSON_BYTES;
}

/**
 * Validate a Kaggle filename for safety:
 * - Matches the allow-list
 * - No path separators or traversal
 * - Not an absolute path
 * Returns the validated name or throws.
 */
export function validateTakeFileName(name) {
  if (typeof name !== 'string') throw new AppError('invalid_file', 'File name is not a string.');
  // Unix absolute paths (start with /) must be caught before the generic separator check.
  if (name.startsWith('/')) {
    throw new AppError('invalid_file', `Kaggle file name is an absolute path: ${name.slice(0, 80)}`);
  }
  if (name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new AppError('invalid_file', `Kaggle file name contains path separators: ${name.slice(0, 80)}`);
  }
  if (!TAKES_ALLOW_RE.test(name)) {
    throw new AppError('invalid_file', `Kaggle file '${name.slice(0, 80)}' is not in the download allow-list.`);
  }
  return name;
}

/** Refuse symlinks at the destination path. Returns true when safe. */
function isNotSymlink(p) {
  try {
    return !fs.lstatSync(p).isSymbolicLink();
  } catch {
    return true; // does not exist — safe to create
  }
}

/**
 * riso.voice.collect: download the raw takes for a completed Kaggle run.
 * Injectable `client` for tests.
 */
export async function collectRisoVoiceTakes({ db, secrets, settings, runId, log = () => {}, client = null, _workDir = null }) {
  const run = getRisoVoiceRun(db, runId);
  if (!run) return { skipped: 'missing' };
  if (!['running', 'downloading'].includes(run.status)) return { skipped: run.status };

  if (!advance(db, runId, ['running', 'downloading'], { status: 'downloading' })) return { skipped: 'cancelled' };

  const workDir = _workDir ?? localTools().risoWorkDir;
  if (!workDir) throw new AppError('config_missing', 'risoWorkDir is not configured in local-tools.json.');

  const destDir = path.join(workDir, 'voice-data', run.id);

  let kaggle = null;
  try {
    kaggle = client ?? await kaggleForOwner({ db, secrets, owner: run.owner });
    if (!kaggle) {
      return failRun({ db, runId, reason: `No saved token for Kaggle account ${run.owner}`, kaggle: null, log });
    }

    const nbOwner = run.owner;
    const nbSlug = run.kernel_ref ? String(run.kernel_ref).split('/')[1] : null;
    if (!nbSlug) return failRun({ db, runId, reason: 'kernel_ref is missing — cannot collect output', kaggle, log });

    const { files } = await kaggle.kernelOutput({ owner: nbOwner, slug: nbSlug });
    const fileList = files ?? [];

    // Validate all filenames before touching the filesystem.
    const allowedFiles = [];
    for (const f of fileList) {
      try {
        validateTakeFileName(f.name);
        allowedFiles.push(f);
      } catch (err) {
        log(`Skipping Kaggle file '${String(f.name).slice(0, 80)}': ${err.message}`, null, 'warn');
      }
    }

    // Create dest dir only after validation.
    fs.mkdirSync(destDir, { recursive: true });

    let totalBytes = 0;

    // Download all allowed files.
    for (const f of allowedFiles) {
      const dest = path.join(destDir, f.name);
      // Refuse symlinks at the destination.
      if (!isNotSymlink(dest)) {
        return failRun({ db, runId, reason: `Download refused: symlink found at ${f.name}`, kaggle, log });
      }
      const cap = sizeCap(f.name);
      try {
        await kaggle.download(f.url, dest, cap);
      } catch (err) {
        return failRun({ db, runId, reason: err.message, kaggle, log });
      }
      totalBytes += fs.existsSync(dest) ? fs.statSync(dest).size : 0;
      if (totalBytes > MAX_TOTAL_BYTES) {
        return failRun({ db, runId, reason: `Total download size exceeded ${MAX_TOTAL_BYTES / 1024 / 1024} MB`, kaggle, log });
      }
    }

    // Parse asr.json to verify unit count.
    const asrPath = path.join(destDir, 'asr.json');
    if (!fs.existsSync(asrPath)) {
      return failRun({ db, runId, reason: 'asr.json not found in Kaggle output', kaggle, log });
    }
    let unitCount = 0;
    try {
      const asr = JSON.parse(fs.readFileSync(asrPath, 'utf8'));
      unitCount = typeof asr === 'object' && asr !== null && !Array.isArray(asr) ? Object.keys(asr).length : 0;
    } catch (err) {
      return failRun({ db, runId, reason: `asr.json is not valid JSON: ${err.message}`, kaggle, log });
    }

    const seeds = JSON.parse(run.seeds_json ?? '[]');

    // Count downloaded wav files.
    const wavFiles = fs.readdirSync(destDir).filter((n) => /^v_[A-Za-z0-9_]+\.wav$/.test(n));
    const expectedWavs = unitCount * seeds.length;
    if (expectedWavs > 0 && wavFiles.length !== expectedWavs) {
      return failRun({
        db, runId,
        reason: `Take count mismatch: expected ${expectedWavs} wav files (${unitCount} units × ${seeds.length} seeds), got ${wavFiles.length}`,
        kaggle, log,
      });
    }

    // Write the .app-run.json marker last (atomic indicator of a complete download).
    fs.writeFileSync(
      path.join(destDir, '.app-run.json'),
      JSON.stringify({ runId: run.id, downloadedAt: nowIso(), files: allowedFiles.map((f) => f.name) }),
    );

    // Clean up Kaggle.
    const cleanup = await cleanupKaggle({
      kaggle, owner: run.owner,
      dataset: run.dataset_ref ? { slug: ownDataset(run), created: true } : null,
      notebook: run.kernel_ref ? { slug: ownNotebook(run), created: true } : null,
    });

    const at = nowIso();
    db.run(
      `UPDATE riso_voice_runs SET status = 'done', result_json = ?, cleanup_json = ?, finished_at = ?, updated_at = ? WHERE id = ?`,
      JSON.stringify({ wavCount: wavFiles.length, unitCount, seeds: seeds.length }),
      JSON.stringify(cleanup), at, at, run.id,
    );
    if (run.started_at && run.owner) {
      recordUsage(db, { owner: run.owner, kind: 'voice', ref: run.id, startedAt: run.started_at, finishedAt: at });
    }
    if (!cleanup.allVerified) schedulePoll(db, runId, 24 * 60 * MINUTE, ':cleanup');

    log(`Riso takes collected: ${wavFiles.length} wavs in ${destDir}`);
    return { status: 'done', wavCount: wavFiles.length, unitCount };
  } catch (err) {
    return failRun({ db, runId, reason: err.message, kaggle, log });
  }
}
