// Music and sound-effect levels and switches, over the whole video.
import { makeItem, orNull, sameValue } from './shared.js';

const FIELDS = { music: ['enabled', 'assetId', 'volumeDb', 'fadeIn', 'fadeOut', 'mute'], sfx: ['enabled', 'volumeDb', 'fadeIn', 'fadeOut', 'mute'] };
const percent = (db) => Math.round(100 * 10 ** (db / 20));

/** The changed fields only; a level also comes as a percent of full volume for the UI's bar. */
function values(source, changed) {
  return Object.fromEntries(changed.flatMap((field) => [
    [field, orNull(source[field])],
    ...(field === 'volumeDb' ? [['volumePercent', source.volumeDb === undefined ? null : percent(source.volumeDb)]] : []),
  ]));
}

export function diffAudio(before, after) {
  return Object.entries(FIELDS).flatMap(([channel, fields]) => {
    const was = before.editSettings?.[channel] ?? {};
    const now = after.editSettings?.[channel] ?? {};
    const changed = fields.filter((field) => !sameValue(was[field], now[field]));
    if (!changed.length) return [];
    return [makeItem({
      id: `audio:${channel}`, kind: 'audio', labelKey: `diff.audio.${channel}`, channel, command: `${channel}.set`,
      before: values(was, changed), after: values(now, changed), at: { type: 'whole' },
    })];
  });
}
