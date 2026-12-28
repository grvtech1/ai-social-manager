// A transcript saved with a recording: what was said, word by word, with times on the
// recording's own clock. The model on this PC cannot follow Hinglish (it hears "aftn mlega" and
// the captions drift), so a transcript from a larger model (e.g. Whisper large-v3 on Kaggle,
// romanised) can be saved with the clip; the render then times scenes and captions from it.
// How its words were timed travels with it: "asr" (a recogniser heard and timed every word),
// "manual" (a person checked them), "estimated" (script words spread over a span) or "mixed".
// Words marked `est` were estimated. Older transcripts without a method are "unspecified". Only
// asr/manual without estimated words may count as heard; valid timestamps alone prove nothing.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

export const MAX_TRANSCRIPT_WORDS = 3000;
export const TIMING_METHODS = ['asr', 'manual', 'estimated', 'mixed'];

const wordSchema = z.object({
  text: z.string().trim().min(1).max(40).refine((t) => !/[<>]/.test(t), 'Words are plain text'),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  est: z.boolean().optional(),
  doubt: z.boolean().optional(), // the recogniser was not sure of this word
  unheard: z.boolean().optional(), // no word: he speaks here and nobody understood what (src/edit/unheard.js)
  maybe: z.string().max(160).optional(), // what he may have said here: he is asked (src/edit/heard-finish.js, ask-spelling.js)
  maybeWords: z.number().int().min(2).max(9).optional(), // from this word on, how many words that is about, when it is more than one
  was: z.string().max(160).optional(), // what was heard, where the app wrote it another way (src/edit/heard-finish.js)
});
const transcriptSchema = z.object({
  source: z.string().trim().min(1).max(120),
  method: z.enum(TIMING_METHODS).optional(),
  // 'file': the words are on the recording file's clock (the picture's). Omitted: on its sound's own clock, which a
  // phone starts a little after the picture (src/edit/levels.js transcriptShift()).
  clock: z.literal('file').optional(),
  words: z.array(wordSchema).min(1, 'The transcript needs at least one word').max(MAX_TRANSCRIPT_WORDS),
});

/** The transcript checked against the recording: plain words, in order, inside its length. */
export function parseTranscript(value, { duration }) {
  const parsed = transcriptSchema.safeParse(value);
  if (!parsed.success) throw invalid(parsed.error.issues.map((i) => i.message).join('; '));
  const { source, method, clock, words } = parsed.data;
  words.forEach((w, i) => {
    if (w.end < w.start) throw invalid(`Word ${i + 1} ("${w.text}") ends before it starts`);
    if (i && w.start < words[i - 1].start) throw invalid(`Word ${i + 1} ("${w.text}") is not in order`);
    if (w.end > duration + 0.5) throw invalid(`Word ${i + 1} ("${w.text}") ends past the end of the recording`);
  });
  const estimated = words.filter((w) => w.est).length;
  if (estimated && (method === 'asr' || method === 'manual')) throw invalid(`${estimated} word(s) are marked estimated, so the method cannot be "${method}"; use "mixed" or "estimated"`);
  // The stored form is exactly what was given (no invented method), so it parses again on reading.
  return { source, ...(method ? { method } : {}), ...(clock ? { clock } : {}), words };
}

/** How a transcript's times were made: { source, method, words, estimatedWords, heard }. */
export function transcriptProvenance({ source, method, words }) {
  const estimatedWords = words.filter((w) => w.est).length;
  const how = method ?? 'unspecified';
  return { source, method: how, words: words.length, estimatedWords, heard: (how === 'asr' || how === 'manual') && estimatedWords === 0 };
}

/** What a recording's saved transcript says ({ text, words, provenance, clock }), or null without a valid one. */
export function savedTranscript(asset) {
  const saved = parseJson(asset?.meta_json, null)?.transcript;
  if (!saved) return null;
  try {
    const t = parseTranscript(saved, { duration: Infinity });
    return { text: t.words.map((w) => w.text).join(' '), words: t.words, provenance: transcriptProvenance(t), clock: t.clock ?? null };
  } catch {
    return null;
  }
}
