// render.mjs <spec> [--from s] [--to s] [--out file.mp4] [--gpu auto|swiftshader|d3d11] [--seg 8] [--gate on|warn|off] [--no-lint]
//                  [--preview] [--exact] [--windows-only] [--dry-run] [--prune] [--shot png|jpeg] [--crf 17] [--preset fast] [--scratch dir] [--motion off]
// puppeteer-core + chrome-headless-shell -> screenshot per frame -> ffmpeg stdin (image2pipe) -> libx264 yuv420p. No frame ever touches the disk.
// v1.1: the reel is cut into ABSOLUTE windows (window k = [8k, 8k+8) s). Every window is cached under <scratch>/win/ keyed by CONTENT (lib/segkey.mjs):
// only windows whose beats / scenes (+ their imports) / state changed are rendered; everything else is reused. A crash loses one window at most.
// --out assembles the windows covering [from,to) by stream copy (outward to window boundaries; --exact trims to the exact range).
// --windows-only fills the cache and stops (make.mjs). --dry-run prints the plan and the estimated minutes. --prune deletes stale windows after success.
// [--reel-id id] fixes the cache folder name; [--lock-wait min] gives up with engine_busy (exit 75) after that many minutes (default 40, 0 = try once);
// [--allow-outside-paths] downgrades the spec path checks to warnings. The last stdout line is always `RESULT {json}` (lib/result.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { requireFreeSpace, freeMB, OUT_DIR, SYSTEM_DRIVE, CHROME_VERSION } from './lib/paths.mjs';
import { loadSpec, pageSpec, specDuration, mouthPath } from './lib/spec.mjs';
import { lintSpec } from './lib/lint.mjs';
import { renderProfile } from './lib/shot-profile.mjs';
import { printLint } from './lint-spec.mjs';
import { startEncoder, probeVideo } from './lib/ff.mjs';
import { withSession } from './lib/session.mjs';
import { resolveGpuInfo, gpuReport } from './lib/gpu.mjs';
import { lockWaitedS, takeLock, freeLock } from './lib/lock.mjs';
import { gateSegment, rollingRecheck, barHash } from './lib/gate.mjs';
import { printGate } from './gate-segment.mjs';
import { ensureMouth, mouthReason } from './lib/mouthfile.mjs';
import { windowKeys, windowsForRange } from './lib/segkey.mjs';
import { renderSettings, keyOpts, numberOpt } from './lib/settings.mjs';
import { readWindow, writeWindow, commitWindow, failWindow, reusable, winFile, prune, recordSpeed, estimateMinutes, pad, ENGINE } from './lib/windows.mjs';
import { assembleWindows } from './lib/assemble.mjs';
import { toB64, fromB64 } from './lib/series.mjs';
import { runMain, EngineError, asEngineError, assembleError, specWarnings, fileOutput } from './lib/result.mjs';

const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };

// report sample frames: three per beat (just after the cut, middle, just before the next one) inside [f0, f1)
function sampleFrames(ps, fps, f0, f1) {
  const set = new Set();
  for (const b of ps.beats) {
    const a = Math.max(b.a, f0 / fps), z = Math.min(b.b, f1 / fps);
    if (z - a < 0.3) continue;
    (z - a >= 1 ? [a + 0.35, (a + z) / 2, z - 0.15] : [(a + z) / 2]).forEach((t) => set.add(Math.min(f1 - 1, Math.max(f0, Math.round(t * fps)))));
  }
  return set;
}

async function renderSegment(sess, { ps, fps, f0, f1, file, enc, shot }) {
  const samples = sampleFrames(ps, fps, f0, f1), reports = [], tm = { seek: 0, shot: 0, write: 0 };
  const encoder = startEncoder(file, enc);
  try {
    for (let f = f0; f < f1; f++) {
      const t = f / fps; let t0 = performance.now();
      await sess.seek(t); tm.seek += performance.now() - t0; t0 = performance.now();
      if (samples.has(f)) reports.push(await sess.report());
      const png = await sess.shot({ type: shot });
      tm.shot += performance.now() - t0; t0 = performance.now();
      await encoder.write(png); tm.write += performance.now() - t0;
    }
    await encoder.finish();
  } catch (e) { encoder.abort(); throw e; }
  const got = probeVideo(file).frames;
  if (got !== f1 - f0) throw new Error(`window has ${got} frames, expected ${f1 - f0} (encoder lost frames)`);
  return { reports, tm };
}

/** the previous window's series for the rolling changes/min gate: from the cache when its key is current, else null (window < 14 s: not enforced) */
function prevSeries(scratch, wins, k) {
  const p = k > 0 ? readWindow(scratch, wins[k - 1]) : null;
  if (!p?.man.motion || !p.man.lastY) return null;
  return { motion: Float32Array.from(p.man.motion), mz: p.man.mz ? Float32Array.from(p.man.mz) : null, last: fromB64(p.man.lastY), key: p.man.key, stillIn: p.man.stillIn ?? 0 };
}

/** the mouth schedule of S. A current one needs nothing; a rebuild (Rhubarb + the shared out folder) happens only while this process holds the render lock, so two queued renders cannot
 *  race on it (fix round 1, Opus M2). The lock is let go again afterwards: the render session takes its own turn in the queue. */
async function mouthUnderLock(S, { maxWaitMs, ignoreFx }) {
  if (!mouthReason(S)) return ensureMouth(S);
  await takeLock(`reel engine runner (render.mjs ${path.basename(S.file)} mouth schedule)`, { maxWaitMs, ignoreFx });
  try { return ensureMouth(S); } finally { freeLock(); }
}

async function main(ctx) {
  if (!args[0] || args[0].startsWith('--')) throw new EngineError('usage', 'usage: node render.mjs <spec> [--from s --to s] [--out file.mp4 | --windows-only | --dry-run] [--gpu auto|swiftshader|d3d11] [--lock-wait min]');
  let lockWaitMs;                                                                   // undefined = the default of lib/queue.mjs (REEL_LOCK_WAIT_MIN, else 40 min)
  if (opt('lock-wait') !== null) {
    if (!(parseFloat(opt('lock-wait')) >= 0)) throw new EngineError('usage', `--lock-wait must be a number of minutes (0 = try once), got ${opt('lock-wait')}`);
    lockWaitMs = parseFloat(opt('lock-wait')) * 60000;
  }
  let S, cfg;
  try { S = loadSpec(args[0], { paths: 'strict', allowOutside: args.includes('--allow-outside-paths') }); cfg = renderSettings(S, args); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
  ctx.set({ spec: S.file, reelId: path.basename(cfg.scratch) });
  specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
  try { return await renderReel(ctx, S, cfg, lockWaitMs); } catch (e) { throw asEngineError(e, 'render_failed'); }
}

async function renderReel(ctx, S, cfg, lockWaitMs) {
  const { fps, scratch, gateMode, preview } = cfg, { profile, hide } = renderProfile(S.raw), bar = barHash(profile);       // profile 'shot' (the app's one-beat b-roll): no presenter / headline / strip on screen, the shot gate
  const dur = specDuration(S);
  const from = numberOpt(opt, 'from', 0), to = numberOpt(opt, 'to', dur), out = opt('out');
  const dry = args.includes('--dry-run'), windowsOnly = args.includes('--windows-only');
  if (!out && !windowsOnly && !dry) throw new EngineError('usage', '--out file.mp4 is required (or --windows-only / --dry-run)');
  const free = requireFreeSpace(undefined, [cfg.scratchBase]);                       // the system drive and the drive of the scratch folder; EngineError disk_low (exit 3). An older paths.mjs exits 3 by itself: runMain's exit hook still writes disk_low

  const f0 = Math.round(from * fps), f1 = Math.round(to * fps);
  const mouthFile = dry ? mouthPath(S, path.join(OUT_DIR, 'mouth.json')) : await mouthUnderLock(S, { maxWaitMs: lockWaitMs, ignoreFx: args.includes('--no-fx-lock') }), ps = pageSpec(S);   // --dry-run builds nothing: it plans with the schedule as it is
  const keys = () => windowKeys(S, keyOpts(cfg, mouthFile));              // recomputed after the queue wait and around every window: the files may change while we wait or render
  const gated = gateMode !== 'off';
  const cachedOk = (w) => { const c = readWindow(scratch, w); return c && reusable(c.man, { gated, bar }) ? c : null; };
  let all = keys();
  const wins = windowsForRange(all, f0, f1);
  if (!wins.length) throw new Error(`no window covers ${from}-${to} s`);
  const lo = wins[0], hi = wins[wins.length - 1];
  const todo = wins.filter((w) => !cachedOk(w));
  const gpuInfo = resolveGpuInfo(cfg.gpuReq), gpuName = gpuInfo.name, plannedGpu = gpuReport(gpuInfo, { requested: cfg.gpuReq });   // prints the loud slow-path line when the verdict does not match
  plannedGpu.warnings.forEach((w) => ctx.warn(w.code, w.msg));
  const frames = todo.reduce((n, w) => n + (w.f1 - w.f0), 0), est = estimateMinutes(frames, gpuName, preview);
  const gpuNote = gpuInfo.reason === 'explicit' ? 'asked for' : gpuInfo.verified ? 'verified for this machine' : `SLOW PATH, ${gpuInfo.detail}`;
  console.log(`render ${path.basename(S.file)} ${from}-${to} s -> windows ${lo.k}..${hi.k} (${lo.a}-${hi.b} s${lo.f0 !== f0 || hi.f1 !== f1 ? ', widened to whole windows' : ''}): ${wins.length - todo.length} cached, ${todo.length} to render`
    + `${preview ? ', PREVIEW 540x960' : ''}${profile ? `, ${profile.toUpperCase()} profile` : ''}; gpu ${gpuName} (${gpuNote}); ${SYSTEM_DRIVE} free ${free} MB; scratch ${scratch}`);
  if (todo.length) console.log(`  to render: ${todo.map((w) => `w${w.k}[${w.a}-${w.b}s ${w.beats.join('/')}]`).join(' ')}  = ${frames} frames, estimate ~${est.minutes.toFixed(1)} min at ${est.fps} frames/s`);
  let renderedWins = 0, usedGpu = plannedGpu.gpu;
  const state = () => ({ windows: { total: wins.length, cached: wins.length - todo.length, rendered: renderedWins }, gpu: usedGpu, lock: { waitedS: lockWaitedS() } });
  const result = (outputs, message) => ({ ...state(), outputs, message });
  ctx.set(state());                                                                   // what an error RESULT will carry
  if (dry) return result([], 'dry run: nothing rendered');
  if (gateMode === 'on') {                         // a window accepted earlier with --gate warn keeps its failures: a --gate on run must not pass it silently
    const carried = wins.map((w) => readWindow(scratch, w)).filter((c) => c && !c.man.gate?.ok && c.man.gate?.accepted);
    if (carried.length) {
      carried.forEach((c) => { console.error(`w${pad(c.man.k)} [${c.man.a}-${c.man.b} s] was accepted with --gate warn earlier; its failures:`); (c.man.gate.failures || []).forEach((f) => console.error(`  FAIL ${f.check}${f.t !== null ? ' @' + f.t + 's' : ''}: ${f.msg}`)); });
      throw new EngineError('gate_carried', 'STOP: fix those windows, or re-run with --gate warn to keep accepting them (no re-render needed).', { carried: carried.map((c) => c.man.k) });
    }
  }

  if (!args.includes('--no-lint')) {
    const lint = lintSpec(S, { range: [lo.a, hi.b] });
    printLint(lint);
    if (lint.errors.length) throw new EngineError('lint_failed', 'STOP: the spec breaks the bar for this range; fix it before spending render time (or pass --no-lint).', { lint: { errors: lint.errors.length, warnings: lint.warnings.length } });
  }

  const t0 = Date.now(); let rendered = 0, failed = null;
  if (todo.length) {
    await withSession(S, { gpu: cfg.gpuReq, hide, mouthFile, motionOff: cfg.motion === 'off', dsf: cfg.dsf, fxLock: !args.includes('--no-fx-lock'), maxWaitMs: lockWaitMs, owner: `reel engine runner (render.mjs ${path.basename(S.file)} ${lo.a}-${hi.b}s)` }, async (sess) => {
      console.log(`gpu: ${sess.gpu}`);
      usedGpu = sess.gpuInfo ?? gpuReport(gpuInfo, { requested: cfg.gpuReq, used: sess.gpu }).gpu; ctx.set({ gpu: usedGpu });   // sess.gpuInfo = { requested, used, verified, slowPath, renderer, reason } after session.mjs' renderer check
      (sess.warnings || []).forEach((w) => ctx.warn(w.code, w.msg));                       // gpu_renderer_mismatch, gpu_fallback, chrome_no_sandbox
      for (const w0 of todo) {
        let done = null;
        for (let edit = 0; edit < 2 && !done; edit++) {
          all = keys();
          const cur = all[w0.k];
          if (cachedOk(cur)) { console.log(`w${pad(cur.k)} was rendered by someone else while we waited: reused`); done = cur; break; }
          const file = winFile(scratch, cur), part = file.replace(/\.mp4$/, '.part.mp4');
          fs.mkdirSync(path.dirname(file), { recursive: true });
          const tS = performance.now();
          let res;
          for (let attempt = 1; ; attempt++) {                    // an encoder hiccup loses one window at most: retry it once
            try { res = await renderSegment(sess, { ps, fps, f0: cur.f0, f1: cur.f1, file: part, enc: cfg.enc, shot: cfg.shot }); break; }
            catch (e) { console.error(`window w${pad(cur.k)} attempt ${attempt} failed: ${e.message}`); if (attempt >= 2) throw e; }
          }
          if (keys()[cur.k].key !== cur.key) { fs.rmSync(part, { force: true }); console.error(`w${pad(cur.k)}: its scenes / spec changed while it rendered: discarded, rendering again with the new content`); continue; }
          const { reports, tm } = res, n = cur.f1 - cur.f0, secs = (performance.now() - tS) / 1000;
          rendered += n; recordSpeed(sess.gpu, preview, n / secs);
          console.log(`w${pad(cur.k)} [${cur.a}-${cur.b} s] ${n} frames in ${secs.toFixed(1)} s = ${(n / secs).toFixed(2)} frames/s (seek ${(tm.seek / 1000).toFixed(1)} shot ${(tm.shot / 1000).toFixed(1)} write ${(tm.write / 1000).toFixed(1)} s)`);
          let g = { ok: null, skipped: true, failures: [], metrics: {}, motion: [], mz: [], first: null, last: null }, prevKey = null;
          if (gated) {                                          // the gate reads the finished .part.mp4: the window only becomes visible (commitWindow) once the gate has run
            const prev = prevSeries(scratch, all, cur.k);
            prevKey = prev?.key ?? null;
            g = gateSegment({ file: part, from: cur.a, ps, reports, prev, fps, dur: n / fps, scale: cfg.dsf, profile });
            printGate(g, `w${pad(cur.k)}`);
          }
          const accepted = gated && !g.ok && gateMode === 'warn';
          commitWindow(scratch, cur, part, { engine: ENGINE, bar, frames: n, gpu: sess.gpu, chromeVersion: sess.chromeVersion ?? CHROME_VERSION, preview, enc: cfg.enc, secs: +secs.toFixed(1), timing: { seek: Math.round(tm.seek), shot: Math.round(tm.shot), write: Math.round(tm.write) }, beats: cur.beats, scenes: cur.scenes,
            gate: g.skipped ? { ok: null, skipped: true } : { ok: g.ok, failures: g.failures, metrics: g.metrics, accepted, prevKey },
            motion: Array.from(g.motion, (x) => +x.toFixed(3)), mz: Array.from(g.mz || [], (x) => +x.toFixed(4)), firstY: g.first ? toB64(g.first) : null, lastY: g.last ? toB64(g.last) : null, ...(profile ? { stillIn: g.stillIn } : {}) });
          done = cur; renderedWins++; ctx.set(state());
          if (gated && !g.ok && gateMode === 'on') { failWindow(scratch, cur); failed = g; }
        }
        if (failed) break;
        if (!done) throw new Error(`w${pad(w0.k)} kept changing while it rendered (edit the files only between renders)`);
      }
    });
  }
  if (failed) throw new EngineError('gate_failed', `STOP: gate failed, first bad timecode ${failed.failures.find((f) => f.t !== null)?.t ?? 'n/a'} s. Finished windows stay cached in ${scratch}; fix and re-run: only the failed window re-renders.`, { failures: failed.failures.slice(0, 10).map((f) => ({ check: f.check, t: f.t, msg: f.msg })) });

  // a window whose neighbour was re-rendered after its own gate ran: redo only its rolling changes/min verdict from the stored series (no video needed). A shot has no such rule
  if (gateMode === 'on' && !profile) {
    all = keys();
    for (const w of windowsForRange(all, f0, f1)) {
      const c = readWindow(scratch, w);
      if (!c || c.man.gate?.skipped || c.man.gate?.accepted) continue;
      const prev = w.k > 0 ? readWindow(scratch, all[w.k - 1]) : null, prevKey = prev?.man.key ?? null;
      if ((c.man.gate?.prevKey ?? null) === prevKey) continue;
      const r = rollingRecheck(c.man, prev?.man ?? null);
      const gate = { ...c.man.gate, prevKey, failures: [...(c.man.gate.failures || []).filter((f) => f.check !== 'changes-per-min'), ...(r.fail ? [r.fail] : [])] };
      gate.ok = gate.failures.length === 0;
      gate.metrics = { ...(c.man.gate.metrics || {}), changesPerMin: r.changesPerMin, changeWindowS: r.winS };
      writeWindow(scratch, w, { ...c.man, gate });
      console.log(`w${pad(w.k)}: its neighbour changed, rolling changes/min re-checked: ${r.changesPerMin}/min over ${r.winS} s ${gate.ok ? 'OK' : 'FAIL'}`);
      if (!gate.ok) throw new EngineError('gate_failed', `STOP: ${r.fail.msg}`, { failures: [{ check: r.fail.check, t: r.fail.t ?? null, msg: r.fail.msg }] });
    }
  }

  const outputs = [];
  if (out && !windowsOnly) {
    let r;
    try { r = assembleWindows({ scratch, wins: windowsForRange(keys(), f0, f1), f0, f1, fps, out, exact: args.includes('--exact') }); } catch (e) { throw assembleError(e); }
    const total = (Date.now() - t0) / 1000;
    console.log(`DONE ${out}: ${r.w}x${r.h} ${fps} fps ${r.dur.toFixed(2)} s ${(fs.statSync(r.out).size / 1048576).toFixed(1)} MB; ${rendered} frames rendered in ${total.toFixed(1)} s, ${wins.length - todo.length} of ${wins.length} windows from cache; ${SYSTEM_DRIVE} free ${freeMB()} MB`);
    if (r.mixedGpu) console.log(`note: windows were rendered on different gpus (${r.gpus.join(', ')}); ~0.8 % of pixels differ slightly between them, not visible`);
    outputs.push(fileOutput('video', r.out, r));                 // assembleWindows measured bytes + sha256 of its output
  } else console.log(`windows ready (${rendered} frames rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (args.includes('--prune')) {                  // keep BOTH the full-size and the preview windows of the current content (pruning after a full render must not delete the previews)
    const other = renderSettings(S, preview ? args.filter((a) => a !== '--preview') : [...args, '--preview']);
    const keep = [...keys(), ...windowKeys(S, keyOpts(other, mouthFile))];
    const gone = prune(scratch, keep);
    console.log(`pruned ${gone.length} stale window file(s) of this reel`);
  }
  return result(outputs, out && !windowsOnly ? `rendered ${renderedWins} window(s), video ${path.basename(out)}` : `${renderedWins} window(s) rendered`);
}

await runMain('render', main);
