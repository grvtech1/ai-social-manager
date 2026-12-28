// Scene and word timing for your own recordings (voice upload, camera or avatar clip).
//  1. hearRecording: Whisper word timestamps (on this PC).
//  2. timeFromHeard: scenes from the markers you set while recording ("next point"), or by
//     matching the script; plus what you actually said per scene, for captions.
// Fallback (model unavailable, offline, or the recording strays far from the script without
// markers): split by word count — QC then asks you to check the captions by eye.
import { alignScript, scenesFromMarkers, spokenPerScene } from './align.js';
import { DEFAULT_WHISPER_MODEL, transcribeWords, whisperDisabled } from './asr.js';
import { transcribeDeepgram } from './asr-deepgram.js';
import { sentenceWordTimes, alignScenes } from './sentence-timing.js';
import { remapTime } from './tighten.js';

const MIN_COVERAGE = 0.5;

export function estimateTiming(scenes, total) {
  const weights = scenes.map((s) => s.narration.split(/\s+/).filter(Boolean).length);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const durations = weights.map((w) => (total * w) / sum);
  return { method: 'estimated_from_word_count', durations, words: null, spoken: null, coverage: null };
}

/**
 * Transcribe a recording; never throws (returns { heard: null, note } when unavailable).
 * Timing method "deepgram" (with the key in Secrets): Deepgram Nova-3 first (Hinglish, romanised, script terms
 * boosted), the PC's Whisper if it fails. "whisper": the PC's Whisper only. "estimate": no speech recognition.
 */
export async function hearRecording({ wav, language, settings, log = () => {}, transcribe = transcribeWords, secrets = null, keyterms = [], deepgram = transcribeDeepgram }) {
  if (settings.production.timing?.method === 'deepgram') {
    try {
      const apiKey = secrets ? await secrets.get('deepgram_api_key') : null;
      if (apiKey) {
        const t0 = Date.now();
        const heard = await deepgram(wav, { apiKey, keyterms });
        log(`speech recognised by ${heard.engine}: ${heard.words.length} words (${Math.round((Date.now() - t0) / 1000)}s)`);
        return { heard, note: null };
      }
      log('timing is set to Deepgram but its key is not in Secrets; using the PC\'s Whisper', null, 'warn');
    } catch (err) {
      log(`Deepgram unavailable (${String(err.message).slice(0, 200)}); using the PC's Whisper`, null, 'warn');
    }
  }
  if (whisperDisabled(settings)) return { heard: null, note: null };
  try {
    const t0 = Date.now();
    const model = settings.production.timing?.whisperModel || DEFAULT_WHISPER_MODEL;
    // Hinglish/Hindi: transcribe as Hindi. Left to auto-detect, Whisper tends to TRANSLATE into
    // English, and translated word times do not follow the real speech.
    const whisperLanguage = { en: 'english', hi: 'hindi', hinglish: 'hindi' }[language] ?? null;
    const heard = await transcribe(wav, { language: whisperLanguage, model, ...(settings.production.timing?.method === 'faster-whisper' ? { engine: 'faster-whisper' } : {}) });
    log(`speech recognised: ${heard.words.length} words (${Math.round((Date.now() - t0) / 1000)}s)`);
    return { heard, note: null };
  } catch (err) {
    // The raw error (may contain local paths) stays in the render log; QC and the phone get a plain note.
    log(`speech timing unavailable (${err.message}); using word-count timing`, null, 'warn');
    return { heard: null, note: 'speech recognition was unavailable; see the render log', error: err };
  }
}

/**
 * When you spoke in your own words without pressing "next point" (e.g. a phone camera clip)
 * and the script cannot be matched, split scenes at your longest pauses between points.
 * Returns markers (seconds) or null when the script matches well enough on its own.
 */
export function markersFromPauses(heard, scenes, total) {
  if (!heard?.words?.length || scenes.length < 2) return null;
  if (alignScript(scenes, heard.words, total).coverage >= MIN_COVERAGE) return null;
  const ws = heard.words.filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
  if (ws.length < scenes.length * 2) return null;
  const gaps = ws.slice(1).map((w, i) => ({ at: (ws[i].end + w.start) / 2, len: w.start - ws[i].end }));
  const picked = gaps.sort((a, b) => b.len - a.len).slice(0, scenes.length - 1).map((g) => g.at).sort((a, b) => a - b);
  return picked.length === scenes.length - 1 ? picked : null;
}

const validMarkers = (markers, sceneCount, total) => Array.isArray(markers) && markers.length === sceneCount - 1 && markers.every((m, i) => m > 0 && m < total && (!i || m > markers[i - 1]));

/**
 * @returns {{ method, durations, words, spoken, coverage, unheardScenes?, heardText?, note? }}
 * `words`: per scene, script-aligned word times (for reveals); `spoken`: per scene, what you said.
 */
export function timeFromHeard({ heard, total, scenes, markers = null, note: givenNote = null }) {
  const useMarkers = validMarkers(markers, scenes.length, total);
  const note = markers && !useMarkers ? [givenNote, `your ${markers.length} point marker(s) did not fit the ${scenes.length} scenes of this recording, so scenes were timed from your words`].filter(Boolean).join('; ') : givenNote;
  if (!heard) {
    if (!useMarkers) return { ...estimateTiming(scenes, total), note };
    const bounds = [0, ...markers, total];
    return { method: 'markers', durations: scenes.map((_, i) => bounds[i + 1] - bounds[i]), words: null, spoken: null, coverage: null, note };
  }
  const aligned = alignScript(scenes, heard.words, total);
  const heardText = heard.text.slice(0, 2000);
  if (useMarkers) {
    const byMarker = scenesFromMarkers(scenes.length, markers, total, aligned.spokenDisplay);
    return {
      method: 'markers',
      durations: byMarker.map((s) => Math.max(0.05, s.end - s.start)),
      words: byMarker.map((s) => s.words),
      spoken: byMarker.map((s) => s.words),
      coverage: aligned.coverage,
      unheardScenes: byMarker.map((s, i) => (s.words.length ? -1 : i)).filter((i) => i >= 0),
      heardText,
      note,
    };
  }
  if (aligned.coverage < MIN_COVERAGE) {
    return { ...estimateTiming(scenes, total), coverage: aligned.coverage, heardText, note: [note, `only ${Math.round(aligned.coverage * 100)}% of the script was heard in the recording; use talking-points mode (it marks each scene) when you speak in your own words`].filter(Boolean).join('; ') };
  }
  return {
    method: 'whisper_aligned',
    // Exact scene lengths from the recording: the video timeline stays on the audio clock.
    durations: aligned.scenes.map((s) => Math.max(0.05, s.end - s.start)),
    words: aligned.scenes.map((s) => s.words),
    spoken: spokenPerScene(aligned.scenes, aligned.spokenDisplay),
    coverage: aligned.coverage,
    unheardScenes: aligned.heardPerScene.map((h, i) => (h < 0.34 ? i : -1)).filter((i) => i >= 0),
    heardText,
    note,
  };
}

export async function timeRecording({ wav, total, scenes, language, settings, markers = null, log = () => {}, transcribe = transcribeWords }) {
  const { heard, note } = await hearRecording({ wav, language, settings, log, transcribe });
  return timeFromHeard({ heard, total, scenes, markers, note });
}

/**
 * Compute per-scene script word times from measured pauses (on the ORIGINAL timeline),
 * then remap through jump-cut segments. Used when timing method is markers or estimated.
 *
 * @param {{ scenes, total, markers, pauses, segs }} opts
 *   total: original recording duration; markers: original-timeline marker times (or null);
 *   pauses: original-timeline pauses; segs: kept segments from planCuts (or null = no cuts).
 * @returns {{ scriptWords: Array<Array<{text,start,end}>|null> }} per-scene word arrays on tightened timeline
 */
export function applyScriptWords({ scenes, total, markers, pauses, segs }) {
  const hasMarkers = validMarkers(markers, scenes.length, total);
  let rawWords = null;

  if (hasMarkers) {
    // Time each scene's sentences within its marker window
    const bounds = [0, ...markers, total];
    rawWords = scenes.map((sc, i) =>
      sentenceWordTimes({ narration: sc.narration, start: bounds[i], end: bounds[i + 1], pauses })
    );
  } else {
    // Try aligning all scenes together using pause detection
    const aligned = alignScenes({ scenes, total, pauses });
    if (!aligned) return { scriptWords: scenes.map(() => null) };
    rawWords = aligned.words;
  }

  if (!rawWords) return { scriptWords: scenes.map(() => null) };

  // Remap through jump cuts and clamp to [0, tightened total]
  const tightened = segs ? segs.reduce((a, [s, e]) => a + (e - s), 0) : total;
  const scriptWords = rawWords.map((ws) => {
    if (!ws) return null;
    let prevEnd = 0;
    return ws.map((w) => {
      const s = segs ? remapTime(w.start, segs) : w.start;
      const e = segs ? remapTime(w.end, segs) : w.end;
      const start = Math.max(prevEnd, Math.min(s, tightened));
      const end = Math.max(start, Math.min(e, tightened));
      prevEnd = end;
      return { text: w.text, start, end };
    });
  });

  return { scriptWords };
}
