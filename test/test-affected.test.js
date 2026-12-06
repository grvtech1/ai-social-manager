// Fast test lane (workflow upgrade #4, 6 Dec): run only the test files a change can reach through imports, minutes
// instead of the 2-hour full suite. The full suite still runs before every deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { importsOf, affectedTests, changedSince } from '../scripts/test-affected.mjs';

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
