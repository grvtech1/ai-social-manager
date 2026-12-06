// Fast test lane (workflow upgrade #4, 6 Dec). Finds the test files a change can reach and runs only those: minutes
// instead of the 2-hour suite. It is a quick check while working; the full suite (npm test) still runs before every
// release merge and deploy.
//
//   node scripts/test-affected.mjs                 changes vs main (commits + working tree + new files), then run them
//   node scripts/test-affected.mjs --base <ref>    compare with another ref (also --base=<ref>)
//   node scripts/test-affected.mjs --list          only print the chosen test files
//
// A test is chosen when it reaches a changed file through any chain of:
//   1. relative imports (static, re-export, side-effect, dynamic, template or ?cache-busted dynamic import); a dynamic
//      import with a variable part (import(`./ui/${name}.js`), import('./ui/' + n + '.js')) reaches every file under
//      its literal prefix that ends the same way;
//   2. a file writing the file's name in a string: any string in a test file (path.join(..., 'runner.mjs'), a served
//      '/v2/app.js'); in app code any string for a non-code file (a font, .json, .py), but for a code file only on
//      lines that open, spawn or import it (workers);
//   3. a test file walking a folder the changed file sits in (it calls readdir/glob and names 'src', 'qc', 'css', ...).
// Root *.md, .github/ and graphify-out/ select nothing. test/env.mjs and anything outside src/, test/, scripts/,
// public/, docs/ (package files, configs) mean: run the full suite.
// Exit codes: the test run's own code; 2 = the change needs the full suite, or too many tests for one command line
// (nothing run; run npm test); 3 = no changed files at all (nothing was compared: check --base); 4 = a change no test
// reaches; 1 = could not decide or could not run (bad argument, git failed, the run did not start).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CODE = /\.(m|c)?js$/;
const CODE_DIRS = ['src', 'test', 'scripts', 'public'];
// Changes here go through the index too (tests and src read docs/*.md, docs/*.json); only these select nothing:
const GRAPH_DIRS = [...CODE_DIRS, 'docs'];
const SKIP = /^([^/]+\.md|\.github\/.*|graphify-out\/.*)$/;
const RUN_ALL = new Set(['test/env.mjs']);
const TEMPLATE_IMPORT_RE = /\bimport\(\s*`(\.{1,2}\/[^`]+)`/g;
const IMPORT_RES = [
  /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*[,)]/g,
  TEMPLATE_IMPORT_RE,
];
// import('./ui/' + name + '.js'): a literal start, then a concatenation (the rest of the call up to the first ')').
const CONCAT_IMPORT_RE = /\bimport\(\s*(['"])(\.{1,2}\/[^'"]*)\1\s*\+([^)]*)/g;
const STRING_RE = /(['"`])([^'"`\r\n]{1,300})\1/g;
const FILE_NAME = /^[A-Za-z0-9_.@-]+\.[A-Za-z0-9]+$/;
const FOLDER_NAME = /^[A-Za-z0-9_@-]+$/;
const SCANS = /\b(readdirSync|readdir|opendirSync|globSync|glob)\s*\(/;
// In app code a CODE file name counts only on a line that opens, runs or imports it (not in labels or messages).
const OPENS = /\b(path\.(join|resolve)|new URL|spawn|spawnSync|fork|execFile|execFileSync|Worker|readFileSync|readFile|import\()/;

const ENGINE_DIRS = ['src/reels/engine/', 'test/engine/']; // npm run test:engine covers these; the suite files do not
const MAX_COMMAND_CHARS = 24000; // Windows stops a command line at 32767 characters; leave room for node's own flags
const GIT_BUFFER = 256 * 1024 * 1024; // spawnSync's default 1 MB overflows on a big change list

const posix = (p) => p.split(path.sep).join('/');
const HOLE = '\0'; // stands where a ${...} interpolation was
/** './x.js?t=1' -> './x.js'; `${W}render/a.js` -> '<HOLE>render/a.js' (the interpolation is kept as a hole, not cut off). */
const cleanSpec = (s) => s.replace(/\$\{[^}]*\}/g, HOLE).replace(/[?#].*$/, '');

/** Absolute paths of the relative modules a file imports (static, re-export, side-effect, dynamic, cache-busted). */
export function importsOf(file, text) {
  const dir = path.dirname(path.resolve(file));
  const found = new Set();
  const addSpec = (raw) => {
    const spec = cleanSpec(raw);
    // A spec with a variable part is a prefix dependency (importPatternsOf), not one file.
    if (!spec.includes(HOLE) && (CODE.test(spec) || spec.endsWith('.json'))) found.add(path.resolve(dir, spec));
  };
  for (const re of IMPORT_RES) for (const m of text.matchAll(re)) addSpec(m[1]);
  // import('./x.js?t=' + Date.now()): a plain import with a cache-buster on the end
  for (const m of text.matchAll(CONCAT_IMPORT_RE)) if (/[?#]/.test(m[2])) addSpec(m[2]);
  return [...found];
}

/** The last string literal of a concatenation tail ("n + '.js'") when it is a file ending, else '' (anything goes). */
function literalEnding(tail) {
  const last = /(['"`])([^'"`]*)\1\s*$/.exec(tail)?.[2] ?? '';
  const ending = last.replace(/[?#].*$/, '');
  return /\.[A-Za-z0-9]+$/.test(ending) ? ending : '';
}

/**
 * Relative dynamic imports with a variable part: import(`../ui/${name}.js`), import('../ui/' + n + '.js').
 * Each gives { prefix, suffix } (absolute, forward slashes): any file starting with prefix and ending with suffix.
 */
export function importPatternsOf(file, text) {
  const dir = path.dirname(path.resolve(file));
  const found = new Map();
  const add = (literal, suffix) => {
    const cut = literal.lastIndexOf('/') + 1;
    const prefix = `${posix(path.resolve(dir, literal.slice(0, cut)))}/${literal.slice(cut)}`;
    found.set(`${prefix}\n${suffix}`, { prefix, suffix });
  };
  for (const m of text.matchAll(TEMPLATE_IMPORT_RE)) {
    const spec = cleanSpec(m[1]);
    if (spec.includes(HOLE)) add(spec.slice(0, spec.indexOf(HOLE)), spec.slice(spec.lastIndexOf(HOLE) + 1));
  }
  for (const m of text.matchAll(CONCAT_IMPORT_RE)) if (!/[?#]/.test(m[2])) add(m[2], literalEnding(m[3]));
  return [...found.values()];
}

/** File names (last path segment, with an extension) written in string literals of the text (or of some lines). */
function namesIn(text, lineFilter = null) {
  const names = new Set();
  const source = lineFilter ? text.split(/\r?\n/).filter((l) => lineFilter.test(l)).join('\n') : text;
  for (const m of source.matchAll(STRING_RE)) {
    const last = cleanSpec(m[2]).split(/[\\/]/).pop();
    if (FILE_NAME.test(last)) names.add(last);
  }
  return names;
}

/** Folders this file walks whole: it calls readdir/glob, and a string ends in the folder name ('src', '../public/css/'). */
function foldersScanned(text) {
  if (!SCANS.test(text)) return [];
  const ends = new Set();
  for (const m of text.matchAll(STRING_RE)) {
    const value = cleanSpec(m[2]).split('*')[0]; // 'public/css/*.css' -> 'public/css/'
    const parts = value.replace(/[\\/]+$/, '').split(/[\\/]/);
    if (parts.at(-1).includes(HOLE)) parts.pop(); // 'public/css/${file}': the folder is the one before the variable leaf
    const last = parts.at(-1) ?? '';
    if (FOLDER_NAME.test(last)) ends.add(last);
  }
  return [...ends];
}

function codeFiles(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (CODE.test(e.name)) out.push(full);
    }
  };
  for (const d of CODE_DIRS) walk(path.join(root, d));
  return out;
}

/** Who reaches whom: importers by imported path, mentioners by file name, scanners by folder, patterns by path prefix. */
function buildIndex(root) {
  const importers = new Map();
  const mentioners = new Map();
  const scanners = new Map();
  const patterns = [];
  const add = (map, key, file) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(file);
  };
  const testDir = path.join(root, 'test') + path.sep;
  for (const file of codeFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const dep of importsOf(file, text)) add(importers, dep, file);
    for (const p of importPatternsOf(file, text)) patterns.push({ ...p, file });
    const inTest = file.startsWith(testDir);
    // App code names a CODE file only where it opens/spawns/imports it (workers); any other file (a font, .json, .py,
    // a licence) counts on any mention, since its only reader is whoever writes its name. Folder walks count only in
    // test files: app modules that walk src/ (covers, the cloud bundle) would otherwise chain every change to everything.
    const opened = namesIn(text, inTest ? null : OPENS);
    for (const name of namesIn(text)) if (opened.has(name) || !CODE.test(name)) add(mentioners, name, file);
    if (inTest) for (const dir of foldersScanned(text)) add(scanners, dir, file);
  }
  return { importers, mentioners, scanners, patterns };
}

/** Why this changed path needs the whole suite, or null when the index covers it (or it selects nothing). */
function runAllReason(rel) {
  if (SKIP.test(rel)) return null;
  if (RUN_ALL.has(rel)) return `${rel} sets up every test`;
  if (!GRAPH_DIRS.includes(rel.split('/')[0])) return `${rel} is outside ${GRAPH_DIRS.join('/, ')}/`;
  return null;
}

const isSuiteTest = (rel) => /^test\/[^/]+\.test\.js$/.test(rel);

/**
 * { all: false, tests: [repo-relative test files, sorted] } or { all: true, reason, tests: [] }.
 * changed: repo-relative paths (either slash). Deleted files simply have nothing pointing at them any more.
 */
export function affectedTests({ root, changed }) {
  const rels = changed.map((c) => posix(c).replace(/^\.\//, ''));
  for (const rel of rels) {
    const reason = runAllReason(rel);
    if (reason) return { all: true, reason, tests: [] };
  }
  const start = rels.filter((r) => !SKIP.test(r)).map((r) => path.resolve(root, r));
  if (!start.length) return { all: false, tests: [] };
  const { importers, mentioners, scanners, patterns } = buildIndex(root);
  const reachers = (file) => {
    const slashed = posix(file);
    const byPattern = patterns.filter((p) => slashed.startsWith(p.prefix) && slashed.endsWith(p.suffix)).map((p) => p.file);
    return [...(importers.get(file) ?? []), ...(mentioners.get(path.basename(file)) ?? []), ...byPattern];
  };
  // A folder walk reads the changed file itself, so it counts from the changed files only, not along the chain;
  // any folder the file sits in counts (src/qc/x.js is walked by a test of 'qc' and by a test of 'src').
  const walkers = rels.filter((r) => !SKIP.test(r)).flatMap((rel) => rel.split('/').slice(0, -1).flatMap((d) => scanners.get(d) ?? []));
  const seen = new Set([...start, ...walkers]);
  const queue = [...start, ...walkers];
  while (queue.length) {
    for (const next of reachers(queue.shift())) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  const tests = [...seen]
    .filter((f) => fs.existsSync(f))
    .map((f) => posix(path.relative(root, f)))
    .filter(isSuiteTest)
    .sort();
  return { all: false, tests };
}

function git(root, args, spawn) {
  const r = spawn('git', args, { cwd: root, encoding: 'utf8', maxBuffer: GIT_BUFFER });
  if (r.status !== 0) {
    // No exit status means git never ran to the end (not found, output too big, killed): stderr is empty then.
    const why = r.status === null ? (r.error?.message ?? `stopped by ${r.signal}`) : (r.stderr || '').trim() || `exit code ${r.status}`;
    throw new Error(`git ${args.join(' ')} failed: ${why}`);
  }
  return r.stdout.split(/\r?\n/).filter(Boolean);
}

/** Changed paths vs base: committed on this branch, staged/unstaged, and new untracked files. */
export function changedSince(root, base, spawn = spawnSync) {
  const all = new Set([
    // --no-renames: a rename lists the old path too, so tests still importing the old name are found.
    ...git(root, ['diff', '--name-only', '--no-renames', `${base}...HEAD`], spawn),
    ...git(root, ['diff', '--name-only', '--no-renames', 'HEAD'], spawn),
    ...git(root, ['ls-files', '--others', '--exclude-standard'], spawn),
  ]);
  return [...all].sort();
}

/** { base, list } from the command line, or { error } for a missing/dash-led ref and any argument we do not know. */
export function parseArgs(argv) {
  let base = 'main';
  let list = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') list = true;
    else if (arg === '--base') base = argv[++i];
    else if (arg.startsWith('--base=')) base = arg.slice('--base='.length);
    else return { error: `Unknown argument: ${arg}. Use --base <ref> (or --base=<ref>) and --list.` };
  }
  if (!base || base.startsWith('-')) return { error: '--base needs a git ref, for example --base main' };
  return { base, list };
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const args = parseArgs(argv);
  if (args.error) {
    console.error(args.error);
    return 1;
  }
  const { base, list } = args;
  let changed;
  try {
    changed = changedSince(root, base);
  } catch (err) {
    console.error(`Could not list the changed files: ${err.message}`);
    return 1;
  }
  if (!changed.length) {
    console.error(`WARNING: 0 changed files vs ${base}: nothing was compared and no test was chosen. Check --base (are you on ${base} itself?).`);
    return 3;
  }
  const r = affectedTests({ root, changed });
  if (r.all) {
    console.log(`Full suite needed: ${r.reason}. Run: npm test`);
    return 2;
  }
  console.log(`${changed.length} changed file(s) vs ${base} -> ${r.tests.length} test file(s)`);
  for (const t of r.tests) console.log(`  ${t}`);
  if (changed.some((c) => ENGINE_DIRS.some((d) => c.startsWith(d)))) console.log('Engine files changed: also run npm run test:engine');
  const untested = changed.filter((c) => !SKIP.test(c));
  if (!r.tests.length && untested.length) {
    console.log(`No test reaches: ${untested.join(', ')}. Add a test, or run npm test.`);
    return 4;
  }
  if (list || !r.tests.length) return 0;
  const lineLength = r.tests.join(' ').length;
  if (lineLength > MAX_COMMAND_CHARS) {
    console.log(`${r.tests.length} test files make a ${lineLength}-character command line, too long for Windows. Run: npm test`);
    return 2;
  }
  // Same flags as the npm test script; TEMP under node_modules so test imports still resolve packages.
  const tmp = path.join(root, 'node_modules', '.suite-tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const run = spawnSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', '--import', './test/env.mjs', '--test', '--test-concurrency=1', ...r.tests,
  ], { cwd: root, stdio: 'inherit', env: { ...process.env, TEMP: tmp, TMP: tmp } });
  if (run.error || run.status === null) {
    console.error(`The test run did not start or was stopped: ${run.error?.message ?? run.signal}`);
    return 1;
  }
  return run.status;
}

// realpath both sides: Node resolves the main module through junctions/symlinks, argv[1] keeps the link path.
const realOrSelf = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
if (process.argv[1] && realOrSelf(process.argv[1]) === realOrSelf(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
