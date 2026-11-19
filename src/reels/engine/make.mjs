// make.mjs <spec> [--preview] [--from s --to s] [--no-finalize] [--gate on|warn] [--gpu auto|d3d11|swiftshader] [--seg 8] [--out-dir dir] [--name n]
//                 [--skip mux,review] [--strict-review] [--no-fx-lock] [--prune] [--reel-id id] [--lock-wait min] [--allow-outside-paths] [--dry-run] [--print-plan]
// One command from a finished spec (+ voice + mix) to a reviewed video:
//   1 lint -> 2 render (window cache: only changed windows) -> 3 assemble (stream copy) -> 4 mux (loudness finalized to -14 LUFS / TP -1.5 on the audio only, unless --no-finalize) + muse-eval -> 5 review.mjs -> report.md
// Every stage is idempotent, so a re-run resumes: cached windows are skipped, a stage that already holds its output is simply redone cheaply.
// --dry-run = lint + `render --dry-run` (the plan, the gpu path and the minutes), nothing else. --print-plan = print the child commands and exit (for tests).
// --reel-id and --allow-outside-paths are passed to the children that need them (render, assemble; lint also loads the spec strictly).
// The LAST stdout line is `RESULT {json}` (lib/result.mjs): code and exit come from the failing child's own RESULT when it has one.
// Exit codes: 0 ok | 2 usage / spec | 3 disk low | 10 lint | 20 render | 21 gate failed | 30 assemble | 40 mux | 50 review flags (only with --strict-review) | 75 engine busy (lock wait timed out).
// v1.3: [--qc v2] [--strict-qc]: a qc2 stage (pace-check.mjs -> <name>-qc-v2.json + <name>-reel-meta.json) after mux; 60 qc2 flags (only with --strict-qc).
// The stage also runs when the spec says lint.profile "v2". Without either the plan (--print-plan) is the v1.2 one, line for line.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSpec, specDuration } from './lib/spec.mjs';
import { renderSettings, makeOpt, numberOpt } from './lib/settings.mjs';
import { runMain, EngineError, CODES, asEngineError, exitFor, parseResult, parseMuxOutput, specWarnings, fileOutput } from './lib/result.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), opt = makeOpt(args);

/** what a failed stage means when its tool left no RESULT (an older tool, or a child that was killed) */
const STAGE_CODE = { lint: 'lint_failed', render: 'render_failed', assemble: 'assemble_failed', mux: 'mux_failed', review: 'review_flags', qc2: 'qc2_flags' };
const STAGE_MSG = {
  lint_failed: 'the spec breaks the bar (see lint output); nothing was rendered', render_failed: 'render failed', gate_failed: 'a window failed its gate; finished windows stay cached, fix and re-run to redo only that window',
  assemble_failed: 'assemble failed (a window is missing or stale)', mux_failed: 'mux failed or loudness is off the bar', review_flags: 'review.mjs flagged tiles (see report)',
  engine_busy: 'the render lock (or the effects lock) was not free in time; nothing was rendered, try again later', disk_low: 'not enough free disk space',
  qc2_flags: 'a v2 pace / hook / loop gate failed or could not be measured (see qc-v2.json)',
};
function failureCode(stage, code, result) {
  let c = result && CODES[result.code] && result.code !== 'ok' ? result.code : null;
  if (!c) c = (stage === 'render' && code === 5) ? 'gate_failed' : (code === 3) ? 'disk_low' : (code === 75) ? 'engine_busy' : (stage === 'lint' && code === 2) ? 'spec_invalid' : STAGE_CODE[stage];
  return CODES[c].exit.make == null ? STAGE_CODE[stage] : c;                  // a code make never reports falls back to the stage's own
}

await runMain('make', async (ctx) => {
  if (!args[0] || args[0].startsWith('--')) throw new EngineError('usage', 'usage: node make.mjs <spec> [--preview] [--from s --to s] [--no-finalize] [--gate on|warn] [--out-dir dir] [--skip mux,review] [--dry-run] [--print-plan]');
  const SPEC = path.resolve(args[0]);
  let S, cfg;
  try { S = loadSpec(SPEC, { paths: 'strict', allowOutside: args.includes('--allow-outside-paths') }); cfg = renderSettings(S, args); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
  ctx.set({ spec: S.file, reelId: path.basename(cfg.scratch) });
  specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
  const dur = specDuration(S), from = numberOpt(opt, 'from', 0), to = numberOpt(opt, 'to', dur);
  const base = path.basename(S.file).replace(/\.spec\.json$|\.json$/, ''), name = opt('name', base === 'reel' ? path.basename(S.dir) : base) + (cfg.preview ? '-preview' : '');   // reel.spec.json -> the folder's name: two reels never overwrite each other's output
  const outDir = path.resolve(opt('out-dir', path.join(cfg.scratch, 'make')));
  const skip = new Set((opt('skip', '') || '').split(',').filter(Boolean));
  const partial = from > 0 || to < dur - 1e-6, dry = args.includes('--dry-run');
  const video = path.join(outDir, `${name}-video.mp4`), final = path.join(outDir, `${name}.mp4`);
  // flags that change the window keys (render AND assemble must see the same ones) and flags only render needs
  const val = (ks) => ks.flatMap((k) => (opt(k) !== null ? ['--' + k, opt(k)] : []));
  const keyFlags = ['--scratch', cfg.scratchBase, ...val(['seg', 'crf', 'preset', 'motion', 'shot', 'reel-id']), ...(args.includes('--preview') ? ['--preview'] : [])];
  const passFlags = [...keyFlags, ...val(['gate', 'gpu', 'lock-wait']), ...(args.includes('--no-fx-lock') ? ['--no-fx-lock'] : [])];
  const rangeFlags = partial ? ['--from', String(from), '--to', String(to)] : [];
  const outside = args.includes('--allow-outside-paths') ? ['--allow-outside-paths'] : [];            // every child that loads the spec strictly gets it
  const withMux = !skip.has('mux') && !!S.raw.audio?.mix, reviewScript = path.join(HERE, 'review.mjs'), withReview = !skip.has('review') && fs.existsSync(reviewScript);
  // v1.3: --qc v2 (or spec lint.profile "v2") adds the qc2 stage (pace-check.mjs) after mux; without either the plan is exactly the v1.2 one
  if (opt('qc') !== null && opt('qc') !== 'v2') throw new EngineError('usage', `--qc must be "v2" (got ${opt('qc')})`);
  const withQc2 = !skip.has('qc2') && (opt('qc') === 'v2' || S.raw.lint?.profile === 'v2');
  const qcFile = path.join(outDir, `${name}-qc-v2.json`), metaFile = path.join(outDir, `${name}-reel-meta.json`);
  const plan = [
    { stage: 'lint', script: 'lint-spec.mjs', args: [SPEC, ...(partial ? ['--range', `${from}:${to}`] : []), ...outside] },
    { stage: 'render', script: 'render.mjs', args: [SPEC, '--windows-only', '--no-lint', ...(dry ? ['--dry-run'] : []), ...rangeFlags, ...passFlags, ...(args.includes('--prune') ? ['--prune'] : []), ...outside] },
    ...(dry ? [] : [{ stage: 'assemble', script: 'assemble.mjs', args: [SPEC, '--out', video, ...rangeFlags, ...keyFlags, ...(partial ? ['--exact'] : []), ...outside] }]),
    ...(!dry && withMux ? [{ stage: 'mux', script: 'mux.mjs', args: [video, SPEC, '--out', final, '--from', String(from), ...(args.includes('--no-finalize') ? [] : ['--finalize']), ...(cfg.preview ? ['--no-eval'] : [])] }] : []),
    ...(!dry && withQc2 ? [{ stage: 'qc2', script: 'pace-check.mjs', args: [withMux ? final : video, SPEC, '--out', qcFile, '--meta', metaFile, '--reel-id', opt('reel-id', name), ...outside] }] : []),
    ...(!dry && withReview ? [{ stage: 'review', script: 'review.mjs', args: [withMux ? final : video, SPEC, '--out', path.join(outDir, `${name}-review`)] }] : []),
  ];
  const cmd = (p) => `node ${p.script} ${p.args.join(' ')}`;
  if (args.includes('--print-plan')) {
    plan.forEach((p) => console.log(`PLAN ${p.stage}: ${cmd(p)}`));
    return { plan: plan.map((p) => ({ stage: p.stage, cmd: cmd(p) })), message: 'plan printed, nothing was run' };
  }
  fs.mkdirSync(outDir, { recursive: true });

  const rows = [], blocks = {}, results = {};
  function run(p) {
    return new Promise((resolve) => {
      const t0 = Date.now(); let out = '', so = '';
      console.log(`\n== ${p.stage}: ${cmd(p)}`);
      const c = spawn(process.execPath, [path.join(HERE, p.script), ...p.args], { cwd: HERE });
      const tee = (d) => { out += d; process.stdout.write(d); };
      c.stdout.on('data', (d) => { so += d; tee(d); }); c.stderr.on('data', tee);
      const end = (code) => { rows.push({ label: p.stage, code, secs: +((Date.now() - t0) / 1000).toFixed(1) }); blocks[p.stage] = out; results[p.stage] = parseResult(so); resolve({ code, out }); };
      c.on('error', (e) => { out += `FAIL could not start ${p.script}: ${e.message}\n`; end(-1); });
      c.on('close', end);
    });
  }
  function report(exit, msg) {
    const lines = (re) => Object.values(blocks).join('\n').split('\n').filter((l) => re.test(l));
    const md = [`# make report: ${name}`, '', `- spec: ${S.file}`, `- when: ${new Date().toISOString()}`, `- range: ${from}-${to} s of ${dur} s${cfg.preview ? ' (PREVIEW 540x960)' : ''}, windows of ${cfg.segS} s, scratch ${cfg.scratch}`,
      `- result: ${exit === 0 ? 'OK' : `STOPPED (exit ${exit}): ${msg}`}`, '', '| stage | exit | seconds |', '|---|---|---|', ...rows.map((r) => `| ${r.label} | ${r.code} | ${r.secs} |`), '',
      '## render plan and speed', ...lines(/^render |^  to render|^w\d\d \[|^DONE|^windows ready|^gpu:/).map((l) => '    ' + l), '',
      '## gates (per window)', ...lines(/^gate w|GATE OK|GATE FAIL|^  FAIL /).map((l) => '    ' + l), '',
      '## audio + muse-eval', ...lines(/^muxed |^loudness |^file |^audio |^motion |^cuts |^finalize/).map((l) => '    ' + l), '',
      ...(withQc2 ? ['## qc v2 (pace-check)', ...lines(/^(PASS|FAIL|WARN)  (pace|hook|loop|ig)/).map((l) => '    ' + l), ''] : []),
      '## flags', ...lines(/WARNING|FAIL|STOP|note:|review:|flag/i).map((l) => '    ' + l), '',
      '## files', `- video only: ${video}`, `- final: ${withMux && fs.existsSync(final) ? final : '(not produced)'}`, ''].join('\n');
    const file = path.join(outDir, `${name}-report.md`);
    fs.writeFileSync(file, md);
    console.log(`\n${exit === 0 ? 'MAKE OK' : `MAKE STOPPED (exit ${exit}): ${msg}`}  report: ${file}`);
    return file;
  }
  /** the fields every RESULT of make carries once the render stage has spoken: windows, gpu, lock, warnings of the children */
  const fromChildren = () => {
    const r = results.render; if (!r) return {};
    (r.warnings || []).forEach((w) => ctx.warn(w.code, w.msg));
    return { windows: r.windows, gpu: r.gpu, lock: r.lock };
  };
  const stop = (stage, c) => {
    const code = failureCode(stage, c.code, results[stage]), msg = results[stage]?.message || STAGE_MSG[code] || `${stage} failed`, exit = exitFor('make', code);      // the child's own message (who holds the lock, which window, how many MB) beats the generic text
    ctx.set(fromChildren());
    const file = report(exit, msg);
    throw new EngineError(code, msg, { stage, child: results[stage], outputs: [fileOutput('report', file)] });
  };

  for (const p of plan) {
    const c = await run(p);
    if (c.code !== 0 && !(p.stage === 'review' && !args.includes('--strict-review')) && !(p.stage === 'qc2' && !args.includes('--strict-qc'))) stop(p.stage, c);
    if (c.code !== 0 && p.stage === 'qc2') ctx.warn('qc2_flags', results.qc2?.message || STAGE_MSG.qc2_flags);       // not strict: reported, the make goes on
  }
  if (!withReview && !dry && !skip.has('review')) console.log('\nreview: skipped (review.mjs is not built yet)');
  ctx.set(fromChildren());
  const file = report(0, '');
  // bytes + sha256 were already measured by the tools that wrote the files: assemble's RESULT and mux's "mux output:" line
  const measured = results.assemble?.outputs?.find((o) => o.kind === 'video'), mux = parseMuxOutput(blocks.mux);
  const outputs = dry ? [] : [fileOutput('video', video, measured), ...(withMux && fs.existsSync(final) ? [fileOutput('final', final, mux)] : [])];            // only when mux ran: a stale file of an earlier run is not an output of this one
  if (!dry && withQc2 && results.qc2) outputs.push(...(results.qc2.outputs || []));
  return { stage: 'done', outputs: [...outputs, fileOutput('report', file)], message: dry ? 'dry run: nothing rendered' : 'MAKE OK' };
});
