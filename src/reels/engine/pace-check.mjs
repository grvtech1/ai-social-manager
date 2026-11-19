// pace-check.mjs <video.mp4> <spec> [--out qc-v2.json] [--meta reel-meta.json] [--reports reports.json] [--reel-id id] [--date YYYY-MM-DD] [--allow-outside-paths]
// The v1.3 measurements of a FINISHED render (read-only on the video): stage-pace with the fixed R3 boxes (BAR_V2.boxes: face 690,1320,260,280, stage 0,330,1080,870),
// the hook frames of 0-3 s (paper: ink vs the paper colour = hook.py; dark: luma spread), the loop seam (loop.py), Instagram-zone text, loudness.
// Writes qc-v2.json (and reel-meta.json with --meta). The LAST stdout line is RESULT {json}: ok, or qc2_flags (exit 1) when a gate fails OR a measuring tool
// could not measure (a crash is a FAIL, never a PASS). The IG row is a warning only (decision D3). Never renders, never touches the window cache.
import fs from 'node:fs';
import path from 'node:path';
import { PY, MUSE_EVAL, MUSE_DIR } from './lib/paths.mjs';
import { loadSpec, specFps, beatIndexAt, poseSchedule } from './lib/spec.mjs';
import { runMain, EngineError, asEngineError, fileOutput } from './lib/result.mjs';
import { decodeRaw, probeVideo, loudness } from './lib/ff.mjs';
import { writeFileAtomic } from './lib/fsx.mjs';
import { BAR_V2 } from './bar-v2.mjs';
import { W, H, hookFrames, loopSeam, splitFrames, runStagePace, paceRows, igHits, headBox } from './lib/qcv2.mjs';
import { poseTable } from './lib/lint.mjs';
import { lintV2 } from './lib/lint-v2.mjs';
import { metaFromR3 } from './lib/meta.mjs';

export const STAGE_PACE = process.env.REEL_STAGE_PACE || path.join(path.dirname(MUSE_EVAL), 'stage-pace.py');
const VF = `scale=${W}:${H}:flags=area`;

/** run one measure; a thrown error becomes {error} (the row then FAILS) */
function attempt(fn) { try { return fn(); } catch (e) { return { error: e.message || String(e) }; } }

/** everything pace-check measures, as one object (exported for tests: deps can replace the tools) */
export function measure(video, S, { reports = null, deps = {} } = {}) {
  const d = { probe: probeVideo, decode: decodeRaw, stagePace: (v) => runStagePace(v, { py: PY, script: STAGE_PACE }), loud: loudness, ...deps };
  if (!fs.existsSync(video)) throw new EngineError('usage', `video not found: ${video}`);
  const info = attempt(() => d.probe(video));
  if (info.error || !(info.dur > 0)) throw new EngineError('usage', `video cannot be read: ${info.error || 'zero duration'}`);
  const fps = info.fps || specFps(S), beats = S.raw.beats || [];
  const pace = fs.existsSync(STAGE_PACE) || deps.stagePace ? attempt(() => d.stagePace(video)) : { status: 'error', error: `stage-pace.py not found: ${STAGE_PACE} (set REEL_STAGE_PACE)` };
  if (pace.error && !pace.status) pace.status = 'error';
  const hook = attempt(() => {
    const frames = splitFrames(d.decode(video, VF, 'gray', ['-t', String(BAR_V2.hook.frames.secs)]));
    const themes = frames.map((_, i) => { const k = beatIndexAt(beats, i / fps); return k >= 0 ? beats[k].theme : 'paper'; });
    return hookFrames(frames, { fps, themes });
  });
  const loop = attempt(() => {
    const first = splitFrames(d.decode(video, VF, 'gray', ['-t', '0.05']))[0];
    const tail = splitFrames(d.decode(video, VF, 'gray', ['-ss', Math.max(0, info.dur - 0.5).toFixed(3)]));
    if (!first || !tail.length) throw new Error('no frame decoded for the loop seam');
    return loopSeam(first, tail[tail.length - 1]);
  });
  const ig = igHits(S, reports);
  const loud = attempt(() => d.loud(video));
  let derivedFace = null;
  try { const rig = JSON.parse(fs.readFileSync(path.join(MUSE_DIR, 'muse-rig.json'), 'utf8')); derivedFace = headBox(poseSchedule(beats).map((p) => p[1]), rig, poseTable()); } catch { /* info only */ }
  return { info, fps, pace, hook, loop, ig, loudness: loud.error ? null : loud, derivedFace };
}

/** measured object -> gate rows + pass. A row whose tool failed is ok:false with its error. */
export function gateRows(m) {
  const F = BAR_V2.hook.frames, rows = [...paceRows(m.pace)];
  if (m.hook.error) ['hook: frame 0', 'hook: motion', 'hook: never empty'].forEach((name) => rows.push({ name, ok: false, value: 'not measured', bar: '-', error: m.hook.error }));
  else {
    const h = m.hook;
    rows.push({ name: 'hook: frame 0', ok: h.ok.frame0, value: h.theme0 === 'dark' ? `std ${h.std0} (dark)` : `ink ${(h.ink0 * 100).toFixed(1)}%`, bar: h.theme0 === 'dark' ? `std >= ${F.darkStdMin}` : `ink >= ${F.ink0Min * 100}%` });
    rows.push({ name: 'hook: motion', ok: h.ok.motion, value: h.motion_t === null ? 'none in 3 s' : `${h.motion_t} s`, bar: `<= ${F.motionMaxS} s` });
    rows.push({ name: 'hook: never empty', ok: h.ok.never_empty, value: h.empty_frames ? `${h.empty_frames} empty frame(s) from ${h.first_empty_t} s` : `emptiest paper ${(h.ink_min * 100).toFixed(1)}%${h.dark_frames ? `, dark std min ${h.dark_std_min}` : ''}`, bar: `paper ink >= ${F.inkMinMin * 100}%, dark std >= ${F.darkStdMin}` });
  }
  rows.push(m.loop.error ? { name: 'loop seam', ok: false, value: 'not measured', bar: '-', error: m.loop.error } : { name: 'loop seam', ok: m.loop.ok, value: `${m.loop.band} (full ${m.loop.full})`, bar: `band <= ${BAR_V2.loop.seamBandMax}` });
  const ig = m.ig;
  rows.push({ name: 'ig zones (text)', ok: ig.hits === 0 && ig.scene !== null, warnOnly: true,
    value: `${ig.chrome.length ? `engine chrome: ${ig.chrome.map((c) => `${c.name} in ${c.zone}`).join(', ')}` : 'engine chrome clear'}; ${ig.scene === null ? 'scene text not measured (no --reports)' : `scene text hits ${ig.scene.length}`}`, bar: '0 text boxes in the IG zones' });
  const pass = rows.every((x) => x.ok || x.warnOnly);
  return { rows, pass, toolErrors: rows.filter((x) => x.error).length };
}

export function printRows(rows) {
  rows.forEach((x) => console.log(`${x.ok ? 'PASS' : x.warnOnly ? 'WARN' : 'FAIL'}  ${x.name.padEnd(19)} ${x.value}  (bar ${x.bar})${x.error ? `  ERROR: ${x.error}` : ''}`));
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  await runMain('pace-check', async (ctx) => {
    const pos = a.filter((x, i) => !x.startsWith('--') && !(i > 0 && /^--(out|meta|reports|reel-id|date)$/.test(a[i - 1])));
    if (pos.length < 2) throw new EngineError('usage', 'usage: node pace-check.mjs <video.mp4> <spec> [--out qc-v2.json] [--meta reel-meta.json] [--reports reports.json] [--reel-id id] [--date YYYY-MM-DD]');
    const video = path.resolve(pos[0]);
    let S; try { S = loadSpec(pos[1], { allowOutside: a.includes('--allow-outside-paths') }); } catch (e) { throw asEngineError(e, 'spec_invalid'); }
    let reports = null;
    if (opt('reports')) { try { reports = JSON.parse(fs.readFileSync(opt('reports'), 'utf8')); if (!Array.isArray(reports)) throw new Error('must be a list'); } catch (e) { throw new EngineError('usage', `--reports ${opt('reports')}: ${e.message}`); } }
    const m = measure(video, S, { reports });
    const g = gateRows(m);
    console.log(`pace-check: ${path.basename(video)} ${m.info.dur.toFixed(2)} s, ${m.fps} fps; boxes face ${BAR_V2.boxes.face.join(',')} stage ${BAR_V2.boxes.stage.join(',')}${m.derivedFace ? ` (head box from the poses used: ${m.derivedFace.join(',')}, info only)` : ''}`);
    printRows(g.rows);
    if (m.loudness) console.log(`info  loudness ${m.loudness.lufs} LUFS, true peak ${m.loudness.tp} dBFS`);
    const qc = { version: 1, tool: 'pace-check', bar: 'bar-v2', video, spec: S.file, boxes: BAR_V2.boxes, derivedFace: m.derivedFace, info: m.info, pace: m.pace, hook: m.hook, loop: m.loop, ig: m.ig, loudness: m.loudness, ...g };
    const outputs = [];
    const out = path.resolve(opt('out') || path.join(path.dirname(video), `${path.basename(video, path.extname(video))}.qc-v2.json`));
    fs.mkdirSync(path.dirname(out), { recursive: true }); writeFileAtomic(out, JSON.stringify(qc, null, 1)); outputs.push(fileOutput('qc-v2', out));
    if (opt('meta')) {
      const meta = metaFromR3(S, { reelId: opt('reel-id') || path.basename(S.dir), date: opt('date') || new Date().toISOString().slice(0, 10), qc, lintV2: lintV2(S, { mode: 'warn' }) });
      const mf = path.resolve(opt('meta')); fs.mkdirSync(path.dirname(mf), { recursive: true }); writeFileAtomic(mf, JSON.stringify(meta, null, 1)); outputs.push(fileOutput('reel-meta', mf));
    }
    ctx.set({ qc: { pass: g.pass, toolErrors: g.toolErrors, failed: g.rows.filter((x) => !x.ok && !x.warnOnly).map((x) => x.name) }, outputs });
    if (!g.pass) throw new EngineError('qc2_flags', `${g.rows.filter((x) => !x.ok && !x.warnOnly).length} v2 gate(s) failed${g.toolErrors ? ` (${g.toolErrors} could not be measured)` : ''}`, { outputs });
    return { message: 'QC V2 OK' };
  });
}
