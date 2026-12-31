// Notes on a finished video, each with its second (Check; src/content/video-notes.js). His words go nowhere else: no AI, no job,
// no log, and no refusal repeats them.
//   GET    /api/content/:id/notes                 -> { versionId, renderId, notes }   (the video on Check now)
//   GET    /api/content/:id/notes/brief           -> { open, text }         (the brief for the maker)
//   POST   /api/content/:id/notes                 { versionId, renderId, second, text, key, sent? }   (renderId: the file he watches;
//                                                 sent: the words of earlier tries of this Save whose answer was lost)
//   PUT    /api/content/:id/notes/:noteId         { text }
//   DELETE /api/content/:id/notes/:noteId
//   POST   /api/content/:id/notes/:noteId/answer  { answer: 'fixed' | 'still' | 'undo', versionId, renderId (null: no film yet), second (for still) }
// Every write answers with the list as GET does.
import { z } from 'zod';
import { paths } from '../config.js';
import { invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { notesBrief } from '../content/video-notes-brief.js';
import { addNote, answerNote, changeNote, openNotes, removeNote, videoOnCheck } from '../content/video-notes.js';
import { ok, readJson } from './http.js';

const MAX_BODY = 20_000;
const tidy = (s) => s.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '').trim();
const Words = z.string().max(4000).transform(tidy).pipe(z.string().min(1).max(500));
const Second = z.number().finite().min(0);
const Id = z.string().regex(/^[\w-]{1,80}$/);
const Add = z.object({ versionId: Id, renderId: Id, second: Second, text: Words, key: z.string().regex(/^[\w-]{8,64}$/), sent: z.array(Words).max(5).optional() }).strict();
const Change = z.object({ text: Words }).strict();
const Answer = z.object({ answer: z.enum(['fixed', 'still', 'undo']), versionId: Id, renderId: Id.nullable(), second: Second.optional() }).strict()
  .refine((a) => a.answer !== 'still' || a.second !== undefined, { path: ['second'] })
  .refine((a) => a.answer !== 'still' || a.renderId !== null, { path: ['renderId'] });
const SAY = Object.freeze({ text: 'Write 1 to 500 characters.', second: 'That second is not inside the video.' });

/** The checked body, or one fixed sentence: never the validator's own words, which may hold what he typed. */
async function read(req, schema) {
  const parsed = schema.safeParse(await readJson(req, MAX_BODY));
  if (parsed.success) return parsed.data;
  throw invalid(SAY[parsed.error.issues[0]?.path[0]] ?? 'This note could not be read.');
}

export function registerVideoNotes(router, { db }) {
  const list = (res, id) => ok(res, { versionId: getItem(db, id).current_version_id, renderId: videoOnCheck(db, id)?.id ?? null, notes: openNotes(db, id) });

  router.get('/api/content/:id/notes', (req, res, { id }) => list(res, id));
  router.get('/api/content/:id/notes/brief', (req, res, { id }) => {
    const { open, text } = notesBrief(db, id, { relativeTo: req.viaPhone ? paths.data : null });
    ok(res, { open, text });
  });
  router.post('/api/content/:id/notes', async (req, res, { id }) => {
    addNote(db, id, await read(req, Add));
    list(res, id);
  });
  router.put('/api/content/:id/notes/:noteId', async (req, res, { id, noteId }) => {
    changeNote(db, id, noteId, (await read(req, Change)).text);
    list(res, id);
  });
  router.del('/api/content/:id/notes/:noteId', (req, res, { id, noteId }) => {
    removeNote(db, id, noteId);
    list(res, id);
  });
  router.post('/api/content/:id/notes/:noteId/answer', async (req, res, { id, noteId }) => {
    answerNote(db, id, noteId, await read(req, Answer));
    list(res, id);
  });
}
