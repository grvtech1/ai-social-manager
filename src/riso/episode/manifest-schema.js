// Zod schema for the per-reel episode.json that Claude writes (PLAN §4.5).
// All path fields are relative to the reel folder and may not escape it:
//   - no absolute paths (no leading / or drive letter)
//   - no backslash separators (this is a cross-platform JSON file)
//   - no .. segments anywhere in the path
// The schema validates on every read; nothing in it is executed by the app.
import { z } from 'zod';

/** Windows device names that must not appear as a path segment (case-insensitive, with or without extension). */
const DEVICE_RE = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A relative path that stays inside its parent folder. */
const relPath = z.string()
  .min(1)
  .max(260, 'Path must not exceed 260 characters')
  .refine((v) => !v.startsWith('/'), 'Path must not be absolute')
  .refine((v) => !/^[A-Za-z]:/.test(v), 'Path must not start with a drive letter')
  .refine((v) => !v.includes('\\'), 'Path must use forward slashes only')
  .refine((v) => /^[A-Za-z0-9._\-/]+$/.test(v), 'Path may only contain letters, digits, dots, underscores, hyphens and forward slashes')
  .refine((v) => {
    // Reject any segment that is empty, exactly ".", or starts with ".."
    const parts = v.split('/');
    return !parts.some((p) => p === '' || p === '.' || p === '..' || p.startsWith('..'));
  }, 'Path must not contain empty, dot-only, or .. segments')
  .refine((v) => {
    const parts = v.split('/');
    return !parts.some((p) => DEVICE_RE.test(p));
  }, 'Path must not contain Windows device names (con, nul, prn, aux, com1, lpt1, …)');

/** The slug follows reel folder naming: lowercase letters, digits, and hyphens only. No leading/trailing hyphen. */
const slug = z.string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/, 'Slug must be lowercase letters, digits and hyphens only');

export const episodeSchema = z.object({
  // Identity
  series: z.string().min(1).max(120),
  number: z.number().int().positive(),
  title: z.string().min(1).max(200),
  slug,
  // the video and script version a folder was made from ("Riso reel" on the video page); a folder made by hand has neither
  contentId: z.string().min(1).max(120).optional(),
  versionId: z.string().min(1).max(120).optional(),

  // Files Claude writes — relative paths only
  script: relPath,     // research/script_v1.md  — numbered lines
  units: relPath,      // voice/job-inputs/units_v1.json — Devanagari voice units
  lineMap: relPath.optional(),   // voice/job-inputs/line_map.json (optional)
  pick: relPath.optional(),      // voice/pick.json
  stage: relPath,      // stage/episode.js — the scene code entry point
  importDef: relPath,  // import/import_def.json — filing spec
  clips: relPath,      // import/clips.json
  sources: relPath.optional(),   // research/sources_v1.md
  cover: relPath.optional(),     // COVER-*.png
  credits: relPath.optional(),   // stage/CREDITS
});

/** Parse and validate episode.json content; throws a Zod error on failure. */
export function parseEpisodeManifest(raw) {
  return episodeSchema.parse(raw);
}

/** Safe-parse that returns {success, data, error} without throwing. */
export function safeParseEpisodeManifest(raw) {
  return episodeSchema.safeParse(raw);
}
