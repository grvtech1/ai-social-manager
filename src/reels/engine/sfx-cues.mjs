// sfx-cues.mjs <spec> <audio_spec.json> [--audio-reel path/to/audio_reel.py] [--dry-run] [--allow-outside-paths]   (v1.3, P1.8)
// Writes (merges) the cue list of an R3 reel into the audio_spec.json that reels/engine/audio_reel.py reads: one soft SFX per stage event, structure cues
// (sting, risers on chapter flips, hushes before reveal beats) and the Stage mix profile (music -24 dB, duck 9 dB, SFX +6 dB, varied) unless the file
// already sets those keys. It does NOT mix: run audio_reel.py, then mux.mjs --finalize, as before. Exit 0 ok, 1 an unknown FX name / bad input, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from './lib/paths.mjs';
import { loadSpec } from './lib/spec.mjs';
import { fxNames, specEvents, structureCues, toCues, cueEntries, mergeSpec, coverage } from './lib/sfxcues.mjs';

export const AUDIO_REEL = process.env.REEL_AUDIO_REEL || path.join(WORK, 'reels', 'engine', 'audio_reel.py');

export function runSfxCues(a, { log = console.log } = {}) {
  const opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const pos = a.filter((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1] === '--audio-reel'));
  const S = loadSpec(pos[0], { allowOutside: a.includes('--allow-outside-paths') });
  const specFile = path.resolve(pos[1]);
  const names = fxNames(opt('audio-reel') || AUDIO_REEL);
  const events = specEvents(S), st = structureCues(S);
  const cues = toCues([...events, ...st.cues], { names });
  let old = {};
  if (fs.existsSync(specFile)) { try { old = JSON.parse(fs.readFileSync(specFile, 'utf8')); } catch (e) { throw new Error(`${specFile}: not valid JSON (${e.message})`); } }
  const merged = mergeSpec(old, cueEntries(cues), st.hushes);
  const cov = coverage(events, cues);
  log(`sfx-cues: ${events.length} stage events -> ${cues.length} cues (stings ${cues.filter((c) => c.sfx === 'sting').length}, risers ${cues.filter((c) => c.sfx === 'riser_short').length}), ${st.hushes.length} hush(es), ${(cov * 100).toFixed(0)}% of stage events have a hit; profile music ${merged.music_db} dB duck ${merged.duck_db} dB sfx +${merged.sfx_gain_db} dB`);
  if (!a.includes('--dry-run')) { fs.mkdirSync(path.dirname(specFile), { recursive: true }); fs.writeFileSync(specFile, JSON.stringify(merged, null, 2)); log(`written: ${specFile}`); }
  return { merged, cues, events, coverage: cov };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2);
  if (a.filter((x) => !x.startsWith('--')).length < 2) { console.error('usage: node sfx-cues.mjs <spec> <audio_spec.json> [--audio-reel audio_reel.py] [--dry-run]'); process.exit(2); }
  try { runSfxCues(a); } catch (e) { console.error('FAIL', e.message); process.exit(1); }
}
