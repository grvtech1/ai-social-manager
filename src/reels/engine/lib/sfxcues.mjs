// sfxcues.mjs - Sound 2.0 bridge (P1.8): an R3 spec -> cue entries for reels/engine/audio_reel.py (["t:<s>", fxName, levelDb, offsetS]) with the Stage
// mix profile. Ported from Stage audio/sfx.js (snapshot vendor-stage/, 18 Nov 2026): toCues (valid names only, hits closer than 0.09 s collapse to the
// louder one, at most 6 hits per second, beds exempt) and mergeSpec (existing audio_spec keys win over the profile). Pure except fxNames (reads the file).
// Events of an R3 spec: every beat cut (b.a > 0), every listed sub-event (beat.events), every tracker landing, every chip that pops at `at`.
// Structure: a sting at 0.05 s and on the CTA (first beat with cta: true, else chapter "cta"), a riser_short that ENDS on every chapter flip, and a
// 0.3 s hush (music + SFX only) before every beat flagged reveal: true.
import fs from 'node:fs';
import { BAR_V2 } from '../bar-v2.mjs';
import { resolveSlots } from './spec.mjs';
import { isRepairBeat, contactIndex } from './repair-seat.mjs';
import { objectOf, stopIndex } from './object-stop.mjs';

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
    const [pinAt, pinId] = !b.events?.length ? [-1] : isRepairBeat(S, b) ? [contactIndex(S, b), 'contact'] : objectOf(S, b) ? [stopIndex(S, b), 'stop'] : [-1];      // a repair3d contact, a compare3d / gauge3d stop: pinned and named, so no neighbour can collapse it
    (b.events || []).forEach((t, i) => ev.push({ t, kind: 'event', sfx: DEFAULT_SFX.event, lvl: X.defaultLvl, ...(i === pinAt ? { id: `${b.id}-${pinId}`, pin: true } : {}) }));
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

/** events -> { cues, dropped, droppedAnon }; an unknown FX name is an error (never a silent drop). P06 C4: an event may carry `id` (kept on its cue) and
 *  `pin: true` (a repair release/guide/impact): a pinned cue is never collapsed or capped, and collapse + the per-second cap look at unpinned cues
 *  only (pinned ones neither count nor displace). `dropped` = [{ id, droppedBy: 'collapse' | 'rate' }] for every event WITH AN ID that lost its cue;
 *  an event without an id has no name to give a receipt keyed by id (JSON would write `{ droppedBy }` and the receipt reader refuses it), so it is not in `dropped`: it is reported in
 *  `droppedAnon` = [{ t, sfx, droppedBy }] instead (P06 Codex review H1: a lost cue is never silent). A pinned cue is never dropped, so it is in neither list.
 *  Without id/pin a cue is exactly { t, sfx, lvl, kind }, as before. */
export function toCuesWithReport(events, { names, minGap = X.minGapS, maxPerSec = X.maxPerS } = {}) {
  if (!(names instanceof Set) || !names.size) throw new Error('toCues: the FX names of audio_reel.py are needed');
  const withSfx = events.filter((e) => e.sfx).sort((a, b) => a.t - b.t);
  const bad = withSfx.filter((e) => !names.has(e.sfx));
  if (bad.length) throw new Error(`unknown FX name(s): ${[...new Set(bad.map((e) => e.sfx))].join(', ')}`);
  const cueOf = (e, lvl) => ({ t: e.t, sfx: e.sfx, lvl, kind: e.kind, ...(e.id === undefined ? {} : { id: e.id }), ...(e.pin === true ? { pin: true } : {}) });
  const out = [], dropped = [], droppedAnon = [];
  const drop = (c, droppedBy) => { if (c.id !== undefined) dropped.push({ id: c.id, droppedBy }); else droppedAnon.push({ t: c.t, sfx: c.sfx, droppedBy }); };
  for (const e of withSfx) {
    const lvl = e.lvl ?? -14;
    if (e.pin === true) { out.push(cueOf(e, lvl)); continue; }
    const loose = out.filter((c) => !c.pin), prev = loose[loose.length - 1];
    if (prev && !BEDS.has(e.sfx) && !BEDS.has(prev.sfx) && e.t - prev.t < minGap) {
      if (lvl > prev.lvl) { drop(prev, 'collapse'); out[out.indexOf(prev)] = cueOf(e, lvl); } else drop(e, 'collapse');
      continue;
    }
    const inSec = loose.filter((c) => !BEDS.has(c.sfx) && e.t - c.t < 1 && e.t >= c.t).length;
    if (!BEDS.has(e.sfx) && inSec >= maxPerSec) { drop(e, 'rate'); continue; }
    out.push(cueOf(e, lvl));
  }
  return { cues: [...out].sort((a, b) => a.t - b.t), dropped, droppedAnon };          // stable: a pinned cue inside a collapse must not leave the list out of time order (the cue index seeds the variation in audio_reel.py)
}

/** events -> audio_reel cue entries (the old return shape: just the cues) */
export const toCues = (events, opts) => toCuesWithReport(events, opts).cues;

/** a cue with an id gets it as the 5th element ([where, fx, lvl, offset, id], audio_reel.py reads it as the event id); a pinned cue gets `true` as the
 *  6th (a pinned cue with no id has null as the 5th, which audio_reel.py reads as no id); without either the row stays 4 long, as before */
export const cueEntries = (cues) => cues.map((c) => [`t:${c.t.toFixed(3)}`, c.sfx, c.lvl, 0,
  ...(c.pin === true ? [c.id === undefined ? null : c.id, true] : c.id === undefined ? [] : [c.id])]);

/** existing keys win over the profile (a reel can set its own music_db); cues = engine cues + spec.extra_cues; hushes come from the reveal flags (as Stage) */
export function mergeSpec(spec, entries, hushes = []) {
  return { ...X.profile, ...spec, cues: [...entries, ...(spec.extra_cues || [])], hushes };
}

/** share of stage events (beat cuts, sub-events, landings, chip pops) that got a hit within 0.1 s */
export function coverage(events, cues) {
  if (!events.length) return 1;
  return events.filter((e) => cues.some((c) => Math.abs(c.t - e.t) <= 0.1)).length / events.length;
}
