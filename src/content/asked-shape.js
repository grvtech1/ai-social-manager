// What a page says of the files with his words that it shows: each one once, with the number of his answer about it (his-words.js askedNow).
import { z } from 'zod';
import { invalid } from '../core/errors.js';

const once = (ids) => new Set(ids).size === ids.length;
const NAMED = 'Name each file once';

/** [id], each once. */
export const takeIdsShape = z.array(z.string().min(1).max(80)).max(200).refine(once, NAMED);
/** [{ id, rev }], each file once. */
export const filesShape = z.array(z.object({ id: z.string().min(1).max(80), rev: z.number().int().min(0) }).strict()).max(200).refine((files) => once(files.map((f) => f.id)), NAMED);
/** The mark of the takes that a page got (askedNow `takes`). */
export const markShape = z.string().min(1).max(80);
const page = { versionId: z.string().max(80), reader: z.enum(['google', 'here']), files: filesShape, takes: markShape };
/** What a page about the takes shows, with the mark of his answers about them and who it says reads the words (his-words.js takesPage: `asks` of GET .../takes and of the first edit's offer), sent back with a press. */
export const pageShape = z.object({ ...page, told: markShape.optional(), shown: z.enum(['google', 'here', 'none']).optional() }).strict();
/** The same of a page whose press may read the draft (GET .../storyboard `asks`). */
export const seenShape = z.object({ ...page, draftRev: z.number().int().min(0) }).strict();

/** What the page says it showed; null when it says nothing. */
export function seenOf(shape, asks) {
  if (asks === undefined) return null;
  const seen = shape.safeParse(asks);
  if (!seen.success) throw invalid('Say which edit this page shows, and each file once.');
  return seen.data;
}
