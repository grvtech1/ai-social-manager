// mouth-schedule.mjs <spec> [--out file] [--cues cues.json] [--rerun] [--guard] [--allow-outside-paths]
// v1.3: --guard (or spec lint.profile "v2") adds the mouth guard of lib/mouth.mjs (empty / wrong cue file, closed mouth while he talks) to the gate.
// Rhubarb cues of the spec's voice file -> 3-state mouth schedule (runner/out/mouth.json by default) -> gate. Exit 1 if the gate fails.
// The cues of a voice are kept in <out folder>/rhubarb-cues-<first 12 hex of the voice's sha256>.json: a cue list is never used for another voice (fix round 1, Opus M2). The spec is
// loaded STRICTLY and the schedule is written only inside the spec folder or the runner out folder (unless --allow-outside-paths). An explicit --cues file is used as given, but then
// the schedule is not stamped with the voice's voSha (nobody checked that the cues belong to this voice).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { OUT_DIR, RHUBARB } from './lib/paths.mjs';
import { sha256File, writeFileAtomic } from './lib/fsx.mjs';
import { loadSpec, specFps, specDuration, mouthPath, readJson } from './lib/spec.mjs';
import { outsideReason } from './lib/specpaths.mjs';
import { EngineError } from './lib/result.mjs';
import { envelope, toolMissing } from './lib/ff.mjs';
import { buildRuns, runsToFrames, runsToJson, gateFrames, makeStressed } from './lib/mouth.mjs';

export function buildMouthJson(S, { cues, vo, stamp = true, guard = false }) {
  const fps = specFps(S), nFrames = Math.ceil(specDuration(S) * fps) + 30;
  const env = envelope(vo);
  const stressed = makeStressed(S.timeline?.caps, env);
  const runs = buildRuns(cues, { fps, nFrames, stressed });
  const frames = runsToFrames(runs);
  const gate = gateFrames(frames, { fps, cues, ...(guard ? { guard: { env } } : {}) });     // v1.3 guard: only with --guard or lint.profile "v2"
  const json = { version: 1, fps, frames: nFrames, policy: 'MOUTH-POLICY-r7: closed/small/wide + oo on a real F cue; hold >= 4 frames; <= 6 changes/s',
    voSha: stamp ? sha256File(vo) : undefined,      // R3 phase 0 (F7): the voice CONTENT this schedule was made from; render re-runs Rhubarb only when it changes (not set for cues nobody matched to the voice)
    source: { vo: path.basename(vo), cues: cues.length }, runs: runsToJson(runs), gate };
  return { json, gate, frames };
}

function runRhubarb(vo, cuesFile) {
  const r = spawnSync(RHUBARB, ['-r', 'phonetic', '-f', 'json', '-o', cuesFile, '--quiet', vo], { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') throw toolMissing(RHUBARB, 'rhubarb', 'REEL_RHUBARB');
  if (r.status !== 0) throw new Error(`rhubarb failed (${r.status}): ${(r.stderr || r.error || '').toString().slice(0, 300)}`);
}

/** the cues file of ONE voice: named by the sha256 of the voice file, so the cues of one reel can never be taken for another reel's */
export const cuesFileFor = (outDir, vo) => path.join(outDir, `rhubarb-cues-${sha256File(vo).slice(0, 12)}.json`);

const cuesOf = (file) => { try { const c = readJson(file).mouthCues; return Array.isArray(c) ? c : null; } catch { return null; } };

/** run(vo, cuesFile) writes the cues json; the default runs Rhubarb (tests pass a counter). The cues file is written whole (temp file, then atomic rename) and reused only when it is readable. */
export function rhubarbCues(vo, cuesFile, rerun = false, run = runRhubarb) {
  if (rerun || !cuesOf(cuesFile)) {
    fs.mkdirSync(path.dirname(cuesFile), { recursive: true });
    const tmp = `${cuesFile}.${process.pid}.run`;
    try { run(vo, tmp); writeFileAtomic(cuesFile, fs.readFileSync(tmp)); } finally { fs.rmSync(tmp, { force: true }); }
  }
  return cuesOf(cuesFile) ?? readJson(cuesFile).mouthCues;
}

/** the whole job of the CLI, callable from tests: opts { run (Rhubarb stand-in), outDir, log } -> { out, json, gate } */
export function runMouthSchedule(a, { run, outDir = OUT_DIR, log = console.log } = {}) {
  const opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const S = loadSpec(a[0], { paths: 'strict', allowOutside: a.includes('--allow-outside-paths') });
  const vo = S.rel(S.raw.mouth?.vo || S.raw.audio?.voice);
  if (!vo || !fs.existsSync(vo)) throw new Error(`voice file not found (spec.mouth.vo / audio.voice): ${vo}`);
  const out = opt('out') ? path.resolve(opt('out')) : mouthPath(S, path.join(outDir, 'mouth.json'));
  if (!S.allowOutside && ![S.dir, outDir].some((root) => !outsideReason(root, out))) throw new EngineError('spec_path_outside', `the mouth schedule would be written outside the spec folder and the runner out folder: ${out} (--allow-outside-paths overrides)`);
  const given = opt('cues');
  const cues = rhubarbCues(vo, given ? path.resolve(given) : cuesFileFor(outDir, vo), a.includes('--rerun'), run);
  const { json, gate } = buildMouthJson(S, { cues, vo, stamp: !given, guard: a.includes('--guard') || S.raw.lint?.profile === 'v2' });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  writeFileAtomic(out, JSON.stringify(json));
  log(`mouth schedule -> ${out}`);
  log(JSON.stringify(gate));
  return { out, json, gate };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  try {
    const { gate } = runMouthSchedule(process.argv.slice(2));
    if (!gate.ok) { console.error('MOUTH GATE FAIL: ' + gate.errors.join('; ')); process.exit(1); }
    console.log(`mouth gate OK: ${gate.runs} runs, min hold ${gate.minRunS} s, max ${gate.maxChangesPerS} changes/s`);
  } catch (e) { console.error('FAIL', e.message); process.exit(1); }
}
