// mouthfile.mjs - ensureMouth: make sure the spec's mouth schedule exists and is current (moved out of render.mjs in the p0 freeze).
// opts: { outDir (default OUT_DIR: fallback mouth.json + the per-voice rhubarb-cues-<voSha12>.json), stateDir (default STATE_DIR: the sidecars of adopted legacy files), log (default console.log),
//         rhubarb (default: the real Rhubarb; tests pass a counter) }.
// R3 phase 0 (F7), the mouth rule - Rhubarb re-runs ONLY when
//   1. there is no mouth file, or it cannot be read, or
//   2. it is the closed-mouth placeholder of new-reel (policy "scaffold...") and the voice file now exists, or
//   3. the voice CONTENT changed: the file's stored voSha differs from the sha256 of the voice. File times decide nothing.
// A LEGACY file (v1.1, no voSha) is accepted as current and NEVER rewritten (the live out/mouth.json is shared): the sha256 of the voice and of the file are recorded
// in <stateDir>/mouth-src/<sha1(path)>.json and one WARN is printed. Later runs compare the voice with that record; a legacy file that was replaced since is adopted again.
// The Rhubarb cues are kept per voice, in rhubarb-cues-<first 12 hex of the voice's sha256>.json: a file made for another voice has another name and is never read (fix round 1,
// Opus M2); the shared rhubarb-cues.json of earlier versions is never read or written. Rhubarb runs when the per-voice file is missing or unreadable.
// mouthReason(S, opts) = the same decision without building anything (render uses it to take the render lock BEFORE a rebuild, so two queued renders cannot race on the out folder).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OUT_DIR, STATE_DIR } from './paths.mjs';
import { mouthPath } from './spec.mjs';
import { buildMouthJson, rhubarbCues, cuesFileFor } from '../mouth-schedule.mjs';
import { sha256File, writeFileAtomic } from './fsx.mjs';

/** null when the existing mouth file is current for the voice, else why it is not */
function staleReason(file, voFile, stateDir, log) {
  let m; try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'unreadable mouth schedule'; }
  if (String(m.policy || '').startsWith('scaffold')) return 'the schedule is the closed-mouth placeholder of new-reel and the voice now exists';
  const voSha = sha256File(voFile);
  if (m.voSha) return m.voSha === voSha ? null : 'the voice content changed since the mouth schedule was made';
  const abs = path.resolve(file), mouthSha = sha256File(file);
  const side = path.join(stateDir, 'mouth-src', crypto.createHash('sha1').update(process.platform === 'win32' ? abs.toLowerCase() : abs).digest('hex') + '.json');
  let rec = null; try { rec = JSON.parse(fs.readFileSync(side, 'utf8')); } catch { /* not adopted yet */ }
  if (rec?.mouthSha === mouthSha) return rec.voSha === voSha ? null : 'the voice content changed since this legacy mouth schedule was adopted';
  fs.mkdirSync(path.dirname(side), { recursive: true });
  writeFileAtomic(side, JSON.stringify({ file: abs, voSha, mouthSha, at: new Date().toISOString() }));
  log(`WARN legacy mouth schedule without voSha accepted as current for the voice as it is now (not rewritten): ${file}. To rebuild it from the voice run: node mouth-schedule.mjs <spec> --rerun`);
  return null;
}

/** why the mouth schedule of S must be (re)built, or null when it is current (a legacy file is adopted here: sidecar + one WARN, never rewritten). Builds nothing. */
export function mouthReason(S, { outDir = OUT_DIR, stateDir = STATE_DIR, log = console.log } = {}) {
  const file = mouthPath(S, path.join(outDir, 'mouth.json'));
  const voPath = S.raw.mouth?.vo || S.raw.audio?.voice, voFile = voPath ? S.rel(voPath) : null;
  if (!fs.existsSync(file)) return 'no mouth schedule yet';
  return voFile && fs.existsSync(voFile) ? staleReason(file, voFile, stateDir, log) : null;
}

export function ensureMouth(S, { outDir = OUT_DIR, stateDir = STATE_DIR, log = console.log, rhubarb } = {}) {
  const file = mouthPath(S, path.join(outDir, 'mouth.json'));
  const why = mouthReason(S, { outDir, stateDir, log });
  if (why) {
    log(`${why}: running rhubarb + collapse ->`, file);
    const vo = S.rel(S.raw.mouth?.vo || S.raw.audio?.voice);
    const { json, gate } = buildMouthJson(S, { cues: rhubarbCues(vo, cuesFileFor(outDir, vo), false, rhubarb), vo });
    if (!gate.ok) throw new Error('mouth gate failed: ' + gate.errors.join('; '));
    fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, JSON.stringify(json));
  }
  return file;
}
