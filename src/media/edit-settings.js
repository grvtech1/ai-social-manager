// Validated per-project overrides; Setup remains a reusable default, never mutated by an edit.
import { invalid } from '../core/errors.js';
import { applyCaptionOverride } from './captions.js';

export function withEditSettings(settings, pkg) {
  const edits = pkg?.editSettings;
  if (!edits) return settings;
  const production = { ...settings.production };
  for (const key of ['captions', 'music', 'sfx']) {
    if (!edits[key]) continue;
    const { cues: _cues, lines: _lines, mute, ...override } = edits[key];
    production[key] = { ...production[key], ...override, ...(mute ? { enabled: false } : {}) };
    // a video's kinetic variant changes only that option; Setup's accent, pop and scale stay
    if (key === 'captions' && override.kinetic) production.captions.kinetic = { ...settings.production.captions?.kinetic, ...override.kinetic };
  }
  // Editor 3b: his voice / music / effects trims, read by the sound graph (audio-mix.js); only present when he set one.
  if (edits.mix) {
    const { levelVoice, ...levels } = edits.mix;
    if (levelVoice) production.cleanup = { ...production.cleanup, enabled: true };
    if (Object.keys(levels).length) production.mix = levels;
  }
  return { ...settings, production };
}

export function editedCaptionCues(cues, pkg, duration, issues = null) {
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
  // applyCaptionOverride returns the same reference when the valid list is empty (byte-identical).
  if (!captionOverride?.length) return result;
  // Render-time safety net: skip any override that is now spatially invalid (e.g. an override
  // saved before the command-time checks were added, or an imported package). Log a QC warning
  // instead of failing the whole render so the creator gets a video even with a stale override.
  const valid = captionOverride.filter((o) => {
    const idx = o.cueIndex;
    const startS = o.startMs / 1000;
    const endS = o.endMs / 1000;
    if (endS > duration + 0.001) {
      console.warn(`[QC] captionOverride cueIndex=${idx} skipped — endMs ${o.endMs} ms (${endS.toFixed(3)} s) exceeds video duration ${duration.toFixed(3)} s`);
      return false;
    }
    const prev = result[idx - 1];
    if (prev && startS < prev.end - 0.001) {
      console.warn(`[QC] captionOverride cueIndex=${idx} skipped — overlaps previous cue (prev.end=${prev.end.toFixed(3)} s, override.start=${startS.toFixed(3)} s)`);
      return false;
    }
    const next = result[idx + 1];
    if (next && endS > next.start + 0.001) {
      console.warn(`[QC] captionOverride cueIndex=${idx} skipped — overlaps next cue (next.start=${next.start.toFixed(3)} s, override.end=${endS.toFixed(3)} s)`);
      return false;
    }
    return true;
  });
  const applied = applyCaptionOverride(result, valid, issues);
  if (applied === result) return result;

  // MEDIUM: after anchor matching some overrides may have resolved to different positions.
  // Check the FINAL cue list for pairwise adjacent overlaps. If two applied cues overlap,
  // revert the override on the later cue (higher index) and emit a QC warning.
  let final = applied;
  for (let i = 0; i < final.length - 1; i++) {
    if (final[i].end > final[i + 1].start + 0.001) {
      // Prefer to revert the later cue's override; if the later cue was NOT overridden,
      // revert the earlier one instead (should be rare — safety-net normally catches it).
      const laterOverridden = final[i + 1] !== result[i + 1];
      const idx = laterOverridden ? i + 1 : i;
      console.warn(
        `[QC] captionOverride cueIndex=${idx} skipped — overlaps with adjacent applied override` +
        ` (applied[${i}].end=${final[i].end.toFixed(3)} s > applied[${i + 1}].start=${final[i + 1].start.toFixed(3)} s)`,
      );
      // Find the override that was applied at this position so we can display its stored cueIndex.
      const dropped = valid.find((o) => {
        const c = final[idx];
        return Math.abs(c.start - o.startMs / 1000) < 0.001 && Math.abs(c.end - o.endMs / 1000) < 0.001;
      });
      const displayNum = dropped ? dropped.cueIndex + 1 : idx + 1;
      issues?.push({ text: `Caption edit #${displayNum} not applied — it overlaps another caption at this position`, severity: 'warn', reason: `post-application overlap at position ${idx}` });
      const copy = [...final];
      copy[idx] = result[idx];
      final = copy;
    }
  }
  return final;
}

export function audioFades(track, duration) {
  const list = [];
  const fadeIn = Math.min(track?.fadeIn ?? 0, duration / 2);
  const fadeOut = Math.min(track?.fadeOut ?? 0, duration / 2);
  if (fadeIn > 0) list.push(`afade=t=in:d=${fadeIn}`);
  if (fadeOut > 0) list.push(`afade=t=out:st=${Math.max(0, duration - fadeOut)}:d=${fadeOut}`);
  return list.length ? `,${list.join(',')}` : '';
}
