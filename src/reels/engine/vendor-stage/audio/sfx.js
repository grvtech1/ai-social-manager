// audio/sfx.js - turn the stage's SFX events (report.json audioEvents) into reels/engine/audio_reel.py cue entries
// (["t:<s>", fxName, levelDb, offsetS]) and merge them into <reel>/audio/audio_spec.json. Node only.
//   node reels/_stage/audio/sfx.js <report.json> <audio_spec.json> [--sections '{"c1":"hook"}']
// Existing spec keys (sections, stops, music_db) are kept; "cues" is rebuilt as engine cues + spec.extra_cues.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultSections } from '../core/timeline.js';

const AUDIO_REEL = process.env.REEL_AUDIO_REEL || '';          // snapshot edit: this was a fixed path on one PC; REEL_AUDIO_REEL is the name sfx-cues.mjs reads
const BEDS = new Set(['typing', 'riser', 'riser_short', 'swell', 'scan', 'engine', 'sting']);

// FX names straight from audio_reel.py's FX dict, so a renamed effect fails here, not silently in the mix
export function fxNames(file = AUDIO_REEL) {
  const src = fs.readFileSync(file, 'utf8');
  const block = src.slice(src.indexOf('FX = {'), src.indexOf('}\nBEDS'));
  return new Set([...block.matchAll(/'([a-z_]+)':\s*lambda/g)].map((m) => m[1]));
}

// every stage event makes a sound (DEEP-ANALYSIS change 6): events a move left silent get a soft default by kind;
// 'type' ticks sit under the typing bed, so they stay silent
const DEFAULT_SFX = { row: 'click', tile: 'click', box: 'pop', filled: 'pop', step: 'click', crowd: 'pop', label: 'pop', line: 'click' };
export function withDefaults(events) {
  return events.map((e) => (e.sfx || !e.stage || e.kind === 'type' ? e : { ...e, sfx: DEFAULT_SFX[e.kind] || 'click', lvl: e.lvl ?? -16 }));
}

// the engine mix profile (opt-in keys read by reels/engine/audio_reel.py; old specs without them mix as before):
// music bed at -24 dB under the voice with a 9 dB duck, SFX +6 dB
export const STAGE_PROFILE = Object.freeze({ profile: 'stage', music_db: -24, duck_db: 9, sfx_gain_db: 6, sfx_vary: true });

// Sound 2.0 (P2.5): the sonic logo sting at the hook and on the CTA, a short riser that ends on every chapter flip,
// and a 0.3 s hush (music + SFX dip, never the voice) before every shot flagged reveal:true
export const HUSH_D = 0.3;
export function structureCues(report) {
  const shots = report.shots || [];
  const cues = [{ t: 0.05, sfx: 'sting', lvl: -10, stage: true, kind: 'sting-hook' }];
  for (const s of shots) {
    if (s.enter === 'wipe') cues.push({ t: Math.max(0, s.t0 - 0.42), sfx: 'riser_short', lvl: -16, stage: true, kind: 'riser' });
    if (s.move === 'cta') cues.push({ t: s.t0 + (s.delay || 0) + 0.05, sfx: 'sting', lvl: -8, stage: true, kind: 'sting-cta' });
  }
  const hushes = shots.filter((s) => s.reveal).map((s) => [+s.t0.toFixed(3), HUSH_D]);
  return { cues, hushes };
}

// events -> cues: valid names only, hits closer than minGap collapse to the louder one, at most maxPerSec hits/s
export function toCues(events, { names = fxNames(), minGap = 0.09, maxPerSec = 6 } = {}) {
  const withSfx = withDefaults(events).filter((e) => e.sfx).sort((a, b) => a.t - b.t);
  const bad = withSfx.filter((e) => !names.has(e.sfx));
  if (bad.length) throw new Error(`unknown FX name(s): ${[...new Set(bad.map((e) => e.sfx))].join(', ')}`);
  const out = [];
  for (const e of withSfx) {
    const lvl = e.lvl ?? -14;
    const prev = out[out.length - 1];
    if (prev && !BEDS.has(e.sfx) && !BEDS.has(prev.sfx) && e.t - prev.t < minGap) {
      if (lvl > prev.lvl) out[out.length - 1] = { t: e.t, sfx: e.sfx, lvl };
      continue;
    }
    const inSec = out.filter((c) => !BEDS.has(c.sfx) && e.t - c.t < 1 && e.t >= c.t).length;
    if (!BEDS.has(e.sfx) && inSec >= maxPerSec) continue;
    out.push({ t: e.t, sfx: e.sfx, lvl });
  }
  return out.map((c) => [`t:${c.t.toFixed(3)}`, c.sfx, c.lvl, 0]);
}

// existing keys win over the profile (a reel can set its own music_db), so re-running never undoes a manual choice
export function mergeSpec(spec, cues, sections, hushes = []) {
  return { ...STAGE_PROFILE, ...spec, sections: sections || spec.sections || {}, cues: [...cues, ...(spec.extra_cues || [])], hushes };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [reportPath, specPath] = process.argv.slice(2);
  if (!reportPath || !specPath) { console.error('usage: node audio/sfx.js <report.json> <audio_spec.json> [--sections json]'); process.exit(1); }
  const i = process.argv.indexOf('--sections');
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const old = fs.existsSync(specPath) ? JSON.parse(fs.readFileSync(specPath, 'utf8')) : {};
  // a spec without sections gets one music section per chapter clip (stage/timeline.json clips c1..cN)
  const sections = i > 0 ? JSON.parse(process.argv[i + 1]) : old.sections ? null : defaultSections(report);
  const st = structureCues(report);
  const cues = toCues([...(report.events || []), ...st.cues]);
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(specPath, JSON.stringify(mergeSpec(old, cues, sections, st.hushes), null, 2));
  console.log(`audio_spec: ${cues.length} engine cues (stings ${st.cues.filter((c) => c.sfx === 'sting').length}, risers ${st.cues.filter((c) => c.sfx === 'riser_short').length}), ${st.hushes.length} hush(es) -> ${specPath}`);
}
