// sync-from-upstream.mjs - re-copy the reel engine from the outside runner into the app (R3-PORT-1).
//   node test/engine/sync-from-upstream.mjs [<runner folder>]      (default: the REEL_UPSTREAM env, else the path below)
// Writes: src/reels/engine/** (byte-exact copy), src/reels/engine/vendor/three-r186/** (byte-exact copy of the
// sibling vendor-r186 folder), test/engine/** (the runner tests, with only the path rules below applied) and
// src/reels/engine/VENDOR.md (the sha256 manifest that test/engine-vendor-drift.test.js checks).
// The rule: never edit the copy. Fix upstream in AI-PopUp-work\reels\_kit3d\runner, then run this again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// the work folder sits in the user's Documents; no user name is written in this public repo (VENDOR.md says "~/..." and the drift test expands it)
const DEFAULT_UPSTREAM = path.join(os.homedir(), 'Documents', 'AI-PopUp-work', 'reels', '_kit3d', 'runner');
const portable = (p) => {
  const home = os.homedir().replace(/\\/g, '/'), full = p.replace(/\\/g, '/');
  return full.toLowerCase().startsWith(`${home.toLowerCase()}/`) ? `~${full.slice(home.length)}` : full;
};
const VERSION = 'v1.3b';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENGINE = path.join(ROOT, 'src', 'reels', 'engine');
const THREE = path.join(ENGINE, 'vendor', 'three-r186');
const TESTS = path.join(ROOT, 'test', 'engine');
const KEEP_OURS = new Set(['run.mjs', 'preload.mjs', 'sync-from-upstream.mjs', '.gitattributes']);

// not copied: machine state, the runner's own test folder (handled separately), the authoring runbook, the
// runner's own test launcher (the app has test/engine/run.mjs), and review tools nothing in the app or its tests uses
const SKIP_TOP = new Set(['out', 'test', 'node_modules', 'RUNBOOK-4h.md', 'run-tests.mjs', 'sheet.mjs', 'regress.mjs', 'parity.mjs', 'still.mjs']);
const SKIP_TESTS = new Set(['words.test.mjs', 'models-cc0.test.mjs']);   // rules for the upstream folder only: "no project words in the runner", and the licence list of the CC0 models (the app does not carry them)

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).replace(/\\/g, '/')]))
  .sort();

/** the path rules applied to a runner test: only how a file finds the engine folder changes, nothing else */
export function adaptTest(rel, text) {
  const depth = rel.split('/').length - 1;                       // 0 = test/x, 1 = test/fixtures/x ...
  const toEngine = (ups) => `${'../'.repeat(ups + 1)}src/reels/engine/`;
  return text
    // R1: an import/string that reaches the runner root through lib/, page/ or a tool: one level more, then into the engine folder
    .replace(/(['"`])((?:\.\.\/)+)((?:lib|page|vendor-stage)\/|[a-z][a-z0-9-]*\.mjs\b)/g, (all, q, ups, rest) => (ups.length / 3 === depth + 1 ? `${q}${toEngine(depth + 1)}${rest}` : all))
    // R2: the runner folder derived from the test folder. HERE is always the test folder; the file's own folder is the test
    // folder only for a test directly in test/ (in test/helpers, one '..' from its own folder IS the test folder: unchanged)
    .replace(/(HERE|path\.dirname\(fileURLToPath\(import\.meta\.url\)\)), '\.\.'(?!, '\.\.', '\.\.', tool)/g,
      (all, base) => (base !== 'HERE' && depth > 0 ? all : `${base}, '..', '..', 'src', 'reels', 'engine'`))
    // R3: queue.test finds lock-status.mjs from its child fixture
    .replace(/path\.dirname\(CHILD\), '\.\.', '\.\.', /g, "path.dirname(CHILD), '..', '..', '..', 'src', 'reels', 'engine', ")
    // R4: lowdisk-tool.mjs finds a tool three folders up
    .replace(/'\.\.', '\.\.', '\.\.', tool/g, "'..', '..', '..', '..', 'src', 'reels', 'engine', tool");
}

const isCode = (rel) => /\.(mjs|js)$/.test(rel);
const copyBytes = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

function checkAgainstSwapList(upstream, files) {                   // .v13-swap.txt = the sha list written when v1.3b was swapped in (v1.2-p0 had .p0-swap.txt)
  const list = path.join(upstream, '.v13-swap.txt');
  if (!fs.existsSync(list)) return [];
  const want = new Map(fs.readFileSync(list, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(l); return [m[2], m[1]]; }));
  const have = new Set(files);
  return [
    ...files.filter((rel) => !want.has(rel)).map((rel) => `${rel} is not in .v13-swap.txt`),
    ...[...want.keys()].filter((rel) => !have.has(rel)).map((rel) => `${rel} is in .v13-swap.txt but not upstream`),
    ...files.filter((rel) => want.has(rel) && want.get(rel) !== sha256(fs.readFileSync(path.join(upstream, rel)))).map((rel) => `${rel} differs from .v13-swap.txt`),
  ];
}

function manifestBlock(name, lines) { return `<!-- manifest:${name} -->\n${lines.join('\n')}\n<!-- /manifest:${name} -->`; }

export function sync(upstream) {
  if (!fs.existsSync(path.join(upstream, 'render.mjs'))) throw new Error(`not a runner folder: ${upstream}`);
  const vendorSrc = path.resolve(upstream, '..', 'vendor-r186');
  const engineFiles = fs.readdirSync(upstream).filter((n) => !n.startsWith('.') && !SKIP_TOP.has(n)).flatMap((n) => {
    const full = path.join(upstream, n);
    return fs.statSync(full).isDirectory() ? walk(full, upstream) : [n];
  }).sort();
  const drift = checkAgainstSwapList(upstream, engineFiles);
  if (drift.length) throw new Error(`upstream does not match its own swap list: ${drift.join('; ')}`);
  const testFiles = walk(path.join(upstream, 'test')).filter((f) => !SKIP_TESTS.has(f));

  fs.rmSync(ENGINE, { recursive: true, force: true });
  for (const f of fs.existsSync(TESTS) ? walk(TESTS) : []) if (!KEEP_OURS.has(f)) fs.rmSync(path.join(TESTS, f), { force: true });
  for (const rel of engineFiles) copyBytes(path.join(upstream, rel), path.join(ENGINE, rel));
  const threeFiles = walk(vendorSrc);
  for (const rel of threeFiles) copyBytes(path.join(vendorSrc, rel), path.join(THREE, rel));
  const tests = testFiles.map((rel) => {
    const from = path.join(upstream, 'test', rel), original = fs.readFileSync(from), to = path.join(TESTS, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const out = isCode(rel) ? Buffer.from(adaptTest(rel, original.toString('utf8')), 'utf8') : original;
    fs.writeFileSync(to, out);
    return { rel, adapted: sha256(out), upstream: sha256(original) };
  });

  // the upstream files have CRLF (some mixed): the repo's root rule (text=auto eol=lf) would change their bytes and so their hashes
  for (const dir of [ENGINE, TESTS]) fs.writeFileSync(path.join(dir, '.gitattributes'), '# keep the copied bytes exactly (see VENDOR.md): no line-ending conversion\n* -text\n');
  const engineLines =engineFiles.map((rel) => `${sha256(fs.readFileSync(path.join(ENGINE, rel)))}  ${rel}`);
  const threeLines = threeFiles.map((rel) => `${sha256(fs.readFileSync(path.join(THREE, rel)))}  ${rel}`);
  const testLines = tests.map((t) => `${t.adapted}  ${t.upstream}  ${t.rel}`);
  const bytesOf = (dir, rels) => rels.reduce((n, rel) => n + fs.statSync(path.join(dir, rel)).size, 0);
  const sizes = { three: bytesOf(THREE, threeFiles), engine: bytesOf(ENGINE, engineFiles), tests: bytesOf(TESTS, tests.map((t) => t.rel)) };
  const md = vendorMd({ upstream, engineFiles, threeFiles, tests, engineLines, threeLines, testLines, sizes });
  fs.writeFileSync(path.join(ENGINE, 'VENDOR.md'), md);
  return { engine: engineFiles.length, three: threeFiles.length, tests: tests.length };
}

const megabytes = (n) => `${(n / 1e6).toFixed(1)} MB (${n.toLocaleString('en-US')} bytes)`;

function vendorMd(v) {
  const changed = v.tests.filter((t) => t.adapted !== t.upstream).length;
  return `# Vendored reel engine (${VERSION})

Source: ${portable(v.upstream)}
Version: ${VERSION}
Copied: ${new Date().toISOString().slice(0, 10)}

This folder is a byte-exact copy of the outside reel engine runner. **Never edit a file here.** The rule: fix upstream in AI-PopUp-work\\reels\\_kit3d\\runner, then re-copy
with \`node test/engine/sync-from-upstream.mjs\`. \`test/engine-vendor-drift.test.js\` hashes every file against the manifest below, and against the outside folder when it exists.

## What is here
- Size added to the repository by this copy (measured when it was made): \`vendor/three-r186/\` ${megabytes(v.sizes.three)}, the engine code ${megabytes(v.sizes.engine)}, \`test/engine/\` ${megabytes(v.sizes.tests)}.
- ${v.engineFiles.length} engine files (\`lib/\`, \`page/\`, the tools, \`templates/\`, \`tools/\`, README, CHANGELOG-v1.2-p0, CHANGELOG-v1.3b, AUTHORING, BAR). Their sha256 list is the \`engine\` block.
- \`vendor/three-r186/\` (${v.threeFiles.length} files): three.js r186 (MIT, \`three/LICENSE\`), two Poly Haven HDRIs (CC0, see \`SOURCE.txt\`) and the helvetiker font (\`fonts/LICENSE\`). Copied from the sibling folder \`_kit3d/vendor-r186\`. The \`three\` block lists it.
  The engine finds it through the setting \`vendor\` / env \`REEL_VENDOR\` (the default in \`lib/paths.mjs\` points at the outside folder), so the app sets it to this folder.
- \`test/engine/\` (${v.tests.length} files): the runner's own tests. ${changed} of them have path rules applied (below); the \`tests\` block gives the sha256 after the rules and the upstream sha256.

## Not copied
- \`out/\` (machine state: GPU verdict, mouth schedule), the runner's \`test/\` folder (it goes to \`test/engine/\`), \`RUNBOOK-4h.md\`, \`run-tests.mjs\` (the app has \`test/engine/run.mjs\`), and the review tools \`sheet.mjs\`, \`regress.mjs\`, \`parity.mjs\`, \`still.mjs\`.
- \`test/words.test.mjs\`: its "no project words in the runner" rule applies to the outside folder only.
- The CC0 models of the model3d shot (\`_kit3d/assets/models-cc0\`, 32 MB) and \`test/models-cc0.test.mjs\`: the app makes no model3d shot; \`REEL_MODELS\` names the folder for whoever does.
- Not part of the runner at all: chrome-headless-shell, puppeteer-core, the Muse rig, Rhubarb, Python, fonts. The app names them per PC (R3-PORT plan section 1).
- \`new-reel.mjs\`, \`merge.mjs\`, \`review.mjs\` and \`lib/scaffold.mjs\` ARE copied (the runner tests that cover the spec and the beat ids import them). The app does not call them; authoring stays outside in v1.

## Path rules applied to the copied tests (nothing else changes)
Upstream the tests sit in \`runner/test/\` and find the runner at \`..\`. Here they sit in \`test/engine/\` and the engine is in \`src/reels/engine/\`.
- R1: a string or import that reaches the runner root through \`lib/\`, \`page/\`, \`vendor-stage/\` or a \`*.mjs\` tool (letters, digits, "-") gets one more \`../\` and the prefix \`src/reels/engine/\`.
- R2: \`<test folder>, '..'\` (the runner folder) becomes \`<test folder>, '..', '..', 'src', 'reels', 'engine'\`. \`HERE\` is the test folder at every depth; the file's own folder is the test folder only for a file directly in \`test/\` (in \`test/helpers/\` its own folder + \`'..'\` IS the test folder, left unchanged).
- R3 and R4: the same for \`queue.test.mjs\` (lock-status) and \`fixtures/result/lowdisk-tool.mjs\`.
- Facts that follow from the layout: \`mouth.test.mjs\` skips its "schedule on disk" test (there is no \`out/\` here), and the default font folder is derived from the app folder.

## Running the tests
- \`npm run test:engine\` runs every \`test/engine/*.test.mjs\` that needs no browser, one file at a time. \`browser.*\` files run only with \`ASM_HEAVY_TESTS=1\` (they open Chrome and take the render lock).

## Manifest (sha256, then path)
\`engine\`: paths are relative to \`src/reels/engine/\`.

${manifestBlock('engine', v.engineLines)}

\`three\`: paths are relative to \`src/reels/engine/vendor/three-r186/\`.

${manifestBlock('three', v.threeLines)}

\`tests\`: sha256 of the file here, sha256 of the upstream file, path relative to \`test/engine/\` (upstream: \`runner/test/\`).

${manifestBlock('tests', v.testLines)}
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const upstream = path.resolve(process.argv[2] || process.env.REEL_UPSTREAM || DEFAULT_UPSTREAM);
  const r = sync(upstream);
  process.stdout.write(`synced ${r.engine} engine files, ${r.three} three files, ${r.tests} test files from ${upstream}\n`);
}
