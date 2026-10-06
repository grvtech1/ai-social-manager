// A transcript saved with a recording: what was said, word by word, with times on the
// recording's own clock. The model on this PC cannot follow Hinglish (it hears "aftn mlega" and
// the captions drift), so a transcript from a larger model (e.g. Whisper large-v3 on Kaggle,
// romanised) can be saved with the clip; the render then times scenes and captions from it.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

export const MAX_TRANSCRIPT_WORDS = 3000;

const wordSchema = z.object({
  text: z.string().trim().min(1).max(40).refine((t) => !/[<>]/.test(t), 'Words are plain text'),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
});
const transcriptSchema = z.object({
  source: z.string().trim().min(1).max(120),
  words: z.array(wordSchema).min(1, 'The transcript needs at least one word').max(MAX_TRANSCRIPT_WORDS),
});

/** The transcript checked against the recording: plain words, in order, inside its length. */
export function parseTranscript(value, { duration }) {
  const parsed = transcriptSchema.safeParse(value);
  if (!parsed.success) throw invalid(parsed.error.issues.map((i) => i.message).join('; '));
  const { source, words } = parsed.data;
  words.forEach((w, i) => {
    if (w.end < w.start) throw invalid(`Word ${i + 1} ("${w.text}") ends before it starts`);
    if (i && w.start < words[i - 1].start) throw invalid(`Word ${i + 1} ("${w.text}") is not in order`);
    if (w.end > duration + 0.5) throw invalid(`Word ${i + 1} ("${w.text}") ends past the end of the recording`);
  });
  return { source, words };
}

/** What a recording's saved transcript heard ({ text, words }), or null without a valid one. */
export function savedTranscript(asset) {
  const saved = parseJson(asset?.meta_json, null)?.transcript;
  if (!saved) return null;
  try {
    const { words } = parseTranscript(saved, { duration: Infinity });
    return { text: words.map((w) => w.text).join(' '), words };
  } catch {
    return null;
  }
}
