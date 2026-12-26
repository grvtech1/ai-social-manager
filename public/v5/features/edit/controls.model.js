// Editor 3a + 3b (pure): his sound levels and the caption place on the v5 Edit screen.
// Levels are dB on top of each track as made (editSettings.mix, server: src/content/edit-controls.js mix.set); the
// caption place is a centred caption position (caption.place). The limits and places mirror the server's
// (src/media/mix-range.js, src/content/edit-controls.js CAPTION_PLACES); a test keeps them equal.
import { STRINGS, fmt } from '../../strings/en.js';

const E = STRINGS.edit;
export const MIX_LIMITS = Object.freeze({ voice: Object.freeze({ min: -6, max: 6 }), music: Object.freeze({ min: -24, max: 6 }), sfx: Object.freeze({ min: -24, max: 6 }) });
export const MIX_STEPS = Object.freeze({ voice: 2, music: 3, sfx: 3 });
export const CAPTION_PLACES = Object.freeze({ top: 0.34, middle: 0.6, bottom: 1 });
export const PLACES = Object.freeze(['auto', ...Object.keys(CAPTION_PLACES)]);
const KEYS = Object.freeze({ voice: 'voiceDb', music: 'musicDb', sfx: 'sfxDb' });
const DIRS = Object.freeze({ down: -1, up: 1 });

const num = (v) => (Number.isFinite(v) ? v : 0);

/** { voice, music, sfx } in dB (0 = as made), frozen. */
export function mixOf(pkg) {
  const mix = pkg?.editSettings?.mix ?? {};
  return Object.freeze({ voice: num(mix.voiceDb), music: num(mix.musicDb), sfx: num(mix.sfxDb) });
}

const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const SOUND_NAMES = Object.freeze({ voice: E.mixVoice, music: E.mixMusic, sfx: E.mixSfx });
const PLACE_WORDS = Object.freeze({ top: E.placeTop, middle: E.placeMiddle, bottom: E.placeBottom });

/** The one line of the "Captions and sound" fold-out: "Captions: Clean, auto place. Sound: as made." (place '' = a position he set elsewhere: not named). */
export function foldLine({ captions, place, mix }) {
  const look = captions === 'bold' ? E.capBold : E.capClean;
  const where = place === 'auto' ? E.foldPlaceAuto : PLACE_WORDS[place] ? lower(PLACE_WORDS[place]) : '';
  const moved = Object.keys(SOUND_NAMES).filter((k) => num(mix?.[k]) !== 0).map((k) => `${lower(SOUND_NAMES[k])} ${levelText(mix[k], k)}`);
  return `${fmt(E.foldCaptions, { caps: where ? `${look}, ${where}` : look })} ${fmt(E.foldSound, { sound: moved.length ? moved.join(', ') : E.foldSoundAsMade })}`;
}

/** The mix.set for Quieter ('down') or Louder ('up') on one level; null at its limit or for an unknown name. */
export function mixCommand(mix, channel, dir) {
  if (!Object.hasOwn(KEYS, channel) || !Object.hasOwn(DIRS, dir)) return null;
  const { min, max } = MIX_LIMITS[channel];
  const now = num(mix?.[channel]);
  const next = Math.min(max, Math.max(min, now + DIRS[dir] * MIX_STEPS[channel]));
  return next === now ? null : { type: 'mix.set', [KEYS[channel]]: next };
}

/** "As made" at 0, else steps: "1 step louder", "3 steps quieter" (a step = MIX_STEPS[channel] dB; the dB never show). */
export function levelText(db, channel) {
  const dB = num(db);
  if (dB === 0) return E.asMade;
  const n = Math.max(1, Math.round(Math.abs(dB) / (MIX_STEPS[channel] ?? 1)));
  const key = dB > 0 ? (n === 1 ? 'stepLouder' : 'stepsLouder') : (n === 1 ? 'stepQuieter' : 'stepsQuieter');
  return fmt(E[key], { n });
}

/** 'auto' (no position), the button whose position this is, or '' for a position he set by hand elsewhere. */
export function placeOf(pkg) {
  const p = pkg?.editSettings?.captions?.position;
  if (!p) return 'auto';
  return Object.keys(CAPTION_PLACES).find((k) => p.x === 0.5 && p.y === CAPTION_PLACES[k]) ?? '';
}

/** A stable selector for the focused control, so a redraw can put the focus back on it (the Edit route's slots). */
export const focusKey = (el) => {
  const d = el?.dataset ?? {};
  for (const k of ['w', 'tab', 'look', 'speed', 'undo', 'goline', 'cap', 'offer', 'place', 'mix', 'pseek', 'fx', 'fxline']) if (k in d) return `[data-${k}="${d[k]}"]`;
  if ('pdismiss' in d) return `[data-pdismiss="${d.pdismiss}"][data-reason="${d.reason}"]`;
  if ('ins' in d) return `${el.tagName === 'BUTTON' ? 'button' : ''}[data-ins="${d.ins}"]`;
  return el?.id ? `#${el.id}` : null;
};

/**
 * The control to focus after a redraw of `slot`: the one at `key`; when that button went off (a level at its limit)
 * the other button of its row; null when neither can take focus. `slot` is anything with querySelector.
 */
export function focusTarget(slot, key) {
  const el = slot.querySelector(key);
  if (!el || !el.disabled) return el;
  const [channel, dir] = String(el.dataset?.mix ?? '').split('-');
  if (!Object.hasOwn(DIRS, dir)) return null;
  const sibling = slot.querySelector(`[data-mix="${channel}-${dir === 'up' ? 'down' : 'up'}"]`);
  return sibling && !sibling.disabled ? sibling : null;
}

/** The caption.place for a button; null for the place he already has or an unknown name. */
export const placeCommand = (place, current) => (PLACES.includes(place) && place !== current ? { type: 'caption.place', place } : null);

/** Which sounds this video has: music from Setup or his choice (not muted, with a track), effects unless switched off. */
export function soundOn(pkg, settings) {
  const music = { ...settings?.production?.music, ...pkg?.editSettings?.music };
  const sfx = { ...settings?.production?.sfx, ...pkg?.editSettings?.sfx };
  return Object.freeze({ music: music.mute !== true && music.enabled === true && Boolean(music.assetId), sfx: sfx.mute !== true && sfx.enabled !== false });
}
