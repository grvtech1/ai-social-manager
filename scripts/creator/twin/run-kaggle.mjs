// Run the AI-twin kernel (kernel.py) on a free Kaggle T4 x2: private dataset → notebook →
// download → delete both (checked). Needs the creator's go for each run (it uploads his media).
//   node scripts/creator/twin/run-kaggle.mjs <work dir> [new out dir] [--protect <dir>]...
// <work dir>/in/ holds this video's inputs: base.mp4 (25 fps face footage), ref.wav or
// voice-note.wav, speech.json, plan.json ({ scenes: "all" | [n, n+1, ...], switchAt, steps,
// guidance }), optional sources.json (where every input came from) and, for a lip-sync-only rerun,
// narration.wav + markers.json + sentences.json from an earlier run.
// Results go to a NEW folder (<work>/runs/run-<id>/ unless a new or empty folder is named). Nothing
// is deleted locally; folders of the originals listed in sources.json, the repository, the app's
// data and every --protect folder can never be the output. Exit code 0 = technical-complete
// (still needs review), 1 = failed (diagnostics kept), 2 = refused before any upload.
// Token from the app's encrypted store; never printed. A 2-scene test takes ~30 min.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { paths } from '../../../src/config.js';
import { createSecretStore } from '../../../src/core/secrets.js';
import { createKaggleClient } from '../../../src/cloud/kaggle.js';
import { probe } from '../../../src/media/ffmpeg.js';
import { RunnerError, checkInputs, runTwinJob } from './runner-lib.mjs';

const here = import.meta.dirname;
const { values, positionals } = parseArgs({ allowPositionals: true, options: { protect: { type: 'string', multiple: true } } });
const [work, requestedOut = null] = positionals;
if (!work) {
  console.error('Usage: node scripts/creator/twin/run-kaggle.mjs <work dir with in/> [new out dir] [--protect <dir>]...');
  process.exit(2);
}
const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sourcesFile = path.join(work, 'in', 'sources.json');
const originals = fs.existsSync(sourcesFile) ? (JSON.parse(fs.readFileSync(sourcesFile, 'utf8')).sources ?? []).map((s) => path.dirname(s.path)) : [];
const protectedRoots = [path.resolve(here, '../../..'), paths.data, ...originals, ...(values.protect ?? [])];

async function decode(file) {
  try {
    const p = await probe(file);
    const has = (type) => (p.streams ?? []).some((s) => s.codec_type === type);
    return { ok: true, duration: Number(p.format?.duration ?? 0), video: has('video'), audio: has('audio') };
  } catch (err) {
    return { ok: false, error: String(err.message).slice(0, 200) };
  }
}

try {
  checkInputs(work);
  const client = createKaggleClient({ token: await createSecretStore({ dir: paths.secrets }).get('kaggle_api_token'), timeoutMs: 600_000 });
  const retrying = Object.fromEntries(Object.entries(client).map(([k, fn]) => [k, typeof fn !== 'function' || ['whoami', 'saveKernel', 'kernelStatus', 'createDataset'].includes(k) ? fn : async (...a) => {
    for (let i = 1; ; i += 1) {
      try {
        return await fn(...a);
      } catch (e) {
        if (i >= 6 || e.code === 'kaggle_auth' || e.retryable === false) throw e;
        say(`retry ${i} (${k}): ${e.message}`);
        await new Promise((r) => setTimeout(r, 15_000 * i));
      }
    }
  }]));
  const result = await runTwinJob({
    work,
    requestedOut,
    protectedRoots,
    client: retrying,
    codeDir: here,
    kernelCode: fs.readFileSync(path.join(here, 'kernel.py'), 'utf8'),
    probe: decode,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: say,
  });
  say(`${result.state.toUpperCase()} → ${result.runDir}`);
  for (const r of result.reasons) say(`  - ${r}`);
  say(`cleanup ${result.cleanup}${result.cleanupPending.length ? `: ${result.cleanupPending.join(' | ')}` : ''}`);
  say(result.state === 'technical-complete' ? 'Technical output only: mouth/teeth, voice and delivery still need the creator\'s review.' : 'Not usable: fix the reasons above; the folder keeps the diagnostics.');
  process.exitCode = result.state === 'technical-complete' ? 0 : 1;
} catch (err) {
  if (!(err instanceof RunnerError)) throw err;
  console.error(`Refused before any upload: ${err.message}`);
  process.exitCode = 2;
}
