// preview.mjs <spec> [--range a:b] [--audio file.wav [--audio-mode full|pretrimmed]] [--run-dir d] [--preview] [--seg 8] [--gate on|warn|off] [--gpu auto|swiftshader|d3d11]
//                    [--no-lint] [--lock-wait min] [--no-fx-lock] [--scratch dir] [--reel-id id] [--crf n] [--preset p] [--motion off] [--shot png|jpeg] [--allow-outside-paths]
// An exact range preview (Slice 1A, B1): picture, audio and the display clock all start at the range start.
//   1 the range is resolved to whole frames [f0, f1) (lib/range.mjs, the Stage Slice 0 contract) and every request is checked: nothing starts before that
//   2 render.mjs --windows-only fills the window cache for the windows the range touches (cached windows are reused, see the README "v1.1")
//   3 the windows are stitched and cut to exactly f1 - f0 frames, first frame = frame f0, pts from 0 (lib/assemble.mjs exact)
//   4 the audio (--audio, else spec audio.mix, else spec audio.voice, else none = no audio stream) is cut to f0/fps..f1/fps (mode full) or taken as it is
//     (mode pretrimmed), padded, and muxed with the picture stream-copied
// Writes only into its run folder (default <scratch>/<reel id>/runs/range/: preview.mp4 + preview-video.mp4), never into make/ or the window cache;
// one writer per run folder (<dir>/.lock). No loudness finalize, muse-eval, qc2 or review: a preview is for looking, make.mjs makes the final. Ends with
// the RESULT line (tool "preview", exit codes from the render column of lib/result.mjs): ok | usage | spec_invalid | disk_low | engine_busy (render lock or
// run folder) | the render child's code (lint_failed 4, gate_failed 5, ...) | assemble_* | mux_failed | tool_missing.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSpec, specDuration, mouthPath } from './lib/spec.mjs';
import { windowKeys, windowsForRange } from './lib/segkey.mjs';
import { renderSettings, keyOpts, makeOpt } from './lib/settings.mjs';
import { assembleWindows } from './lib/assemble.mjs';
import { OUT_DIR, requireFreeSpace } from './lib/paths.mjs';
import { resolveRange, snapDur } from './lib/range.mjs';
import { previewPaths, previewAudio, muxPreview, lockRunDir } from './lib/preview.mjs';
import { runMain, EngineError, asEngineError, assembleError, specWarnings, fileOutput, parseResult } from './lib/result.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), opt = makeOpt(args);

/** the value of --k, null when the flag is absent; a flag that is the last token or is followed by another flag is a usage error, never a default */
function strictValue(k) {
  if (!args.includes('--' + k)) return null;
  const v = opt(k);
  if (v === undefined || v.startsWith('--')) throw new EngineError('usage', `--${k} needs a value`);
  return v;
}

/** render.mjs --windows-only for the range, its output teed -> its RESULT (or a stand-in when it left none) */
function renderWindows(argv) {
  return new Promise((resolve) => {
    let so = '';
    const c = spawn(process.execPath, [path.join(HERE, 'render.mjs'), ...argv], { cwd: HERE });
    c.stdout.on('data', (d) => { so += d; process.stdout.write(d); }); c.stderr.on('data', (d) => process.stderr.write(d));
    c.on('error', (e) => resolve({ ok: false, code: 'render_failed', message: `could not start render.mjs: ${e.message}` }));
    c.on('close', (code) => resolve(parseResult(so) ?? { ok: code === 0, code: code === 0 ? 'ok' : 'render_failed', message: `render.mjs exited ${code} without a RESULT line` }));
  });
}

await runMain('preview', async (ctx) => {
  if (!args[0] || args[0].startsWith('--')) throw new EngineError('usage', 'usage: node preview.mjs <spec> [--range a:b] [--audio file.wav [--audio-mode full|pretrimmed]] [--run-dir d] [--preview]');
  const given = Object.fromEntries(['range', 'audio', 'audio-mode', 'run-dir'].map((k) => [k, strictValue(k)]));
  let S, cfg;
  try { S = loadSpec(args[0], { paths: 'strict', allowOutside: args.includes('--allow-outside-paths') }); cfg = renderSettings(S, args); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
  ctx.set({ spec: S.file, reelId: path.basename(cfg.scratch) });
  specWarnings(S).forEach((w) => ctx.warn(w.code, w.msg));
  let range;
  try { range = resolveRange(given.range ?? undefined, { dur: snapDur(specDuration(S), cfg.fps), fps: cfg.fps }); } catch (e) { throw new EngineError('usage', e.message); }
  const audio = previewAudio(S, { audio: given.audio, mode: given['audio-mode'] });
  const paths = previewPaths({ scratch: cfg.scratch, runDir: given['run-dir'] });
  const rangeInfo = { ...range, fps: cfg.fps };
  ctx.set({ range: rangeInfo, audio: audio ? { mode: audio.mode, file: audio.file } : { mode: 'none', file: null } });
  const release = lockRunDir(paths.dir);                 // makes + probes the run folder before any render: one writer per folder
  try { return await previewRange(ctx, S, cfg, range, audio, paths); } finally { release(); }
});

async function previewRange(ctx, S, cfg, range, audio, paths) {
  requireFreeSpace(undefined, [cfg.scratchBase, paths.dir]);

  // 2 the windows: the same key flags as make.mjs hands its children, so the cache is shared with make / render / assemble
  const val = (ks) => ks.flatMap((k) => (opt(k) !== null ? ['--' + k, opt(k)] : []));
  const flags = (ks) => ks.filter((k) => args.includes(k));
  const child = await renderWindows([path.resolve(args[0]), '--windows-only', '--from', String(range.start), '--to', String(range.end), '--scratch', cfg.scratchBase,
    ...val(['seg', 'crf', 'preset', 'motion', 'shot', 'reel-id', 'gate', 'gpu', 'lock-wait']), ...flags(['--preview', '--no-lint', '--no-fx-lock', '--allow-outside-paths'])]);
  ctx.set({ windows: child.windows, gpu: child.gpu, lock: child.lock });
  if (!child.ok) throw new EngineError(child.code || 'render_failed', child.message || 'render failed', { stage: 'render', child });

  // 3 + 4 the exact picture, then the audio on the same clock
  const wins = windowsForRange(windowKeys(S, keyOpts(cfg, mouthPath(S, path.join(OUT_DIR, 'mouth.json')))), range.f0, range.f1);
  try { assembleWindows({ scratch: cfg.scratch, wins, f0: range.f0, f1: range.f1, fps: cfg.fps, out: paths.video, exact: true }); } catch (e) { throw assembleError(e); }
  const r = muxPreview({ video: paths.video, audio, range, out: paths.mp4 });
  console.log(`PREVIEW ${r.out}: frames ${range.f0}..${range.f1 - 1} (${range.start.toFixed(3)}-${range.end.toFixed(3)} s, ${r.frames} frames at ${cfg.fps} fps), audio ${audio ? `${audio.mode} ${audio.file}` : 'none'}`);
  return { outputs: [fileOutput('preview', r.out, r)], message: `preview of ${range.start}-${range.end} s, ${r.frames} frames` };
}
