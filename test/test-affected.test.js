// Fast test lane (workflow upgrade #4, 6 Dec): run only the test files a change can reach through imports, minutes
// instead of the 2-hour full suite. The full suite still runs before every deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importsOf, affectedTests, changedSince, parseArgs } from '../scripts/test-affected.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/test-affected.mjs', import.meta.url));

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'affected-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test('importsOf finds static, re-export and literal dynamic imports, relative only', () => {
  const text = [
    "import fs from 'node:fs';",
    "import { a } from './a.js';",
    "import b from \"../lib/b.js\";",
    "export { c } from './c.js';",
    "const d = await import('./d.js');",
    "import './side-effect.js';",
    "import zod from 'zod';",
  ].join('\n');
  assert.deepEqual(importsOf('/r/src/x.js', text).map((p) => p.replace(/\\/g, '/')).sort(), ['/r/lib/b.js', '/r/src/a.js', '/r/src/c.js', '/r/src/d.js', '/r/src/side-effect.js'].map((p) => path.resolve(p).replace(/\\/g, '/')).sort());
});

test('a changed src file selects only the tests that reach it, also through other modules', () => {
  const root = tree({
    'src/core/util.js': 'export const u = 1;',
    'src/media/cover.js': "import { u } from '../core/util.js'; export const c = u;",
    'src/web/api.js': "export const api = 1;",
    'test/cover.test.js': "import { c } from '../src/media/cover.js';",
    'test/api.test.js': "import { api } from '../src/web/api.js';",
  });
  try {
    const r = affectedTests({ root, changed: ['src/core/util.js'] });
    assert.deepEqual(r, { all: false, tests: ['test/cover.test.js'] });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a changed test file runs itself; a shared test helper selects every test that imports it', () => {
  const root = tree({
    'test/helpers.js': 'export const h = 1;',
    'test/a.test.js': "import { h } from './helpers.js';",
    'test/b.test.js': "import { h } from './helpers.js';",
    'test/c.test.js': 'const x = 1;',
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['test/c.test.js'] }).tests, ['test/c.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['test/helpers.js'] }).tests, ['test/a.test.js', 'test/b.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a file named in a string (path.join, a spawned runner, a served URL) selects that test too', () => {
  const root = tree({
    'src/cloud/runner.mjs': 'export {};',
    'src/web/api-content.js': 'export {};',
    'public/v2/app.js': 'export {};',
    'test/spawn.test.js': "spawnSync(process.execPath, [path.join(dir, 'src', 'cloud', 'runner.mjs')]);",
    'test/source.test.js': "fs.readFileSync(path.join(root, 'src', 'web', 'api-content.js'), 'utf8');",
    'test/served.test.js': "await fetch(base + '/v2/app.js');",
    'test/other.test.js': "const x = 'nothing.js';",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/cloud/runner.mjs'] }).tests, ['test/spawn.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['src/web/api-content.js'] }).tests, ['test/source.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/app.js'] }).tests, ['test/served.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a test that walks a whole folder runs for any change in that folder, code or not', () => {
  const root = tree({
    'public/css/app.css': 'a{}',
    'public/js/x.js': '',
    'src/y.js': '',
    'test/csp.test.js': "for (const f of fs.readdirSync(path.resolve('public'), { recursive: true })) {}",
    'test/sites.test.js': "const SRC = path.resolve(import.meta.dirname, '..', 'src'); walk(fs.readdirSync(SRC));",
    'test/plain.test.js': "import '../src/y.js';",
    'src/walker.js': "fs.readdirSync(path.join(root, 'src'));",
    'test/walker.test.js': "import '../src/walker.js';",
    'test/tmpdirs.test.js': "fs.readdirSync(dir); const p = '/tmp/test/out'; import '../src/y.js';",
    'test/helper-walks.js': "export const all = fs.readdirSync(path.join(root, 'test'));",
    'test/uses-helper.test.js': "import './helper-walks.js';",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['public/css/app.css'] }).tests, ['test/csp.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/js/x.js'] }).tests, ['test/csp.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['src/y.js'] }).tests, ['test/plain.test.js', 'test/sites.test.js', 'test/tmpdirs.test.js']);
    // reaching plain.test.js along the chain must not wake the helper that walks test/ (and everything importing it)
    assert.ok(!affectedTests({ root, changed: ['src/y.js'] }).tests.includes('test/uses-helper.test.js'));
    assert.ok(affectedTests({ root, changed: ['test/new.test.js'] }).tests.includes('test/uses-helper.test.js'), 'a change in test/ itself does wake it');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a change the graph cannot see (package files, test/env.mjs, outside the code folders) means: run everything', () => {
  const root = tree({ 'test/a.test.js': '', 'src/x.js': '' });
  try {
    for (const changed of [['package.json'], ['test/env.mjs'], ['package-lock.json'], ['src/x.js', 'bin/start.cmd']]) {
      assert.equal(affectedTests({ root, changed }).all, true, changed.join(','));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('docs and deleted files select nothing; an import cycle does not loop', () => {
  const root = tree({
    'src/a.js': "import './b.js';",
    'src/b.js': "import './a.js';",
    'test/a.test.js': "import '../src/a.js';",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['docs/notes.md', 'src/gone.js'] }), { all: false, tests: [] });
    assert.deepEqual(affectedTests({ root, changed: ['src/b.js'] }).tests, ['test/a.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- review fixes (6 Dec): each case below selected 0 tests before ---

test('template-literal and cache-busted dynamic imports are followed (facebook.test.js pattern)', () => {
  const root = tree({
    'src/publishing/facebook.js': 'export {};',
    'test/fb.test.js': 'const fb = await import(`../src/publishing/facebook.js?t=${Date.now()}`);',
    'test/q.test.js': "const m = await import('../src/publishing/facebook.js?v=2');",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/publishing/facebook.js'] }).tests, ['test/fb.test.js', 'test/q.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('.md/.txt/.json data files under code folders and docs/ are followed, not skipped', () => {
  const root = tree({
    'src/voice/vocab.txt': 'a b',
    'src/voice/vocab-check.js': "const words = fs.readFileSync(path.join(here, 'vocab.txt'), 'utf8');",
    'test/vocab.test.js': "import '../src/voice/vocab-check.js';",
    'docs/RULES.json': '{}',
    'src/content/rules.js': "const rules = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'RULES.json'), 'utf8'));",
    'test/rules.test.js': "import '../src/content/rules.js';",
    'test/fixtures/plan/script.md': '# x',
    'test/plan.test.js': "const md = fs.readFileSync(path.join(here, 'fixtures', 'plan', 'script.md'), 'utf8');",
    'src/content/labels.js': "export const label = 'see RULES.json for details';",
    'test/labels.test.js': "import '../src/content/labels.js';",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/voice/vocab.txt'] }).tests, ['test/vocab.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['docs/RULES.json'] }).tests, ['test/rules.test.js'], 'a name in app code counts only where the file is opened');
    assert.deepEqual(affectedTests({ root, changed: ['test/fixtures/plan/script.md'] }).tests, ['test/plan.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['README.md', 'CHANGELOG.md'] }), { all: false, tests: [] }, 'root notes select nothing');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a test walking a nested folder (src/qc, public/css) runs for a change inside it', () => {
  const root = tree({
    'src/qc/new-check.js': '',
    'public/css/new.css': '',
    'test/qc-classes.test.js': "for (const f of fs.readdirSync(path.join(SRC, 'qc'))) {}",
    'test/theme.test.js': "const files = globSync('public/css/*.css');",
    'test/other.test.js': "fs.readdirSync(path.join(SRC, 'media'));",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/qc/new-check.js'] }).tests, ['test/qc-classes.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/css/new.css'] }).tests, ['test/theme.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('changedSince lists both sides of a rename and new untracked files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'affected-git-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'export const a = 1;\n'.repeat(5));
    git('add', '.');
    git('commit', '-q', '-m', 'one');
    git('checkout', '-q', '-b', 'work');
    git('mv', 'src/a.js', 'src/b.js');
    git('commit', '-q', '-m', 'rename');
    fs.writeFileSync(path.join(root, 'src', 'new.js'), '');
    assert.deepEqual(changedSince(root, 'main'), ['src/a.js', 'src/b.js', 'src/new.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- second review (7 Dec): each case below failed on e1298ff ---

const gitIn = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
/** A temp git repo on 'main' holding `files` plus a copy of the script (its root is the folder above scripts/). */
function repo(files) {
  const root = tree(files);
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'test-affected.mjs'));
  gitIn(root, 'init', '-q', '-b', 'main');
  gitIn(root, 'config', 'user.email', 'test@example.invalid');
  gitIn(root, 'config', 'user.name', 'test');
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-q', '-m', 'base');
  return root;
}
const runScript = (root, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts', 'test-affected.mjs'), ...args], { cwd: root, encoding: 'utf8' });

test('a template string that starts with an interpolation keeps its file name (riso-render, fetch(`${base}/v2/app.js`))', () => {
  const root = tree({
    'src/riso/render/progress-parse.js': 'export {};',
    'public/v2/app.js': 'export {};',
    'test/riso.test.js': 'const W = new URL("../src/riso/", import.meta.url).pathname;\nconst { p } = await import(`file://${W}render/progress-parse.js`);',
    'test/served.test.js': 'await fetch(`${base}/v2/app.js`);',
    'test/plain.test.js': 'const label = `${W}render/other-thing.js`;',
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/riso/render/progress-parse.js'] }).tests, ['test/riso.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/app.js'] }).tests, ['test/served.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a folder walk named through an interpolation still counts (`${ROOT}/src/qc`, `public/css/${f}`)', () => {
  const root = tree({
    'src/qc/check.js': '',
    'public/css/theme.css': '',
    'test/lead.test.js': 'for (const f of fs.readdirSync(`${ROOT}/src/qc`)) {}',
    'test/trail.test.js': 'for (const f of fs.readdirSync(`public/css/${sub}`)) {}',
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['src/qc/check.js'] }).tests, ['test/lead.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/css/theme.css'] }).tests, ['test/trail.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a relative dynamic import with a variable part depends on every file under its literal prefix', () => {
  const root = tree({
    'public/v2/ui/button.js': '',
    'public/v2/ui/deep/inner.js': '',
    'public/v2/ui/style.css': '',
    'public/v2/other.js': '',
    'public/v2/features/voice.view.js': '',
    'public/v2/features/voice.js': '',
    'src/publishing/x.js': '',
    'test/ui.test.js': 'const UI = (name) => import(`../public/v2/ui/${name}.js`);',
    'test/concat.test.js': "const load = (n) => import('../public/v2/ui/' + n + '.js');",
    'test/views.test.js': 'for (const name of names) await import(`../public/v2/features/${name}.view.js`);',
    'test/bust.test.js': "const m = await import('../src/publishing/x.js?t=' + Date.now());",
  });
  try {
    assert.deepEqual(importsOf(path.join(root, 'test', 'ui.test.js'), 'import(`../public/v2/ui/${name}.js`)'), [], 'no made-up file path');
    const both = ['test/concat.test.js', 'test/ui.test.js'];
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/ui/button.js'] }).tests, both);
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/ui/deep/inner.js'] }).tests, both, 'nested under the prefix');
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/ui/style.css'] }).tests, [], 'the literal .js ending is kept');
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/other.js'] }).tests, [], 'outside the prefix');
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/features/voice.view.js'] }).tests, ['test/views.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/v2/features/voice.js'] }).tests, [], 'ending .view.js is kept');
    assert.deepEqual(affectedTests({ root, changed: ['src/publishing/x.js'] }).tests, ['test/bust.test.js'], 'a + cache-buster is a plain import');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a non-code file named in any string of app code selects its importers; code files still need an opening line', () => {
  const root = tree({
    'public/fonts/Inter_700Bold.ttf': '',
    'public/fonts/OFL-Inter.txt': '',
    'public/assets/muse/muse-rig.json': '{}',
    'src/voice/voice.py': '',
    'src/media/fonts.js': "export const FILES = { 'latin-700': 'Inter_700Bold.ttf' };\nexport const LICENSES = ['OFL-Inter.txt'];",
    'test/fonts.test.js': "import '../src/media/fonts.js';",
    'src/reels/engine/page/presenter.js': "const rig = await (await fetch('/assets/muse/muse-rig.json')).json();",
    'test/presenter.test.js': "import '../src/reels/engine/page/presenter.js';",
    'scripts/twin/runner-lib.mjs': "export const CODE_FILES = ['voice.py', 'voice_rules.py'];",
    'test/runner.test.js': "import '../scripts/twin/runner-lib.mjs';",
    'src/worker/job.js': 'export {};',
    'src/worker/label.js': "export const NAME = 'job.js';",
    'test/label.test.js': "import '../src/worker/label.js';",
    'src/worker/run.js': "new Worker(path.join(dir, 'job.js'));",
    'test/run.test.js': "import '../src/worker/run.js';",
  });
  try {
    assert.deepEqual(affectedTests({ root, changed: ['public/fonts/Inter_700Bold.ttf'] }).tests, ['test/fonts.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/fonts/OFL-Inter.txt'] }).tests, ['test/fonts.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['public/assets/muse/muse-rig.json'] }).tests, ['test/presenter.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['src/voice/voice.py'] }).tests, ['test/runner.test.js']);
    assert.deepEqual(affectedTests({ root, changed: ['src/worker/job.js'] }).tests, ['test/run.test.js'], 'a bare code name in a label selects nothing');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseArgs accepts --base <ref>, --base=<ref> and --list, and rejects anything else', () => {
  assert.deepEqual(parseArgs([]), { base: 'main', list: false });
  assert.deepEqual(parseArgs(['--list']), { base: 'main', list: true });
  assert.deepEqual(parseArgs(['--base', 'feat/x']), { base: 'feat/x', list: false });
  assert.deepEqual(parseArgs(['--base=release', '--list']), { base: 'release', list: true });
  assert.deepEqual(parseArgs(['--list', '--base', 'v1']), { base: 'v1', list: true });
  for (const bad of [['--base'], ['--base='], ['--base', '--list'], ['--base=-x'], ['--bogus'], ['--lst'], ['main'], ['--list', '-h']]) {
    const r = parseArgs(bad);
    assert.ok(r.error, `${bad.join(' ')} should be rejected`);
    assert.equal(r.base, undefined);
  }
  assert.match(parseArgs(['--bogus']).error, /--bogus/, 'the message names the bad argument');
  assert.match(parseArgs(['--base']).error, /needs a git ref/);
});

test('the script takes --base=<ref> as well as --base <ref>, and exits 1 on an unknown argument', () => {
  const root = repo({ 'src/a.js': 'export const a = 1;', 'test/a.test.js': "import '../src/a.js';" });
  try {
    gitIn(root, 'checkout', '-q', '-b', 'topic');
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'export const a = 2;');
    gitIn(root, 'commit', '-q', '-am', 'edit');
    const main = runScript(root, '--base=main', '--list');
    assert.equal(main.status, 0, main.stderr);
    assert.match(main.stdout, /1 changed file\(s\) vs main -> 1 test file\(s\)/);
    const spaced = runScript(root, '--base', 'main', '--list');
    assert.equal(spaced.stdout, main.stdout);
    const topic = runScript(root, '--base=topic', '--list'); // nothing differs from topic itself: exit 3, named in the warning
    assert.equal(topic.status, 3, '--base=topic is used, not ignored (vs main there is 1 change)');
    assert.match(topic.stderr, /vs topic/);
    const bogus = runScript(root, '--frobnicate');
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /--frobnicate/);
    assert.equal(runScript(root, '--base=-x').status, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('zero changed files is a loud exit 3, not a quiet pass', () => {
  const root = repo({ 'src/a.js': 'export const a = 1;', 'test/a.test.js': "import '../src/a.js';" });
  try {
    const r = runScript(root, '--list');
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /WARNING.*0 changed file.*vs main.*nothing was compared/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a git failure keeps its cause (a spawn error has no stderr) and asks for a big output buffer', () => {
  const calls = [];
  const noGit = (cmd, args, opts) => {
    calls.push(opts);
    return { status: null, signal: null, error: new Error('spawnSync git ENOBUFS'), stdout: '', stderr: '' };
  };
  assert.throws(() => changedSince('/nowhere', 'main', noGit), /ENOBUFS/);
  assert.ok(calls[0].maxBuffer >= 64 * 1024 * 1024, 'default 1 MB overflows on a big change list');
  const killed = () => ({ status: null, signal: 'SIGTERM', error: undefined, stdout: '', stderr: '' });
  assert.throws(() => changedSince('/nowhere', 'main', killed), /SIGTERM/);
  const root = repo({ 'src/a.js': '' });
  try {
    const r = runScript(root, '--base', 'no-such-ref', '--list');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Could not list the changed files: git diff .*no-such-ref/);
    assert.match(r.stderr, /unknown revision|bad revision|ambiguous/i, 'git\'s own reason is kept');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('too many test files for one Windows command line fall back to "Run: npm test" (exit 2); --list still lists them', () => {
  const root = repo({ 'src/a.js': '' });
  try {
    const names = Array.from({ length: 600 }, (_, i) => `test/some-long-feature-name-for-the-line-length-${String(i).padStart(3, '0')}.test.js`);
    fs.mkdirSync(path.join(root, 'test'), { recursive: true });
    for (const n of names) fs.writeFileSync(path.join(root, n), '');
    const run = runScript(root);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stdout, /Run: npm test/);
    assert.match(run.stdout, /600 test files/);
    const list = runScript(root, '--list');
    assert.equal(list.status, 0, list.stderr);
    assert.equal(list.stdout.split(/\r?\n/).filter((l) => l.startsWith('  test/')).length, 600);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the test:engine reminder fires for src/reels/engine/ and for test/engine/, and only for those', () => {
  const root = repo({ 'src/a.js': '' });
  try {
    for (const [file, reminder] of [['test/engine/case.mjs', true], ['src/reels/engine/x.js', true], ['src/other.js', false]]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), '');
      const r = runScript(root, '--list');
      assert.equal(/npm run test:engine/.test(r.stdout), reminder, `${file}: ${r.stdout}`);
      fs.rmSync(path.join(root, file));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
