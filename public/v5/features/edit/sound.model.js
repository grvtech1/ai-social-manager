// Music and sound on the Edit screen (pure): what is set now, in words, the tunes of his library, and the commands of a tune, the fades, the effect sounds, the
// pauses and the speed of the whole video.
import { STRINGS, fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { ownFile } from '../../core/own-path.js';
import { clockText, outputClock } from './clock.model.js';
import { levelText } from './controls.model.js';

const E = STRINGS.edit;
const PLATFORMS = STRINGS.post.platform;
const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const LEVELS = Object.freeze({ voice: E.mixVoice, music: E.mixMusic, sfx: E.mixSfx });
const FADES = Object.freeze({ in: Object.freeze({ none: 0, short: 1, long: 3 }), out: Object.freeze({ none: 0, short: 2, long: 4 }) }); // seconds
const PAUSES = Object.freeze({ short: -0.3, made: 0, long: 0.3 });
const PAUSE_LIMITS = Object.freeze({ min: 0.6, max: 1.4 }); // src/content/edit-project.js pauses.set
export const FADE_NAMES = Object.freeze(['none', 'short', 'long']);
export const PAUSE_NAMES = Object.freeze(['short', 'made', 'long']);
const SPEEDS = Object.freeze({ made: 1, little: 1.02, faster: 1.05 }); // src/content/edit-project.js pace.set takes 1 to 1.05

/** The levels he moved, in words: "music 2 steps quieter"; [] = as made. */
export const movedLevels = (mix) => Object.keys(LEVELS).filter((k) => mix[k] !== 0).map((k) => `${lower(LEVELS[k])} ${levelText(mix[k], k)}`);

/** The line of the sound slip under the player: "No music" or the tune, and the levels he moved. */
export const soundLine = ({ on, tune = '', mix }) => [on.music ? tune || CS.musicTitle : CS.noMusic, ...movedLevels(mix)].join(', ');

// ---- tunes ----
/** "rain_loop.mp3" -> "rain loop". */
export const tuneName = (name) => String(name ?? '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ').trim() || CS.musicTitle;

/** The id of the tune in the video now, or null. */
export const tuneNow = (pkg, settings, on) => (on.music ? { ...settings?.production?.music, ...pkg?.editSettings?.music }.assetId : null);

/**
 * His library as rows, the tune in the video first: { id, name, about, url, now }. about: its length (lengths: { id: seconds }), whose it is, and the one platform it is
 * allowed on. A file that is gone has no url.
 */
export function tuneRows(tunes, { now = null, lengths = {} } = {}) {
  const rows = tunes.map((t) => {
    const only = t.platforms?.length === 1 ? fmt(CS.only, { names: PLATFORMS[t.platforms[0]] ?? t.platforms[0] }) : '';
    const url = !t.missing && ownFile(t.url) ? t.url : null;
    return { id: t.id, name: tuneName(t.name), url, now: t.id === now, about: url ? [clockText(lengths[t.id]), CS.whose[t.rights], only].filter(Boolean).join(', ') : CS.missing };
  });
  const lost = now && !rows.some((r) => r.now) ? [{ id: now, name: CS.gone, url: null, now: true, about: '' }] : [];
  return [...lost, ...rows.filter((r) => r.now), ...rows.filter((r) => !r.now)];
}
/** assetId '' = no music. */
export const useCommand = (assetId, now) => (assetId === (now ?? '') ? null : assetId ? { type: 'music.set', assetId, enabled: true, mute: false } : { type: 'music.set', enabled: false });

/** Seconds into the finished video when the recording stands at t (the tune runs on the finished video's clock). */
export function outputAt(doc, clock, t) {
  const w = doc.words.findLast((x) => x.kept && x.start <= t);
  return w ? clock.starts[w.i] + (Math.min(t, w.end) - w.start) / clock.rates[w.i] : 0;
}
/** Is he speaking at t? The tune goes down under his words. */
export const speaksAt = (doc, t) => doc.words.some((w) => w.kept && t >= w.start && t < w.end);

// ---- fades, effect sounds, pauses ----
/** { in, out }: the name of each fade, '' when it was set to another length elsewhere. */
export function fadesOf(pkg, settings) {
  const m = { ...settings?.production?.music, ...pkg?.editSettings?.music };
  const nameOf = (side, value) => FADE_NAMES.find((n) => FADES[side][n] === (value ?? 0)) ?? '';
  return { in: nameOf('in', m.fadeIn), out: nameOf('out', m.fadeOut) };
}
export function fadeCommand(side, name, now) {
  if (!Object.hasOwn(FADES, side) || !Object.hasOwn(FADES[side], name) || now[side] === name) return null;
  return { type: 'music.set', [side === 'in' ? 'fadeIn' : 'fadeOut']: FADES[side][name] };
}
/** want: 'on' or 'off'. */
export const sfxCommand = (want, on) => ((want === 'on') === on.sfx ? null : want === 'on' ? { type: 'sfx.set', enabled: true, mute: false } : { type: 'sfx.set', mute: true });

const pauseBase = (pkg, settings) => pkg?.takePlan?.pauseScale ?? settings?.aiEdit?.pauseScale ?? 1; // src/content/story-plan.js pauseScalesOf
const pauseValue = (name, base) => Math.round(Math.min(PAUSE_LIMITS.max, Math.max(PAUSE_LIMITS.min, base + PAUSES[name])) * 100) / 100;
/** { face, broll }: the name of the pauses of each kind, '' when they were set to another length elsewhere. */
export function pausesNow(pkg, settings) {
  const base = pauseBase(pkg, settings);
  const nameOf = (value) => (value === undefined || value === base ? 'made' : ['short', 'long'].find((n) => pauseValue(n, base) === value) ?? '');
  return { face: nameOf(pkg?.takePlan?.pauseScales?.face), broll: nameOf(pkg?.takePlan?.pauseScales?.broll) };
}
export function pauseCommand(kind, name, pkg, settings) {
  if (!['face', 'broll'].includes(kind) || !PAUSE_NAMES.includes(name) || pausesNow(pkg, settings)[kind] === name) return null;
  return { type: 'pauses.set', [kind]: pauseValue(name, pauseBase(pkg, settings)) };
}

// ---- the speed of the whole video ----
/**
 * The three speeds with how long the video gets at each: [{ name, on, length }], or null for a video that has no speed (only one cut from takes
 * has: it has a take plan). `speed`: the one set now; another value than these three leaves none of them pressed.
 */
export function speedRows({ pkg, doc, rules, speed }) {
  if (!pkg?.takePlan) return null;
  return Object.entries(SPEEDS).map(([name, value]) => ({ name, on: value === speed, length: clockText(outputClock(doc, { rules, speed: value }).end) }));
}
export function speedSetCommand(name, now) {
  return Object.hasOwn(SPEEDS, name) && SPEEDS[name] !== now ? { type: 'pace.set', speed: SPEEDS[name] } : null;
}
