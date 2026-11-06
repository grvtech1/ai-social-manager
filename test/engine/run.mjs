// run.mjs [name-part ...] - runs the reel engine tests (test/engine/*.test.mjs), ONE FILE AT A TIME (npm run test:engine).
// browser.* files open Chrome and take the render lock: they run only with ASM_HEAVY_TESTS=1.
// Every file gets a time limit (FILE_TIMEOUT_MS); a file that hangs is killed and counted as failed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FILE_TIMEOUT_MS = 10 * 60 * 1000;
const here = path.dirname(fileURLToPath(import.meta.url));
const preload = pathToFileURL(path.join(here, 'preload.mjs')).href;
const heavy = process.env.ASM_HEAVY_TESTS === '1';
const parts = process.argv.slice(2);

const files = fs.readdirSync(here).filter((f) => f.endsWith('.test.mjs'))
  .filter((f) => heavy || !f.startsWith('browser.'))
  .filter((f) => !parts.length || parts.some((p) => f.includes(p))).sort();

const failed = files.filter((f) => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', preload, '--test', path.join(here, f)],
    { stdio: 'inherit', timeout: FILE_TIMEOUT_MS, killSignal: 'SIGKILL' });
  return r.status !== 0;
});
process.stdout.write(`\nengine tests: ${files.length} files run, ${failed.length} failed${failed.length ? `: ${failed.join(', ')}` : ''}${heavy ? '' : ' (browser.* files skipped: set ASM_HEAVY_TESTS=1)'}\n`);
process.exit(failed.length ? 1 : 0);
