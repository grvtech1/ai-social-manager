// mux.mjs <video.mp4> <spec> --out final.mp4 [--from s] [--finalize] [--no-eval]
// Adds the existing audio mix (spec.audio.mix, NOT remixed: only trimmed to [from, to]) to the picture with -c:v copy, then reports
// LUFS / true peak (ffmpeg ebur128) and runs tools/qc/muse-eval.py --vo none on the result. A full-length mux must land -14 +/- 1 LUFS, TP <= -1.5.
// --finalize: when the mix is off the bar, a 2-pass linear loudnorm (I=-14, TP=-1.5) is applied to the AUDIO ONLY (the mix file is never changed).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG, PY, MUSE_EVAL } from './lib/paths.mjs';
import { loadSpec, specDuration } from './lib/spec.mjs';
import { loudness, probeVideo } from './lib/ff.mjs';
import { BAR } from './bar.mjs';
import { renameRetry, fsyncFile, sha256File, crashPoint } from './lib/fsx.mjs';
import { EngineError } from './lib/result.mjs';

function finalizeFilter(mix, from, dur) {
  const base = `loudnorm=I=${BAR.lufs}:TP=${BAR.tpMax}:LRA=11`;
  const p1 = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(dur), '-i', mix, '-af', base + ':print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
  const j = JSON.parse(p1.stderr.slice(p1.stderr.lastIndexOf('{'), p1.stderr.lastIndexOf('}') + 1));
  const af = `${base}:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
  console.log(`finalize: audio ${j.input_i} LUFS / ${j.input_tp} dBFS -> loudnorm ${BAR.lufs} / ${BAR.tpMax}`);
  return ['-af', af];
}
const a = process.argv.slice(2), opt = (k, d = null) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
(async () => {
  const video = a[0], S = loadSpec(a[1]), out = opt('out');
  if (!video || !out) throw new Error('usage: mux.mjs <video.mp4> <spec> --out final.mp4 [--from s] [--to s]');
  const mix = S.rel(S.raw.audio?.mix);
  if (!mix || !fs.existsSync(mix)) throw new Error(`mix not found (spec.audio.mix): ${mix}`);
  const from = parseFloat(opt('from', '0')), vdur = probeVideo(video).dur, full = from === 0 && Math.abs(vdur - specDuration(S)) < 0.1;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  let audioIn = mix, afArgs = [];
  if (a.includes('--finalize')) afArgs = finalizeFilter(mix, from, vdur);
  const outAbs = path.resolve(out), part = outAbs.replace(/\.mp4$/i, '') + '.part.mp4';        // written as <out>.part.mp4, renamed last: a kill never leaves a half final (R3 phase 0, F7)
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, '-ss', String(from), '-t', String(vdur), '-i', audioIn, ...afArgs, '-map', '0:v', '-map', '1:a',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', part], { encoding: 'utf8' });
  if (r.status !== 0) { fs.rmSync(part, { force: true }); throw new EngineError('mux_failed', 'mux failed: ' + r.stderr); }
  fsyncFile(part);
  crashPoint('mux-before-rename');
  try { renameRetry(part, outAbs); } catch (e) { fs.rmSync(part, { force: true }); throw e; }
  console.log(`mux output: bytes=${fs.statSync(outAbs).size} sha256=${sha256File(outAbs)}`);
  const l = loudness(out), mixL = loudness(mix);
  const ok = Math.abs(l.lufs - BAR.lufs) <= BAR.lufsTol && l.tp <= BAR.tpMax;
  console.log(`muxed ${out}: ${probeVideo(out).dur.toFixed(2)} s, ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
  console.log(`loudness ${l.lufs} LUFS, true peak ${l.tp} dBFS (bar ${BAR.lufs} +/- ${BAR.lufsTol}, TP <= ${BAR.tpMax}): ${full ? (ok ? 'OK' : 'FAIL') : 'excerpt, informational only'}; whole mix.wav = ${mixL.lufs} LUFS / ${mixL.tp} dBFS`);
  if (!a.includes('--no-eval')) {
    const e = spawnSync(PY, ['-I', MUSE_EVAL, path.resolve(out), String(from), '--vo', 'none', '--out', path.join(path.dirname(path.resolve(out)), 'muse-eval')], { encoding: 'utf8' });
    console.log((e.stdout || '').split('\n').filter((x) => !/^(luma|sheet|crop)/.test(x)).join('\n').trim());
    if (e.status !== 0) console.error('muse-eval exit', e.status, (e.stderr || '').slice(0, 300));
  }
  if (full && !ok) process.exit(1);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
