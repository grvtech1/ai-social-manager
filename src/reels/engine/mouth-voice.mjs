// mouth-voice.mjs <spec> [--out file] [--allow-outside-paths]   (v1.3, P1.9, opt-in)
// The voice-driven mouth: the spec's voice file -> lib/mouthvoice.mjs (Stage syllable map mapped to R3's closed/small/wide/oo) -> the same mouth.json format
// as mouth-schedule.mjs (runs [startFrame, len, state], voSha, gate), written to spec.mouth.schedule. Refuses a missing, empty or silent voice (exit 1).
// render.mjs builds it by itself when the spec says presenter.mouthSource "voice" (lib/mouthfile.mjs); this CLI is for a look before a render.
import fs from 'node:fs';
import path from 'node:path';
import { OUT_DIR } from './lib/paths.mjs';
import { sha256File, writeFileAtomic } from './lib/fsx.mjs';
import { loadSpec, specFps, specDuration, mouthPath } from './lib/spec.mjs';
import { outsideReason } from './lib/specpaths.mjs';
import { EngineError } from './lib/result.mjs';
import { readWav, voiceMouthFrames, VOICE_POLICY, runsToJson } from './lib/mouthvoice.mjs';

/** S + voice file -> { json, gate } (same frame count as the Rhubarb schedule: duration * fps + 30) */
export function buildVoiceMouthJson(S, vo) {
  if (!vo || !fs.existsSync(vo)) throw new Error(`voice file not found (spec.mouth.vo / audio.voice): ${vo}`);
  if (fs.statSync(vo).size < 64) throw new Error(`voice file is empty: ${vo}`);
  const fps = specFps(S), nFrames = Math.ceil(specDuration(S) * fps) + 30;
  const { runs, gate } = voiceMouthFrames(readWav(vo), fps, nFrames);
  const json = { version: 1, fps, frames: nFrames, policy: VOICE_POLICY, voSha: sha256File(vo), source: { vo: path.basename(vo), mode: 'voice' }, runs: runsToJson(runs), gate };
  return { json, gate };
}

export function runMouthVoice(a, { outDir = OUT_DIR, log = console.log } = {}) {
  const opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const S = loadSpec(a[0], { paths: 'strict', allowOutside: a.includes('--allow-outside-paths') });
  const vo = S.rel(S.raw.mouth?.vo || S.raw.audio?.voice);
  const out = opt('out') ? path.resolve(opt('out')) : mouthPath(S, path.join(outDir, 'mouth.json'));
  if (!S.allowOutside && ![S.dir, outDir].some((root) => !outsideReason(root, out))) throw new EngineError('spec_path_outside', `the mouth schedule would be written outside the spec folder and the runner out folder: ${out}`);
  const { json, gate } = buildVoiceMouthJson(S, vo);
  if (gate.ok) { fs.mkdirSync(path.dirname(out), { recursive: true }); writeFileAtomic(out, JSON.stringify(json)); log(`voice mouth -> ${out}`); }
  log(JSON.stringify(gate));
  return { out, json, gate };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  try {
    const a = process.argv.slice(2);
    if (!a[0] || a[0].startsWith('--')) { console.error('usage: node mouth-voice.mjs <spec> [--out file] [--allow-outside-paths]'); process.exit(2); }
    const { gate } = runMouthVoice(a);
    if (!gate.ok) { console.error('VOICE MOUTH GATE FAIL (nothing written): ' + gate.errors.join('; ')); process.exit(1); }
    console.log(`voice mouth gate OK: ${gate.runs} runs, shape changes on ${(gate.shapeChangeShare * 100).toFixed(1)}% of frames, open ${(gate.openShare * 100).toFixed(1)}%, max ${gate.maxChangesPerS} changes/s`);
  } catch (e) { console.error('FAIL', e.message); process.exit(1); }
}
