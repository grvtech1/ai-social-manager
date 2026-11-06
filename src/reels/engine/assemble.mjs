// assemble.mjs <spec> --out f.mp4 [--from s --to s] [--preview] [--allow-stale] [--exact] [--seg 8] [--scratch dir] [--reel-id id] [--allow-outside-paths]
// Stitches the cached windows (made by render.mjs / make.mjs) into one mp4 with stream copy. A partial re-render never needs a full run: render only the
// changed windows, then assemble. Refuses with the list of missing/stale windows; verifies frame counts and codec parameters (lib/assemble.mjs).
// Ends with the RESULT line (lib/result.mjs): ok | assemble_missing | assemble_failed | file_locked | spec_invalid | usage.
import fs from 'node:fs';
import path from 'node:path';
import { loadSpec, specDuration, mouthPath } from './lib/spec.mjs';
import { windowKeys, windowsForRange } from './lib/segkey.mjs';
import { renderSettings, keyOpts, makeOpt, numberOpt } from './lib/settings.mjs';
import { assembleWindows } from './lib/assemble.mjs';
import { OUT_DIR, requireFreeSpace } from './lib/paths.mjs';
import { runMain, EngineError, asEngineError, assembleError, specWarnings, fileOutput } from './lib/result.mjs';

await runMain('assemble', async (ctx) => {
  const args = process.argv.slice(2), opt = makeOpt(args);
  if (!args[0] || args[0].startsWith('--')) throw new EngineError('usage', 'usage: node assemble.mjs <spec> --out file.mp4 [--from s --to s] [--exact] [--allow-stale] [--scratch dir]');
  let S, cfg;
  try { S = loadSpec(args[0], { paths: 'strict', allowOutside: args.includes('--allow-outside-paths') }); cfg = renderSettings(S, args); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
  ctx.set({ spec: S.file, reelId: path.basename(cfg.scratch) });
  specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
  const out = opt('out');
  if (!out) throw new EngineError('usage', '--out file.mp4 is required');
  const dur = specDuration(S), f0 = Math.round(numberOpt(opt, 'from', 0) * cfg.fps), f1 = Math.round(numberOpt(opt, 'to', dur) * cfg.fps);
  requireFreeSpace(undefined, [path.dirname(path.resolve(out))]);                    // the F5 table lists disk_low for assemble too: the system drive and the drive of the output
  const wins = windowsForRange(windowKeys(S, keyOpts(cfg, mouthPath(S, path.join(OUT_DIR, 'mouth.json')))), f0, f1);
  ctx.set({ windows: { total: wins.length, cached: 0, rendered: 0 } });
  let r;
  try { r = assembleWindows({ scratch: cfg.scratch, wins, f0, f1, fps: cfg.fps, out, exact: args.includes('--exact'), allowStale: args.includes('--allow-stale') }); } catch (e) { throw assembleError(e); }
  console.log(`ASSEMBLED ${r.out}: ${r.w}x${r.h}, ${r.frames} frames = ${r.dur.toFixed(2)} s from windows ${r.windows.join(',')}${r.trimmed ? ' (trimmed)' : ''}, ${(fs.statSync(r.out).size / 1048576).toFixed(1)} MB`);
  if (r.stale.length) { console.log(`WARNING: stale windows used (older content): ${r.stale.join(', ')}`); ctx.warn('stale_windows', `windows from older content were used: ${r.stale.join(', ')}`); }
  if (r.mixedGpu) console.log(`note: windows come from different gpus (${r.gpus.join(', ')})`);
  return { outputs: [fileOutput('video', r.out, r)], windows: { total: wins.length, cached: wins.length, rendered: 0 }, message: `assembled ${r.frames} frames` };
});
