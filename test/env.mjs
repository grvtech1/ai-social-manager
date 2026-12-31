// Preloaded into every test process: a private, throw-away data directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Node retries a removal Windows refuses for a moment (a file an exiting ffmpeg, or a virus scan of a file just
// written, still holds): a test process's own folder a few times, a whole run's for up to ~16 s at its very end.
const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
const REMOVE_RUN = { ...REMOVE, maxRetries: 10, retryDelay: 300 };
// One folder per test run: the process that starts the run (npm test's runner, or a test file run on its own) makes it,
// named with its process id; every test process of the run makes its own folder inside, and the starter removes the
// whole run when it exits. The runner always exits normally, after its test processes; a test process ended before
// its own clean-up runs used to leave its folder behind (on 19 Oct 2026 full runs left ~60 folders, 0.6 GB, each time:
// the disk went under 1 GB).
const inherited = Boolean(process.env.ASM_TEST_RUN_DIR) && fs.existsSync(process.env.ASM_TEST_RUN_DIR);
const runDir = inherited ? process.env.ASM_TEST_RUN_DIR : fs.mkdtempSync(path.join(os.tmpdir(), `asm-test-run-${process.pid}-`));
process.env.ASM_TEST_RUN_DIR = runDir;
// Leftovers of earlier runs go now when the process that started them is gone, else once they are an hour old (a
// running suite's folder never is: a full run takes ~20 minutes, and every test process that starts freshens it).
const STALE_MS = 3600_000;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // it exists, it is just not ours
  }
};
for (const name of fs.readdirSync(os.tmpdir())) {
  const old = path.join(os.tmpdir(), name);
  if (!name.startsWith('asm-test-') || old === runDir) continue;
  const starter = Number(/^asm-test-run-(\d+)-/.exec(name)?.[1]);
  try {
    if ((Number.isInteger(starter) && !alive(starter)) || Date.now() - fs.statSync(old).mtimeMs > STALE_MS) fs.rmSync(old, REMOVE);
  } catch {
    // another test process got there first, or Windows still holds it: the next run tries again
  }
}
const dir = fs.mkdtempSync(path.join(runDir, 'p-'));
process.env.ASM_DATA_DIR = dir;
// A test that runs the whole app must not start the PowerShell that keeps the laptop awake (src/core/keep-awake.js).
process.env.ASM_NO_KEEP_AWAKE = '1';
// Tests never download speech models; uploaded narration falls back to word-count timing.
process.env.ASM_DISABLE_WHISPER = '1';
// ...nor the Kokoro voice model (a render that needs it fails fast instead of downloading 325 MB).
process.env.ASM_NO_MODEL_DOWNLOADS = '1';
// Test renders are a few MB in a throw-away folder: the 2 GB a real render needs is not asked of them.
process.env.ASM_MIN_FREE_BYTES = String(300e6);
// Renders keep no stage results (src/media/stage-cache.js) unless a test of the cache turns it on: a suite's hundred
// renders would otherwise fill a nearly full disk with them.
process.env.ASM_STAGE_CACHE = 'off';
process.on('exit', () => {
  try {
    if (inherited) fs.rmSync(dir, REMOVE);
    else fs.rmSync(runDir, REMOVE_RUN);
  } catch {
    // Windows may still hold a handle: the next run sweeps it.
  }
});
// No test reaches the real web through the research reader: one that does not stand in for the network
// (t.mock.method(transport, 'get', …)) fails at once, instead of waiting 20 s on a real server and passing or failing
// with the weather. Imported after ASM_DATA_DIR is set, like every app module.
const { transport } = await import('../src/research/fetch.js');
transport.get = async (url) => {
  throw new Error(`A test tried to read ${url} from the real network: stand in for it with t.mock.method(transport, 'get', …)`);
};
