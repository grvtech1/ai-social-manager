// Zod schema for reels/<reel>/import/clips.json.
// clips.json maps clip IDs to lists of line numbers from the stage voice timeline,
// and records the cover timestamp (seconds).
//   { "clips": { "c1": [1, 2, 3], "c2": [4, 5] }, "cover": 1.5 }
import { z } from 'zod';

export const clipsSchema = z.object({
  /** Map of clip id → array of line numbers from stage/timeline.json lines[].n */
  clips: z.record(
    z.string().regex(/^[a-z][a-z0-9]*$/, 'clip id must start with a letter'),
    z.array(z.number().int().positive()).min(1, 'each clip must have at least one line'),
  ).superRefine((clips, ctx) => {
    const all = Object.values(clips).flat();
    // No duplicate line numbers across clips
    const seen = new Set();
    for (const n of all) {
      if (seen.has(n)) {
        ctx.addIssue({ code: 'custom', message: `line number ${n} appears in more than one clip` });
      }
      seen.add(n);
    }
  }),
  /** Cover event time in seconds (must be >= 0; upper bound checked against stage duration) */
  cover: z.number().finite().nonnegative('cover must be a non-negative number of seconds'),
}).strict();
