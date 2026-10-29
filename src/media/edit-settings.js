// Validated per-project overrides; Setup remains a reusable default, never mutated by an edit.
import { invalid } from '../core/errors.js';
import { applyCaptionOverride } from './captions.js';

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
  const customCues = pkg?.editSettings?.captions?.cues;
  const captionOverride = pkg?.editSettings?.captionOverride;

  // When neither custom cues nor override is present, return the original array reference so
  // buildAss/buildKineticAss output is byte-identical (hard rule: no override → no diff).
  if (!customCues && !captionOverride?.length) return cues;

  let result = cues;
  if (customCues) {
    let previous = 0;
    result = customCues.map((cue, i) => {
      if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < previous || cue.end <= cue.start || cue.end > duration + 0.001 || typeof cue.text !== 'string' || !cue.text.trim()) throw invalid(`Caption ${i + 1} must have readable text and ordered times inside this render`);
      previous = cue.end;
      return { start: cue.start, end: cue.end, text: cue.text.trim() };
    });
  }

  // Slice 4 (M2): apply per-cue time and text overrides on top of whichever cues array was resolved.
  // applyCaptionOverride returns the same reference when captionOverride is empty (byte-identical).
  if (!captionOverride?.length) return result;
  const applied = applyCaptionOverride(result, captionOverride);
  // Render-time validation: override times must be inside the video, and must not cross the
  // boundary of a neighbouring cue in the resolved list.
  const map = new Map(captionOverride.map((o) => [o.cueIndex, o]));
  for (const [idx, o] of map.entries()) {
    const startS = o.startMs / 1000;
    const endS = o.endMs / 1000;
    if (endS > duration + 0.001) throw invalid(`Caption override ${idx + 1} extends beyond the video length — it must stay inside this render`);
    const prev = result[idx - 1];
    if (prev && startS < prev.end - 0.001) throw invalid(`Caption override ${idx + 1} overlaps the adjacent caption before it — adjust the neighbouring cue times first`);
    const next = result[idx + 1];
    if (next && endS > next.start + 0.001) throw invalid(`Caption override ${idx + 1} overlaps the adjacent caption after it — adjust the neighbouring cue times first`);
  }
  return applied;
}

export function audioFades(track, duration) {
  const list = [];
  const fadeIn = Math.min(track?.fadeIn ?? 0, duration / 2);
  const fadeOut = Math.min(track?.fadeOut ?? 0, duration / 2);
  if (fadeIn > 0) list.push(`afade=t=in:d=${fadeIn}`);
  if (fadeOut > 0) list.push(`afade=t=out:st=${Math.max(0, duration - fadeOut)}:d=${fadeOut}`);
  return list.length ? `,${list.join(',')}` : '';
}
