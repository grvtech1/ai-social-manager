// What the caller may tell the diff about the saved render and the takes. Everything is optional.
import { z } from 'zod';
import { invalid } from '../../core/errors.js';
import { MAX_TRANSCRIPT_WORDS } from '../../media/transcript.js';

const seconds = z.number().finite().min(0).max(36000);
const word = z.object({ text: z.string().max(40), start: seconds, end: seconds });
const scene = z.object({ sceneId: z.string().min(1).max(60), start: seconds, end: seconds }).strict().refine((s) => s.end > s.start, 'A scene ends after it starts');
const cue = z.object({ start: seconds, end: seconds, text: z.string().max(400) }).strict().refine((c) => c.end > c.start, 'A cue ends after it starts');

const contextSchema = z.object({
  // Old video clock: the points of the latest render of the BASE version (a render of another version must not be passed).
  scenes: z.array(scene).max(12).optional(),
  // Length of that render in seconds; defaults to the end of its last point.
  duration: seconds.positive().optional(),
  // Saved transcript words per take, on the take's own clock.
  takeWords: z.record(z.string().max(60), z.array(word).max(MAX_TRANSCRIPT_WORDS)).optional(),
  // The caption cues of that render, in seconds.
  cues: z.array(cue).max(2000).optional(),
  // The pace used when a video has none of its own (Setup's).
  defaultSpeed: z.number().min(1).max(1.05).optional(),
}).strict();

/** The context checked and copied; a malformed one throws a typed error. */
export function parseContext(input = {}) {
  const parsed = contextSchema.safeParse(input);
  if (!parsed.success) throw invalid('The diff context is invalid', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}
