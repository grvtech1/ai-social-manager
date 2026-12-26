// The render's sound graph, as one pure string: his voice (+ music, ducked under the voice) at the measured gain, the
// sound effects at their own level, then the peak limiter. render.js finalMux runs it, measures the mix and settles it
// at -14 LUFS (settleLoudness), so the final loudness never depends on these levels.
import { audioFades } from './edit-settings.js';
import { MIX_RANGE } from './mix-range.js';
import { WORKING_LUFS } from './voice-clean.js';

// Sample peaks at most -2 dBFS (true peaks stay under the -1.5 dBTP the platforms ask for).
export const LIMITER = 'alimiter=limit=0.79:attack=1:release=50:level=false';
// The voice as stereo, said outright: one channel (a stereo take is folded first) at -3 dB in each side, so the
// stereo file measures what the mono voice did (a full-level copy in both sides measured +3 LU, review 104).
export const VOICE_STEREO = 'aformat=channel_layouts=mono,pan=stereo|c0=0.70711*c0|c1=0.70711*c0';

const DUCK_THRESHOLD = 0.02;
const DUCK_RATIO = 8;
const DUCK = `sidechaincompress=threshold=${DUCK_THRESHOLD}:ratio=${DUCK_RATIO}:attack=20:release=400`;
/** How many dB the ducker takes off the music while he speaks at this level (LUFS, close to the level it listens to). */
export const duckedDb = (voiceLufs) => Math.max(0, voiceLufs - 20 * Math.log10(DUCK_THRESHOLD)) * (1 - 1 / DUCK_RATIO);

/**
 * The dB a take well under the working level (clean-up off) is raised before the ducker. The ducker listens at a fixed
 * level and the gain to -14 LUFS comes after the mix, so a quiet take never ducked the music and the music rose with it.
 */
export const voiceLift = (lufs) => (Number.isFinite(lufs) && lufs < WORKING_LUFS - 3 ? Math.round(Math.min(30, WORKING_LUFS - lufs) * 10) / 10 : 0);

// A music bed's level: each file is first matched to one reference loudness, so a setting sounds the same for every
// file (-14 LUFS, where finished tracks usually sit; the app ships no bed to measure), then held under the voice.
export const MUSIC_REF_LUFS = -14;
export const MUSIC_BOOST_MAX_DB = 20;
export const VOICE_OVER_MUSIC_DB = 6;
const heard = (lufs) => Number.isFinite(lufs) && lufs > -60; // below this a file is silent, or was not measured

/** The dB that brings a bed to the reference loudness; 0 within half a dB of it, or when it cannot be measured. */
export const musicMatchDb = (lufs) => {
  if (!heard(lufs)) return 0;
  const db = Math.min(MUSIC_BOOST_MAX_DB, MUSIC_REF_LUFS - lufs);
  return Math.abs(db) < 0.5 ? 0 : Math.round(db * 10) / 10;
};

/**
 * The gain the bed gets: the level asked for, matched, and never so high that the bed is louder than 6 dB under the
 * voice (the ducker then only lowers it further while he speaks). Both loudnesses are as they enter the mix.
 */
export function musicGainDb(asked, { musicLufs, voiceLufs }) {
  if (!heard(musicLufs)) return asked;
  const matched = asked + musicMatchDb(musicLufs);
  const level = heard(voiceLufs) ? Math.min(matched, voiceLufs - VOICE_OVER_MUSIC_DB - musicLufs) : matched;
  return level === asked ? asked : Math.round(level * 100) / 100;
}

/**
 * The music bed's gain in this mix, and how many dB the voice cap holds it under the level asked for (0: not held).
 * lift, musicLufs, voiceLufs as in audioMixGraph.
 */
export function bedGain({ production, lift = 0, musicLufs = null, voiceLufs = null }) {
  const trim = graphTrims(production.mix);
  const asked = plusDb(production.music.volumeDb, trim.music);
  // the voice as the bed meets it: lifted and trimmed
  const spoken = heard(voiceLufs) ? voiceLufs + lift + trim.voice : null;
  const db = musicGainDb(asked, { musicLufs, voiceLufs: spoken });
  return { db, heldDb: Math.round((musicGainDb(asked, { musicLufs, voiceLufs: null }) - db) * 10) / 10 };
}

/** The effects' part of the graph: each sound split once per time it plays, each copy delayed to its time. */
function soundsGraph(sounds, production, total, trim) {
  const level = plusDb(production.sfx?.volumeDb ?? 0, trim);
  // An effect with a length (`dur`, a 3D shot's stem) is cut to it first, so it never plays into the next scene; the others are not cut.
  return sounds.map(({ input, tag, delays, dur }) => `;[${input}:a]aresample=48000,volume=${level}dB,asplit=${delays.length}${delays.map((_, k) => `[${tag}${k}]`).join('')}`
    + delays.map((ms, k) => `;[${tag}${k}]${dur > 0 ? `atrim=duration=${dur.toFixed(3)},` : ''}adelay=delays=${ms}:all=1${audioFades(production.sfx, total)}[${tag}d${k}]`).join('')).join('');
}

/** The app's soft hit at a share of its own level (1 = as it is): the file's name and its filter. */
export function hitSound(level = 1) {
  const db = Math.round((-11 + 20 * Math.log10(level)) * 10) / 10;
  return { name: level === 1 ? 'hit.wav' : `hit_${Math.round(level * 100)}.wav`, filter: `afade=t=in:d=0.002,lowpass=f=4000,volume=${db}dB` };
}

/**
 * Where each effect plays, for `audioMixGraph`: its input index (the inputs after `firstInput` in order) and `delays` in ms, each time
 * pulled forward by the effect's `lead` and never before the start; an effect's `dur` (seconds, optional) goes with it.
 * @param {Array<{tag: string, lead: number, times: number[], dur?: number}>} sounds
 */
export function placeSounds(sounds, firstInput) {
  return sounds.map((snd, i) => ({ input: firstInput + i, tag: snd.tag, delays: snd.times.map((s) => Math.max(0, Math.round((s - snd.lead) * 1000))), ...(snd.dur > 0 ? { dur: snd.dur } : {}) }));
}

/**
 * The -filter_complex sound graph. Inputs: 1 = narration, 2 = the music when `music`, each sound's own `input` index.
 * @param {{production: object, total: number, loud: string, music?: boolean, sounds?: Array<{input: number, tag: string, delays: number[], dur?: number}>, lift?: number, musicLufs?: number, voiceLufs?: number}} o
 *   production: the edited settings' production (music, sfx); loud: the measured voice gain filter ('volume=4.5dB');
 *   sounds: the effects, `delays` in ms; production.mix (his trims, optional) changes only levels: none = today's graph
 *   lift: voiceLift's dB, on the voice and its ducking key before the mix (`loud` is then the gain left to give)
 *   musicLufs, voiceLufs: the bed's and the narration's measured loudness (musicGainDb); not given = the level as set
 * @returns {string} ends in [a]
 */
export function audioMixGraph({ production, total, loud, music = false, sounds = [], lift = 0, musicLufs = null, voiceLufs = null }) {
  const trim = graphTrims(production.mix);
  // The voice trim is on the voice itself, never on the ducking key, so the music ducks exactly as before.
  const voicePad = trim.voice ? `[vo]volume=${trim.voice}dB[vt];[vt]` : '[vo]';
  const bed = music ? bedGain({ production, lift, musicLufs, voiceLufs }).db : 0;
  const voice = music
    ? `[1:a]aresample=48000,${VOICE_STEREO}${lift ? `,volume=${lift}dB` : ''},asplit=2[vo][sc];[2:a]aresample=48000,volume=${bed}dB${audioFades(production.music, total)}[m];[m][sc]${DUCK}[duck];${voicePad}[duck]amix=inputs=2:duration=first:normalize=0,${loud}[pre]`
    : `[1:a]aresample=48000,${VOICE_STEREO},${loud}${trim.voice ? `,volume=${trim.voice}dB` : ''}[pre]`;
  if (!sounds.length) return `${voice};[pre]${LIMITER}[a]`;
  const mixIn = sounds.flatMap(({ tag, delays }) => delays.map((_, k) => `[${tag}d${k}]`));
  return `${voice}${soundsGraph(sounds, production, total, trim.sfx)};[pre]${mixIn.join('')}amix=inputs=${mixIn.length + 1}:duration=first:normalize=0,${LIMITER}[a]`;
}

// His per-video level trims (editSettings.mix, mix-range.js): the voice trim moves his voice against the music and
// effects; the finished mix is settled at -14 LUFS after it.
export { MIX_RANGE };

const clampDb = (value, { min, max }) => (Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value)) * 10) / 10 : 0);

/** { voice, music, sfx } in dB from editSettings.mix, clamped to MIX_RANGE (a stored value is never trusted). */
export const mixTrims = (mix) => ({ voice: clampDb(mix?.voiceDb, MIX_RANGE.voice), music: clampDb(mix?.musicDb, MIX_RANGE.music), sfx: clampDb(mix?.sfxDb, MIX_RANGE.sfx) });

/**
 * The trims the graph really applies. A louder voice (+n) never gets gain before the limiter (that would squash its
 * peaks): it lowers the music and the effects by n instead, each kept inside its range (music and effects already at
 * -24 stay there). A quieter voice is applied as it is.
 */
export function graphTrims(mix) {
  const trim = mixTrims(mix);
  const lift = Math.max(0, trim.voice);
  if (!lift) return trim;
  return { voice: 0, music: clampDb(trim.music - lift, MIX_RANGE.music), sfx: clampDb(trim.sfx - lift, MIX_RANGE.sfx) };
}

// A level plus its trim; the level itself (same number, same text) when there is no trim.
const plusDb = (level, trim) => (trim ? Math.round((level + trim) * 100) / 100 : level);
