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
import { mouthPath, specFps, specDuration } from './spec.mjs';
import { isShotSpec } from './shot-profile.mjs';
import { buildMouthJson, rhubarbCues, cuesFileFor } from '../mouth-schedule.mjs';
import { buildVoiceMouthJson } from '../mouth-voice.mjs';
import { VOICE_POLICY } from './mouthvoice.mjs';
import { sha256File, writeFileAtomic } from './fsx.mjs';

/** v1.3 opt-in: spec presenter.mouthSource "voice" builds the mouth from the voice level (mouth-voice.mjs) instead of Rhubarb */
export const voiceMouth = (S) => S.raw.presenter?.mouthSource === 'voice';
const isVoicePolicy = (m) => String(m.policy || '').startsWith('voice-');

/** null when the existing mouth file is current for the voice, else why it is not */
function staleReason(file, voFile, stateDir, log, voice = false) {
  let m; try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'unreadable mouth schedule'; }
  if (String(m.policy || '').startsWith('scaffold')) return 'the schedule is the closed-mouth placeholder of new-reel and the voice now exists';
  if (voice && !isVoicePolicy(m)) return 'the spec asks for the voice-driven mouth (presenter.mouthSource "voice")';
  if (!voice && isVoicePolicy(m)) return 'the schedule is a voice-driven mouth but the spec no longer asks for it';
  if (voice && m.policy !== VOICE_POLICY) return `the voice mouth policy changed (${String(m.policy).split(':')[0]} -> ${VOICE_POLICY.split(':')[0]})`;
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
  const hasVoice = !!voFile && fs.existsSync(voFile);
  return fpsReason(file, specFps(S), hasVoice) ?? (hasVoice ? staleReason(file, voFile, stateDir, log, voiceMouth(S)) : null);
}

/** v1.3b (60 fps): the page reads the schedule by frame index at the SPEC fps, so a schedule made at another fps would play too fast or too slow.
 *  An engine-made schedule (voSha) or the new-reel placeholder is rebuilt; anything else (a legacy file other specs may share, or no voice) is refused with the fix. */
function fpsReason(file, fps, hasVoice) {
  let m; try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }        // unreadable: staleReason reports it
  if (typeof m.fps !== 'number' || m.fps === fps) return null;
  const why = `the mouth schedule was made at ${m.fps} fps, the spec renders at ${fps} fps`;
  if (hasVoice && (m.voSha || String(m.policy || '').startsWith('scaffold'))) return why;
  throw new Error(`${why}: ${file} is not rebuilt automatically (${hasVoice ? 'a legacy schedule that other specs may share' : 'the spec names no voice file'}). `
    + 'Fix: point mouth.schedule at a new file name (and mouth.vo at the voice), then run node mouth-schedule.mjs <spec>');
}

export function ensureMouth(S, { outDir = OUT_DIR, stateDir = STATE_DIR, log = console.log, rhubarb } = {}) {
  const file = mouthPath(S, path.join(outDir, 'mouth.json'));
  const why = mouthReason(S, { outDir, stateDir, log });
  if (why) {
    const voPath = S.raw.mouth?.vo || S.raw.audio?.voice;
    if (!voPath && !isShotSpec(S.raw)) throw new Error(`${why}: the spec names no voice (mouth.vo or audio.voice), so there is nothing to build its mouth schedule from. Fix: name the voice file`);
    if (!voPath) {                                                  // no voice named, and a 3D shot (the only spec that may have none): a closed mouth, as new-reel writes it; "scaffold" = rebuilt once a voice exists
      const fps = specFps(S), frames = Math.round(specDuration(S) * fps);
      log(`${why}: the spec names no voice, writing a closed mouth ->`, file);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomic(file, JSON.stringify({ version: 1, fps, frames, policy: 'scaffold: closed (no voice)', runs: [[0, frames, 0]], gate: { ok: true } }));
      return file;
    }
    log(`${why}: running rhubarb + collapse ->`, file);
    const vo = S.rel(voPath);
    const { json, gate } = voiceMouth(S) ? buildVoiceMouthJson(S, vo) : buildMouthJson(S, { cues: rhubarbCues(vo, cuesFileFor(outDir, vo), false, rhubarb), vo });
    if (!gate.ok) throw new Error('mouth gate failed: ' + gate.errors.join('; '));
    fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, JSON.stringify(json));
  }
  return file;
}
