// swaplist.mjs [--check] - writes runner/.v13-swap.txt: "<sha256>  <path>" for every file the app's vendor sync copies, sorted by path.
// The app's ai-social-manager/test/engine/sync-from-upstream.mjs refuses to copy a runner whose files differ from this list (a file missing,
// extra or with another sha256), so the list must be rewritten after every change to the runner. The hashes are of the RAW bytes of the folder the
// sync reads (the live runner, reels/_kit3d/runner): that folder keeps the original line endings of files git never rewrote (many LF), while
// files git writes on a core.autocrlf checkout get CRLF. So a fresh worktree has other bytes than the live folder. Make the list where the bytes
// are the live ones: run it in the live runner after a merge, or in a byte copy of the live runner plus the files the merge will write (taken
// from a checkout: `git checkout -- <file>` gives the CRLF bytes), and commit the result.
// --check: write nothing, print the differences the sync would report, exit 1 when there are any.
// The selection must stay the same as the sync's: top-level names starting with "." and SKIP_TOP are not copied, folders are copied whole.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_TOP = new Set(['out', 'test', 'node_modules', 'RUNBOOK-4h.md', 'run-tests.mjs', 'sheet.mjs', 'regress.mjs', 'parity.mjs', 'still.mjs']);   // = the sync's SKIP_TOP
const LIST = '.v13-swap.txt';

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const walk = (dir, base) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).replace(/\\/g, '/')]));

/** the files of `runner` the sync copies, as sorted posix paths */
export function swapFiles(runner = RUNNER) {
  return fs.readdirSync(runner).filter((n) => !n.startsWith('.') && !SKIP_TOP.has(n))
    .flatMap((n) => (fs.statSync(path.join(runner, n)).isDirectory() ? walk(path.join(runner, n), runner) : [n])).sort();
}

/** the text of a swap list -> Map(path -> sha256), parsed as the sync does */
export function parseSwapList(text) {
  return new Map(text.split(/\r?\n/).filter(Boolean).map((l) => { const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(l); if (!m) throw new Error(`bad swap list line: ${l}`); return [m[2], m[1]]; }));
}

/** what the sync would refuse: [] when the list matches the folder */
export function swapDrift(runner = RUNNER) {
  const file = path.join(runner, LIST);
  const want = fs.existsSync(file) ? parseSwapList(fs.readFileSync(file, 'utf8')) : new Map(), files = swapFiles(runner), have = new Set(files);
  return [
    ...files.filter((f) => !want.has(f)).map((f) => `${f} is not in ${LIST}`),
    ...[...want.keys()].filter((f) => !have.has(f)).map((f) => `${f} is in ${LIST} but not upstream`),
    ...files.filter((f) => want.has(f) && want.get(f) !== sha256(path.join(runner, f))).map((f) => `${f} differs from ${LIST}`),
  ];
}

export const swapListText = (runner = RUNNER) => swapFiles(runner).map((f) => `${sha256(path.join(runner, f))}  ${f}`).join('\n') + '\n';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const drift = swapDrift();
    console.log(drift.length ? `swap list drift:\n  ${drift.join('\n  ')}` : `${LIST} matches the ${swapFiles().length} files the sync copies`);
    process.exit(drift.length ? 1 : 0);
  }
  fs.writeFileSync(path.join(RUNNER, LIST), swapListText());
  console.log(`wrote ${LIST}: ${swapFiles().length} files`);
}
