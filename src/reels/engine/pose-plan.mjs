// pose-plan.mjs <spec> [--words timeline.json] [--out planned.spec.json] [--props] [--allow-outside-paths]   (v1.3, P1.7, authoring time)
// Picks a pose from the meaning of the spoken words (lib/poseplan.mjs + lib/intents.json) and prints every choice. With --out it writes a NEW spec with
// beats[].pose / beats[].poseEvents filled (and presenter.propEvents with --props); the input spec is never changed. Then it lints the result (R3 v1 rules).
// Without --out nothing is written (a dry run). Exit 0 ok, 1 the planned spec fails the R3 lint, 2 usage / spec.
import fs from 'node:fs';
import path from 'node:path';
import { loadSpec, specDuration } from './lib/spec.mjs';
import { lintSpec, poseTable, rigPoses } from './lib/lint.mjs';
import { planPoses, applyPlan, planStats } from './lib/poseplan.mjs';
import { spokenWords } from './lib/lint-v2.mjs';

export function runPosePlan(a, { log = console.log } = {}) {
  const opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const S = loadSpec(a[0], { allowOutside: a.includes('--allow-outside-paths') });
  const timeline = opt('words') ? JSON.parse(fs.readFileSync(opt('words'), 'utf8')) : S.timeline;
  const words = spokenWords(timeline);
  if (!words.length) throw new Error('no spoken words: the spec has no timeline (or pass --words timeline.json)');
  const plan = planPoses({ words, beats: S.raw.beats || [], dur: specDuration(S), rigPoses: rigPoses(), table: poseTable() });
  plan.schedule.forEach(([t, p, why]) => log(`pose ${t.toFixed(2).padStart(6)} s  ${p.padEnd(15)} ${why}`));
  const raw = applyPlan(S.raw, plan, { props: a.includes('--props') });
  const stats = planStats(raw);
  const lint = lintSpec({ ...S, raw }, { scanScenes: false });
  const poseErr = lint.errors.filter((e) => e.code === 'POSE' || e.code === 'V13');
  log(`pose-plan: ${stats.distinct} distinct poses, ${stats.swaps} pose changes, ${stats.repeats} repeats, gaps ${stats.minGap}-${stats.maxGap} s; R3 lint: ${lint.errors.length} error(s) (${poseErr.length} pose), ${lint.warnings.filter((w) => w.code === 'POSECOUNT').length} POSECOUNT warning(s)`);
  if (opt('out')) { const out = path.resolve(opt('out')); fs.writeFileSync(out, JSON.stringify(raw, null, 2) + '\n'); log(`written: ${out}`); }
  return { plan, raw, stats, lint };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2);
  if (!a[0] || a[0].startsWith('--')) { console.error('usage: node pose-plan.mjs <spec> [--words timeline.json] [--out planned.spec.json] [--props]'); process.exit(2); }
  try { const r = runPosePlan(a); process.exit(r.lint.errors.length ? 1 : 0); } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
