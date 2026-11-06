// R4-V2 F2: the route budget. A static import-closure walker per route: how many modules and how many raw bytes the browser
// loads for the v2 shell and for each route. REPORT-ONLY now (it prints the baseline table and passes); the budgets below switch
// on in P3 by setting GATING to true. Dependency-free (reads source as text, imports no DOM and no packages).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ui-budget.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveHash } from '../public/v2/core/routes.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');

// ── budgets: one block (plan 6.4), switched on in P3 ──────────────────────────
const BUDGET = Object.freeze({
  shellKB: 60, // the v2 boot closure
  routeKB: 120, // each route closure
  routeModules: 25,
  editorKB: 160, // the editor route is the largest
});
const GATING = false; // P3: true

// ── the walker ────────────────────────────────────────────────────────────────
const KB = 1024;
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** Local module specifiers of a source text: static imports/re-exports, and (separately) import('literal') calls. */
function specifiers(src) {
  const clean = stripComments(src);
  const statics = [...clean.matchAll(/\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const lazy = [...clean.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  return { statics, lazy };
}

function resolveLocal(spec, fromFile) {
  if (spec.startsWith('.')) return path.resolve(path.dirname(fromFile), spec);
  if (spec.startsWith('/')) return path.join(PUBLIC, spec);
  return null; // a bare package or a URL: not part of the app's own bytes
}

/** The files the browser loads for `entry`: static imports followed all the way; literal dynamic imports counted separately as "lazy". */
function closure(entry) {
  const loaded = new Map();
  const lazy = new Map();
  const lazyEntries = new Set();
  const missing = []; // a static import that is not there: a real error
  const lazyMissing = []; // a dynamic import that is not there: optional on purpose (public/js/moves/preview.js tries /js/moves/layout.js)
  const visit = (file, target) => {
    const stack = [file];
    while (stack.length) {
      const f = stack.pop();
      if (loaded.has(f) || target.has(f)) continue;
      if (!fs.existsSync(f)) { (target === loaded ? missing : lazyMissing).push(f); continue; }
      const src = fs.readFileSync(f, 'utf8');
      target.set(f, Buffer.byteLength(src));
      const { statics, lazy: dyn } = specifiers(src);
      for (const s of statics) { const r = resolveLocal(s, f); if (r) stack.push(r); }
      for (const s of dyn) { const r = resolveLocal(s, f); if (r) lazyEntries.add(r); }
    }
  };
  visit(entry, loaded);
  for (const f of lazyEntries) if (!loaded.has(f)) visit(f, lazy);
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  return { files: [...loaded.keys()], modules: loaded.size, bytes: sum(loaded), lazyModules: lazy.size, lazyBytes: sum(lazy), missing, lazyMissing };
}

const rel = (f) => path.relative(PUBLIC, f).replace(/\\/g, '/');
const kb = (n) => (n / KB).toFixed(1);

// ── the walker itself ─────────────────────────────────────────────────────────
test('specifiers: static, re-export, side-effect and literal dynamic imports; comments and non-literal imports are ignored', () => {
  const src = [
    "import a from './a.js';",
    "import { b,",
    "  c } from '../b.js';",
    "import './side.js';",
    "export * from './re.js';",
    "export { d } from './d.js';",
    "export const e = './not-an-import.js';",
    "// import x from './comment.js';",
    "/* import y from './block.js'; */",
    "const m = await import('./lazy.js');",
    'const n = await import(`./views/${name}.js`);',
  ].join('\n');
  const { statics, lazy } = specifiers(src);
  assert.deepEqual(statics, ['./a.js', '../b.js', './side.js', './re.js', './d.js']);
  assert.deepEqual(lazy, ['./lazy.js']);
});

test('closure: follows static imports to a fixed point and reports a missing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-budget-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.js'), "import './b.js';\nimport './b.js';\nimport('./lazy.js');\n");
    fs.writeFileSync(path.join(dir, 'b.js'), "import './a.js';\nimport './gone.js';\n");
    fs.writeFileSync(path.join(dir, 'lazy.js'), 'export const x = 1;\n');
    const c = closure(path.join(dir, 'a.js'));
    assert.equal(c.modules, 2, 'a and b once each, in spite of the cycle');
    assert.equal(c.lazyModules, 1);
    assert.deepEqual(c.missing.map((f) => path.basename(f)), ['gone.js']);
    assert.deepEqual(c.lazyMissing, [], 'a lazy file that exists is not reported');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── the baseline ──────────────────────────────────────────────────────────────
test('baseline: every static import of the v2 shell and of every route resolves to a real file; the table is printed', () => {
  const rows = [];
  const shell = closure(path.join(PUBLIC, 'v2', 'app.js'));
  rows.push({ route: 'v2 shell (boot)', module: 'v2/app.js', c: shell, kbBudget: BUDGET.shellKB });

  // Group the v2 routes by the v1 view that draws them today (the real resolver, one representative address per route).
  const byView = new Map();
  for (const hash of ['#/today', '#/videos', '#/videos/x/edit', '#/ideas', '#/inbox', '#/calendar', '#/posts', '#/stats', '#/automations', '#/media', '#/settings']) {
    const r = resolveHash(hash);
    assert.equal(r.type, 'route', hash);
    // a legacy row names a v1 view; a v2 row loads its route file with a literal import('../features/<area>/<area>.route.js') (wave 2)
    const lazy = r.kind === 'v2' ? /import\('\.\.\/(features\/[^']+)'\)/.exec(String(r.load))?.[1] : null;
    const entry = r.kind === 'legacy' ? path.join(PUBLIC, 'js', 'views', `${r.view}.js`) : lazy ? path.join(PUBLIC, 'v2', lazy) : null;
    assert.ok(entry, `${hash}: an entry module to measure`);
    byView.set(entry, [...(byView.get(entry) ?? []), { hash, key: r.key }]);
  }
  for (const [entry, routes] of byView) {
    const isEditor = routes.some((r) => r.key === 'edit');
    rows.push({ route: routes.map((r) => r.hash).join(' '), module: rel(entry), c: closure(entry), kbBudget: isEditor ? BUDGET.editorKB : BUDGET.routeKB });
  }

  const pad = (s, n) => String(s).padEnd(n);
  const lines = [
    '',
    'UI BUDGET BASELINE (static import closure, raw bytes; report-only until GATING = true)',
    `${pad('route', 52)}${pad('entry module', 30)}${pad('modules', 9)}${pad('KB raw', 9)}${pad('lazy mod', 9)}${pad('lazy KB', 9)}budget`,
    ...rows.map(({ route, module, c, kbBudget }) => {
      const over = c.bytes / KB > kbBudget || (route !== 'v2 shell (boot)' && c.modules > BUDGET.routeModules);
      return `${pad(route, 52)}${pad(module, 30)}${pad(c.modules, 9)}${pad(kb(c.bytes), 9)}${pad(c.lazyModules, 9)}${pad(kb(c.lazyBytes), 9)}${over ? `OVER (<= ${kbBudget} KB${route === 'v2 shell (boot)' ? '' : `, <= ${BUDGET.routeModules} modules`})` : 'ok'}`;
    }),
  ];
  const videos = rows.find((r) => r.module === 'js/views/studio.js');
  lines.push('', `Videos (studio) closure: ${videos.c.modules} modules, ${kb(videos.c.bytes)} KB raw (R4-C measured about 42 modules / 470 KB before Wave 1)`);
  lines.push(...videos.c.files.map((f) => `  ${rel(f)}`));
  console.log(lines.join('\n'));

  for (const { route, c } of rows) {
    assert.deepEqual(c.missing, [], `${route}: every static import resolves to a file`);
    assert.ok(c.modules >= 1, route);
  }
  if (GATING) {
    for (const { route, c, kbBudget } of rows) {
      assert.ok(c.bytes / KB <= kbBudget, `${route}: ${kb(c.bytes)} KB > ${kbBudget} KB`);
      if (route !== 'v2 shell (boot)') assert.ok(c.modules <= BUDGET.routeModules, `${route}: ${c.modules} modules > ${BUDGET.routeModules}`);
    }
  }
});
