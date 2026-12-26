// Editor 3a + 3b (pure, immutable): his sound levels and the caption place buttons, as editor commands.
// mix.set     -> editSettings.mix { voiceDb, musicDb, sfxDb }: dB on top of each track's level as made (0 = as made, so a
//               0 is never stored and no mix = today's render). render: audio-mix.js audioMixGraph.
// caption.place -> editSettings.captions.position, a centred canvas position (captions.js captionPlacement keeps every
//               block below a measured chin and above the bottom safe area); 'auto' removes it (Setup's band, as today).
import { z } from 'zod';
import { packageSchema } from './package-schema.js';

/** The bottom of the caption block for each button, as a share of the frame height (1 = on the bottom safe line). */
export const CAPTION_PLACES = Object.freeze({ top: 0.34, middle: 0.6, bottom: 1 });
const mixShape = packageSchema.shape.editSettings.unwrap().shape.mix.unwrap().shape; // the ranges: media/mix-range.js
const MIX_KEYS = Object.freeze(Object.keys(mixShape));

export const controlCommandSchemas = [
  z.object({ type: z.literal('mix.set'), ...mixShape }).strict().refine((o) => Object.keys(o).length > 1, 'Name a sound level to change'),
  z.object({ type: z.literal('caption.place'), place: z.enum(['auto', ...Object.keys(CAPTION_PLACES)]) }).strict(),
];

// The package with editSettings[key] set to `value`, or without the key (and without an empty editSettings) when null.
export function withSetting(pkg, key, value) {
  const { [key]: _old, ...others } = pkg.editSettings ?? {};
  const editSettings = value ? { ...others, [key]: value } : others;
  const { editSettings: _was, ...rest } = pkg;
  return Object.keys(editSettings).length ? { ...rest, editSettings } : rest;
}

const tenth = (db) => Math.round(db * 10) / 10; // the schema accepts 1e-7: store clean 0.1 dB values

/** mix.set: the named levels change; a level of 0 is "as made" and is not stored. */
export function setMix(pkg, command) {
  const patch = Object.fromEntries(MIX_KEYS.filter((k) => command[k] !== undefined).map((k) => [k, k === 'levelVoice' ? command[k] : tenth(command[k])]));
  const mix = Object.fromEntries(Object.entries({ ...pkg.editSettings?.mix, ...patch }).filter(([, v]) => v !== 0));
  return withSetting(pkg, 'mix', Object.keys(mix).length ? mix : null);
}

// The caption text is never smaller than 24 output px (captions.js): a kept scale is raised to meet it for the smallest
// font the video can have (its own caption size, else Setup's smallest, 40: settings.js), so Top/Middle/Bottom can never fail a render.
const MIN_CAPTION_PX = 24;
const SETUP_MIN_FONT = 40;
const readableScale = (scale, fontSize) => Math.min(1.5, Math.max(scale ?? 1, Math.ceil((MIN_CAPTION_PX * 100) / (fontSize ?? SETUP_MIN_FONT) - 1e-9) / 100));

/** caption.place: Top / Middle / Bottom as a centred position (his scale kept, raised only to stay readable); Auto removes the position and its scale. */
export function placeCaptions(pkg, { place }) {
  const { position, ...captions } = pkg.editSettings?.captions ?? {};
  const next = place === 'auto' ? captions : { ...captions, position: { x: 0.5, y: CAPTION_PLACES[place], scale: readableScale(position?.scale, captions.fontSize) } };
  return withSetting(pkg, 'captions', Object.keys(next).length ? next : null);
}
