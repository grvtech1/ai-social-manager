// Validated per-project overrides; Setup remains a reusable default, never mutated by an edit.
import { invalid } from '../core/errors.js';

export function withEditSettings(settings, pkg) {
  const edits = pkg?.editSettings;
  if (!edits) return settings;
  const production = { ...settings.production };
  for (const key of ['captions', 'music', 'sfx']) {
    if (!edits[key]) continue;
    const { cues: _cues, mute, ...override } = edits[key];
    production[key] = { ...production[key], ...override, ...(mute ? { enabled: false } : {}) };
    // a video's kinetic variant changes only that option; Setup's accent, pop and scale stay
    if (key === 'captions' && override.kinetic) production.captions.kinetic = { ...settings.production.captions?.kinetic, ...override.kinetic };
  }
  return { ...settings, production };
}

export function editedCaptionCues(cues, pkg, duration) {
  const override = pkg?.editSettings?.captions?.cues;
  if (!override) return cues;
  let previous = 0;
  return override.map((cue, i) => {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < previous || cue.end <= cue.start || cue.end > duration + 0.001 || typeof cue.text !== 'string' || !cue.text.trim()) throw invalid(`Caption ${i + 1} must have readable text and ordered times inside this render`);
    previous = cue.end;
    return { start: cue.start, end: cue.end, text: cue.text.trim() };
  });
}

export function audioFades(track, duration) {
  const list = [];
  const fadeIn = Math.min(track?.fadeIn ?? 0, duration / 2);
  const fadeOut = Math.min(track?.fadeOut ?? 0, duration / 2);
  if (fadeIn > 0) list.push(`afade=t=in:d=${fadeIn}`);
  if (fadeOut > 0) list.push(`afade=t=out:st=${Math.max(0, duration - fadeOut)}:d=${fadeOut}`);
  return list.length ? `,${list.join(',')}` : '';
}
