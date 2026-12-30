// What a page says of the files with his words that it shows: each one once, with the number of his answer about it (his-words.js askedNow).
import { z } from 'zod';

const once = (ids) => new Set(ids).size === ids.length;
const NAMED = 'Name each file once';

/** [id], each once. */
export const takeIdsShape = z.array(z.string().min(1).max(80)).max(200).refine(once, NAMED);
/** [{ id, rev }], each file once. */
export const filesShape = z.array(z.object({ id: z.string().min(1).max(80), rev: z.number().int().min(0) }).strict()).max(200).refine((files) => once(files.map((f) => f.id)), NAMED);
/** What the plan page shows (GET .../storyboard `asks`), sent back with a press. */
export const seenShape = z.object({ versionId: z.string().max(80), draftRev: z.number().int().min(0), reader: z.enum(['google', 'here']), files: filesShape }).strict();
