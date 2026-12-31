// Notes on a finished video, each with its second ("at 0:23 change this"), for whoever makes the next version. Kept in `feedback`
// (source 'note'): it has the video, version, render and his words already; the second, the sentence said then and open or answered
// are in detail_json, so there is no new table. Changing and removing are an UPDATE and a DELETE of that one row, and nothing else
// removes one: not a new version, not a new render. His words go to no AI, no log, no audit row and no error message.
import fs from 'node:fs';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { ownedMediaFile, parseCaptionFile } from './editor-preview.js';
import { getItem, getVersion, latestRender } from './store.js';
import { sentenceAt } from './video-notes-said.js';

export const MAX_OPEN = 100;
const MAX_CAPTION_BYTES = 2e6;
const OPEN = "source = 'note' AND json_extract(detail_json, '$.state') = 'open'";

function noteOut(row) {
  const detail = parseJson(row.detail_json, {});
  return {
    id: row.id, versionId: row.version_id, versionNo: row.version_no ?? null, renderId: row.render_id,
    second: detail.second, text: row.text, said: detail.said ?? null, saidHow: detail.how ?? null,
  };
}

/** The file Check plays now: the newest finished one of the video's newest version. A note of any other film is an earlier video's. */
export const videoOnCheck = (db, contentId) => latestRender(db, getItem(db, contentId).current_version_id) ?? null;

/** New words for the title or the caption give a new version with the very same film: what he noted on it is still about what he sees. */
const sameFilm = (render, now) => Boolean(render && now) && (render.id === now.id || (Boolean(render.video_sha256) && render.video_sha256 === now.video_sha256));

/** Every open note of a video: those of the film on Check first, then the newest version's, then the newest file's; each film's by time. */
export function openNotes(db, contentId) {
  const now = videoOnCheck(db, contentId);
  const place = now && { versionId: now.version_id, versionNo: db.get('SELECT version_no FROM content_versions WHERE id = ?', now.version_id)?.version_no ?? null, renderId: now.id };
  const notes = db.all(
    `SELECT f.*, v.version_no, r.video_sha256 FROM feedback f LEFT JOIN content_versions v ON v.id = f.version_id LEFT JOIN renders r ON r.id = f.render_id
     WHERE f.content_id = ? AND f.source = 'note' AND json_extract(f.detail_json, '$.state') = 'open'
     ORDER BY v.version_no DESC, r.created_at DESC, r.rowid DESC, json_extract(f.detail_json, '$.second'), f.created_at, f.rowid`, contentId,
  ).map((row) => (sameFilm({ id: row.render_id, video_sha256: row.video_sha256 }, now) ? { ...noteOut(row), ...place } : noteOut(row)));
  const here = (note) => note.renderId === now?.id;
  return [...notes.filter(here).toSorted((a, b) => a.second - b.second), ...notes.filter((n) => !here(n))];
}

/** The finished video the second is counted on. `renderId` = the file on his screen (a version can be made again); without it, the newest. */
function videoOf(db, versionId, renderId = null) {
  const render = renderId
    ? db.get("SELECT * FROM renders WHERE id = ? AND version_id = ? AND status = 'succeeded'", renderId, versionId)
    : latestRender(db, versionId);
  if (!render || !(render.duration_s > 0)) throw conflict('This video has no finished file to put a note on.');
  return render;
}

function inside(render, second) {
  if (!(Number.isFinite(second) && second >= 0 && second <= render.duration_s)) throw invalid('That second is not inside the video.');
}

/** { said, how } at that second. A script or caption file that cannot be read costs only the sentence, never the note. */
function saidAt(db, versionId, render, second) {
  try {
    const file = render.srt_path;
    const cues = ownedMediaFile(file) && fs.statSync(file).size <= MAX_CAPTION_BYTES ? parseCaptionFile(fs.readFileSync(file, 'utf8')) : null;
    const timings = parseJson(render.timings_json, {}) ?? {};
    return sentenceAt({ timed: timings.importTimeline?.captions, cues, timings, pkg: getVersion(db, versionId).package, duration: render.duration_s, second });
  } catch {
    return { said: null, how: null };
  }
}

const byId = (db, id) => noteOut(db.get('SELECT f.*, v.version_no FROM feedback f LEFT JOIN content_versions v ON v.id = f.version_id WHERE f.id = ?', id));

function insert(db, { contentId, versionId, render, text, second, dedupeKey, from = null }) {
  const id = newId('fb');
  const detail = { state: 'open', second, ...saidAt(db, versionId, render, second), ...(from ? { from } : {}) };
  db.run(
    `INSERT INTO feedback (id, content_id, version_id, render_id, source, rating, text, tags_json, detail_json, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, 'note', NULL, ?, '[]', ?, ?, ?)`,
    id, contentId, versionId, render.id, text, JSON.stringify(detail), dedupeKey, nowIso(),
  );
  return id;
}

const update = (db, id, text, detail) => db.run('UPDATE feedback SET text = ?, detail_json = ? WHERE id = ?', text, JSON.stringify({ ...detail, changedAt: nowIso() }), id);

/** The same Save again, after an answer that was lost: the note takes what he sends now (his words, the second, the video). */
function resend(db, row, { versionId, render, text, second }) {
  const detail = parseJson(row.detail_json, {});
  if (row.text === text && detail.second === second && row.render_id === render.id) return;
  db.run('UPDATE feedback SET version_id = ?, render_id = ?, text = ?, detail_json = ? WHERE id = ?', versionId, render.id, text,
    JSON.stringify({ ...detail, second, ...saidAt(db, versionId, render, second), changedAt: nowIso() }), row.id);
}

/**
 * The open note an earlier try of this Save made, or the free key for it. `words` = what he sends now and what those tries sent. A note
 * answered meanwhile, or saying anything else by now (another tab saved it, he changed it in the list), is left as it is: this is a new note.
 */
function pressed(db, key, words) {
  const same = db.get('SELECT * FROM feedback WHERE dedupe_key = ?', key);
  if (!same) return { key, row: null };
  const mine = parseJson(same.detail_json, {}).state === 'open' && words.includes(same.text);
  return mine ? { key, row: same } : pressed(db, `${key}:after:${same.id}`, words);
}

/** The note's row when it is this video's; null when there is no such note any more. Another video's note is never touched. */
function rowOf(db, contentId, noteId) {
  getItem(db, contentId);
  const row = db.get("SELECT * FROM feedback WHERE id = ? AND source = 'note'", noteId);
  if (row && row.content_id !== contentId) throw notFound('Note');
  return row ?? null;
}

/**
 * Keep a note on the video he watches (`versionId`, `renderId`) at `second`. `key` names one press of Save: the same key again is the
 * same note, with what he sends now if he changed it after a save whose answer was lost (`sent` = the words of those tries).
 */
export function addNote(db, contentId, { versionId, renderId = null, second, text, key, sent = [] }) {
  getItem(db, contentId);
  if (!db.get('SELECT 1 FROM content_versions WHERE id = ? AND content_id = ?', versionId, contentId)) throw notFound('Version');
  const render = videoOf(db, versionId, renderId);
  inside(render, second);
  return db.tx(() => {
    const { key: dedupeKey, row: same } = pressed(db, `note:${contentId}:${key}`, [text, ...sent]);
    if (same) {
      resend(db, same, { versionId, render, text, second });
      return byId(db, same.id);
    }
    if (db.get(`SELECT COUNT(*) AS n FROM feedback WHERE content_id = ? AND ${OPEN}`, contentId).n >= MAX_OPEN) {
      throw new AppError('notes_full', `This video already has ${MAX_OPEN} open notes.`, { status: 409 });
    }
    return byId(db, insert(db, { contentId, versionId, render, text, second, dedupeKey }));
  });
}

/** New words for an open note; its second stays. */
export function changeNote(db, contentId, noteId, text) {
  const row = rowOf(db, contentId, noteId);
  if (!row) throw notFound('Note');
  const detail = parseJson(row.detail_json, {});
  if (detail.state !== 'open') throw conflict('This note was already answered.');
  update(db, row.id, text, detail);
  return byId(db, row.id);
}

/** His press on Remove; a second press finds nothing and is no error. */
export function removeNote(db, contentId, noteId) {
  const row = rowOf(db, contentId, noteId);
  if (row) db.run('DELETE FROM feedback WHERE id = ?', row.id);
}

/**
 * A note of an earlier video, seen on the newest one (`versionId`, `renderId` = the file on his screen): 'fixed' closes it and 'undo'
 * takes that back; 'still' carries it over at `second`, the place he is looking at. The old note is kept, answered.
 */
export function answerNote(db, contentId, noteId, { answer, versionId, renderId = null, second }) {
  const item = getItem(db, contentId);
  db.tx(() => {
    const row = rowOf(db, contentId, noteId);
    if (!row) throw notFound('Note');
    const detail = parseJson(row.detail_json, {});
    if (answer === 'undo') {
      if (detail.state === 'carried') throw conflict('This note was already answered.');
      if (detail.state === 'fixed') update(db, row.id, row.text, { ...detail, state: 'open', answeredOn: undefined });
      return;
    }
    if (detail.state !== 'open') return; // the second press of a double press
    const now = videoOnCheck(db, contentId);
    if (sameFilm(db.get('SELECT id, video_sha256 FROM renders WHERE id = ?', row.render_id), now)) throw conflict('This note is about the video you see now: change it or remove it.');
    // no film of the newest version (new words on a posted video): the note can be closed, only "still there" needs a film to stand on
    if (versionId !== item.current_version_id || (now ? renderId && renderId !== now.id : answer === 'still')) throw new AppError('version_stale', 'A newer video has arrived. Reload to see it.', { status: 409 });
    if (answer === 'still') {
      const render = videoOf(db, versionId, now.id);
      inside(render, second);
      insert(db, { contentId, versionId, render, text: row.text, second, dedupeKey: `note-still:${row.id}`, from: row.id });
    }
    update(db, row.id, row.text, { ...detail, state: answer === 'still' ? 'carried' : 'fixed', answeredOn: versionId });
  });
}
