// What the caller may tell the diff about the saved render and the takes. Everything is optional.
import { z } from 'zod';
import { invalid } from '../../core/errors.js';
import { MAX_TRANSCRIPT_WORDS } from '../../media/transcript.js';

const seconds = z.number().finite().min(0).max(36000);
const word = z.object({ text: z.string().max(40), start: seconds, end: seconds });
const scene = z.object({ sceneId: z.string().min(1).max(60), start: seconds, end: seconds }).strict().refine((s) => s.end > s.start, 'A scene ends after it starts');
const cue = z.object({ start: seconds, end: seconds, text: z.string().max(400) }).strict().refine((c) => c.end > c.start, 'A cue ends after it starts');

const anchorPlace = z.object({ wordIdx: z.number().int().nullable(), phrase: z.string().max(2000).nullable() }).strict().nullable();
const effectChange = z.object({ moveUid: z.string().max(60).nullable(), kind: z.enum(['kept', 'moved', 'dropped', 'ambiguous']), old: anchorPlace, new: anchorPlace }).strict();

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
  // What Apply would do to the approved effects: `changes`, `recheck` and `estimated` (counts from the script, not a render) of carryTimeline (src/moves/carry.js).
  effects: z.object({ changes: z.array(effectChange).max(60), recheck: z.boolean(), estimated: z.boolean().optional() }).strict().optional(),
}).strict();

const OVERLAP_EPS = 1e-6;

/** The reasons ctx.scenes cannot be the latest render of `before`: unknown or repeated ids, not in video order, overlapping, cut short. */
function sceneProblems(rows, duration, beforeIds) {
  const problems = [];
  const seen = new Set();
  rows.forEach((row, i) => {
    if (!beforeIds.has(row.sceneId)) problems.push(`point "${row.sceneId}" is not in the first project`);
    if (seen.has(row.sceneId)) problems.push(`point "${row.sceneId}" is listed twice`);
    seen.add(row.sceneId);
    if (i > 0 && row.start < rows[i - 1].end - OVERLAP_EPS) problems.push(`point "${row.sceneId}" starts before the point above it ends`);
  });
  const last = Math.max(0, ...rows.map((r) => r.end));
  if (duration != null && duration < last - OVERLAP_EPS) problems.push(`the duration ${duration} s is shorter than the last point's end ${last} s`);
  return problems;
}

/** Throws unless ctx.scenes is the render of the 'before' project: its ids exist there, in video order, no overlap, within the duration. */
export function checkContextFits(ctx, beforeScenes) {
  const problems = sceneProblems(ctx.scenes ?? [], ctx.duration, new Set(beforeScenes.map((s) => s.id)));
  if (problems.length) throw invalid("The diff context does not belong to the 'before' project (it looks like a render of another version)", problems.map((message) => ({ path: 'scenes', message })));
}

/** The context checked and copied; a malformed one throws a typed error. */
export function parseContext(input = {}) {
  const parsed = contextSchema.safeParse(input);
  if (!parsed.success) throw invalid('The diff context is invalid', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}
