// lint-spec.mjs <spec> [--range a:b] [--json] [--no-scan] [--strict] [--probe]   (pre-render, a few seconds; --probe opens the browser once, no screenshots)
// Fails (exit 1) on: changes/min < 40, a beat span > 3.2 s without a sub-event, light share outside 55-75 %, gaps/overlaps/order, headline words
// not matching timeline.json caps, a number on screen that is not in the sources file, unknown scene/pose/mouth, chapter strip off the chapter times.
import path from 'node:path';
import { loadSpec } from './lib/spec.mjs';
import { lintSpec } from './lib/lint.mjs';
import { probeSpec } from './lib/probe.mjs';
import { runMain, EngineError, asEngineError, specWarnings } from './lib/result.mjs';

export function printLint(res, { json = false } = {}) {
  if (json) { console.log(JSON.stringify(res)); return; }
  const { errors, warnings, stats } = res;
  console.log(`lint-spec: ${stats.beats} beats, ${stats.changes ?? '?'} changes (${stats.changesPerMin ?? '?'}/min), light ${stats.lightShare !== undefined ? Math.round(stats.lightShare * 100) + '%' : '?'}, ${stats.distinctPoses ?? '?'} poses`);
  warnings.forEach((w) => console.log(`  warn  ${w.code}${w.beat ? ' [' + w.beat + ']' : ''}: ${w.msg}`));
  errors.forEach((e) => console.log(`  FAIL  ${e.code}${e.beat ? ' [' + e.beat + ']' : ''}: ${e.msg}`));
  console.log(errors.length ? `LINT FAIL: ${errors.length} error(s)` : 'LINT OK');
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  await runMain('lint-spec', async (ctx) => {                                   // RESULT: ok | lint_failed (exit 1) | spec_invalid / usage (exit 2)
    const file = a.find((x) => !x.startsWith('--') && a[a.indexOf(x) - 1] !== '--range');
    if (!file) throw new EngineError('usage', 'usage: node lint-spec.mjs <spec> [--range a:b] [--json] [--no-scan] [--strict] [--probe] [--allow-outside-paths]');
    try {
      const S = loadSpec(file, { paths: 'strict', allowOutside: a.includes('--allow-outside-paths') });
      ctx.set({ spec: S.file }); specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
      const range = opt('range') ? opt('range').split(':').map(Number) : null;
      const strict = a.includes('--strict');
      const res = lintSpec(S, { range, scanScenes: !a.includes('--no-scan'), strict });
      if (a.includes('--probe')) { const p = await probeSpec(S, { range, strict: strict || S.raw.lint?.strict }); res.errors.push(...p.errors); res.warnings.push(...p.warnings); }
      printLint(res, { json: a.includes('--json') });
      const lint = { errors: res.errors.length, warnings: res.warnings.length };
      if (lint.errors) throw new EngineError('lint_failed', `LINT FAIL: ${lint.errors} error(s)`, { lint });
      return { lint, message: 'LINT OK' };
    } catch (e) { throw asEngineError(e, 'spec_invalid'); }                     // a spec that cannot be loaded (missing, broken JSON, wrong shape: loadSpec throws spec_invalid) or whose paths are refused is exit 2; a TypeError/RangeError inside the lint itself is a bug of ours = internal (exit 1)
  });
}
