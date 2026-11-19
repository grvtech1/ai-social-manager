// sfxcues.mjs - Sound 2.0 bridge (P1.8): an R3 spec -> cue entries for reels/engine/audio_reel.py (["t:<s>", fxName, levelDb, offsetS]) with the Stage
// mix profile. Ported from Stage audio/sfx.js (snapshot vendor-stage/, 18 Nov 2026): toCues (valid names only, hits closer than 0.09 s collapse to the
// louder one, at most 6 hits per second, beds exempt) and mergeSpec (existing audio_spec keys win over the profile). Pure except fxNames (reads the file).
// Events of an R3 spec: every beat cut (b.a > 0), every listed sub-event (beat.events), every tracker landing, every chip that pops at `at`.
// Structure: a sting at 0.05 s and on the CTA (first beat with cta: true, else chapter "cta"), a riser_short that ENDS on every chapter flip, and a
// 0.3 s hush (music + SFX only) before every beat flagged reveal: true.
import fs from 'node:fs';
import { BAR_V2 } from '../bar-v2.mjs';
import { resolveSlots } from './spec.mjs';

const X = BAR_V2.sfx;
export const BEDS = new Set(['typing', 'riser', 'riser_short', 'swell', 'scan', 'engine', 'sting']);
export const DEFAULT_SFX = Object.freeze({ beat: 'whoosh', event: 'click', slot: 'pop', chip: 'pop' });

/** FX names straight from audio_reel.py's FX dict, so a renamed effect fails here, not silently in the mix */
export function fxNames(file) {
  const src = fs.readFileSync(file, 'utf8');
  const a = src.indexOf('FX = {'), b = src.search(/\}\r?\nBEDS/);           // CRLF or LF
  if (a < 0 || b < 0) throw new Error(`${file}: FX table not found (expected "FX = {" ... "}\\nBEDS")`);
  const names = new Set([...src.slice(a, b).matchAll(/'([a-z_]+)':\s*lambda/g)].map((m) => m[1]));
  if (!names.size) throw new Error(`${file}: FX table is empty`);
  return names;
}

/** the stage events of an R3 spec: [{t, kind, sfx, lvl}] (soft default sound per kind) */
export function specEvents(S) {
  const ev = [], beats = S.raw.beats || [];
  beats.forEach((b) => {
    if (b.a > 1e-6) ev.push({ t: b.a, kind: 'beat', sfx: DEFAULT_SFX.beat, lvl: -14 });
    (b.events || []).forEach((t) => ev.push({ t, kind: 'event', sfx: DEFAULT_SFX.event, lvl: X.defaultLvl }));
    (b.chips || []).forEach((c) => { if (typeof c.at === 'number') ev.push({ t: c.at, kind: 'chip', sfx: DEFAULT_SFX.chip, lvl: X.defaultLvl }); });
  });
  resolveSlots(S).forEach((s) => { if (typeof s.t === 'number') ev.push({ t: s.t, kind: 'slot', sfx: DEFAULT_SFX.slot, lvl: X.defaultLvl }); });
  return ev.filter((e) => Number.isFinite(e.t) && e.t >= 0).sort((a, b) => a.t - b.t);
}

/** sting at the hook and on the CTA, riser_short ending on each chapter flip, hushes before reveal beats */
export function structureCues(S) {
  const beats = S.raw.beats || [], chapters = S.raw.chapters || [];
  const cues = [{ t: X.stingHookS, kind: 'sting-hook', sfx: 'sting', lvl: -10 }];
  chapters.filter((c) => c.a > 1e-6).forEach((c) => cues.push({ t: Math.max(0, c.a - X.riserLeadS), kind: 'riser', sfx: 'riser_short', lvl: -16 }));
  const cta = beats.find((b) => b.cta === true)?.a ?? chapters.find((c) => c.id === 'cta')?.a;
  if (typeof cta === 'number') cues.push({ t: cta + 0.05, kind: 'sting-cta', sfx: 'sting', lvl: -8 });
  const hushes = beats.filter((b) => b.reveal === true && b.a > X.hushS).map((b) => [+b.a.toFixed(3), X.hushS]);
  return { cues, hushes };
}

/** events -> audio_reel cue entries; an unknown FX name is an error (never a silent drop) */
export function toCues(events, { names, minGap = X.minGapS, maxPerSec = X.maxPerS } = {}) {
  if (!(names instanceof Set) || !names.size) throw new Error('toCues: the FX names of audio_reel.py are needed');
  const withSfx = events.filter((e) => e.sfx).sort((a, b) => a.t - b.t);
  const bad = withSfx.filter((e) => !names.has(e.sfx));
  if (bad.length) throw new Error(`unknown FX name(s): ${[...new Set(bad.map((e) => e.sfx))].join(', ')}`);
  const out = [];
  for (const e of withSfx) {
    const lvl = e.lvl ?? -14, prev = out[out.length - 1];
    if (prev && !BEDS.has(e.sfx) && !BEDS.has(prev.sfx) && e.t - prev.t < minGap) { if (lvl > prev.lvl) out[out.length - 1] = { t: e.t, sfx: e.sfx, lvl, kind: e.kind }; continue; }
    const inSec = out.filter((c) => !BEDS.has(c.sfx) && e.t - c.t < 1 && e.t >= c.t).length;
    if (!BEDS.has(e.sfx) && inSec >= maxPerSec) continue;
    out.push({ t: e.t, sfx: e.sfx, lvl, kind: e.kind });
  }
  return out;
}

export const cueEntries = (cues) => cues.map((c) => [`t:${c.t.toFixed(3)}`, c.sfx, c.lvl, 0]);

/** existing keys win over the profile (a reel can set its own music_db); cues = engine cues + spec.extra_cues; hushes come from the reveal flags (as Stage) */
export function mergeSpec(spec, entries, hushes = []) {
  return { ...X.profile, ...spec, cues: [...entries, ...(spec.extra_cues || [])], hushes };
}

/** share of stage events (beat cuts, sub-events, landings, chip pops) that got a hit within 0.1 s */
export function coverage(events, cues) {
  if (!events.length) return 1;
  return events.filter((e) => cues.some((c) => Math.abs(c.t - e.t) <= 0.1)).length / events.length;
}
