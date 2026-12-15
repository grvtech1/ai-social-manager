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

// Editor 3b: his voice / music / effects levels (editSettings.mix, dB on top of each track as made; absent = 0).
const MIX_FIELDS = ['voiceDb', 'musicDb', 'sfxDb', 'levelVoice'];
function diffMix(before, after) {
  const was = before.editSettings?.mix ?? {};
  const now = after.editSettings?.mix ?? {};
  const changed = MIX_FIELDS.filter((field) => (was[field] ?? 0) !== (now[field] ?? 0));
  if (!changed.length) return [];
  const levels = (source) => Object.fromEntries(changed.map((field) => [field, source[field] ?? 0]));
  return [makeItem({ id: 'audio:mix', kind: 'audio', labelKey: 'diff.audio.mix', channel: 'mix', command: 'mix.set', before: levels(was), after: levels(now), at: { type: 'whole' } })];
}

export function diffAudio(before, after) {
  return [...diffChannels(before, after), ...diffMix(before, after)];
}

function diffChannels(before, after) {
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
