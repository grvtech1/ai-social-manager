// Set aside: unfinished work he does not want on Home and Videos. Nothing is deleted, moved or re-dated: one row of the
// settings table says which pieces he set aside, and in which state and version they were. A piece stops being aside by
// itself when anything happens to it (a job, a post, a new version, file or state), and with one press on "Bring back".
// Only his press writes here.
import { conflict, invalid, notFound } from '../core/errors.js';
import { nowIso, parseJson } from '../core/util.js';

const KEY = 'set_aside';
export const OLD_DAYS = 30;
const UNFINISHED = new Set(['idea', 'researched', 'scripted', 'rendered', 'review_required', 'approved', 'failed', 'rejected', 'expired']);
const HIS_RECORDING = "('take_video', 'presenter_video', 'audio_narration')";

const readMarks = (db) => parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', KEY)?.value_json, {}) ?? {};
const writeMarks = (db, marks) => db.run(
  'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  KEY, JSON.stringify(marks), nowIso(),
);

const later = (...dates) => dates.filter(Boolean).sort().at(-1) ?? null;

/** What the whole list needs, in one query: jobs, posts, videos, files, saved changes in Edit, plan dates; and his marks. */
function factsOf(db) {
  const rows = db.all(
    `SELECT 'busy' AS fact, json_extract(payload_json, '$.contentId') AS id, '1' AS value FROM jobs WHERE status IN ('queued', 'running', 'paused')
     UNION ALL SELECT 'stopped', json_extract(payload_json, '$.contentId'), MAX(updated_at) FROM jobs WHERE status = 'failed' GROUP BY 2
     UNION ALL SELECT 'edit', content_id, updated_at FROM edit_drafts WHERE cursor > 0
     UNION ALL SELECT 'posted', content_id, '1' FROM posts WHERE state NOT IN ('failed', 'cancelled')
     UNION ALL SELECT 'made', version_id, '1' FROM renders WHERE status = 'succeeded'
     UNION ALL SELECT 'recorded', content_id, '1' FROM assets WHERE content_id IS NOT NULL AND kind IN ${HIS_RECORDING}
     UNION ALL SELECT 'file', content_id, MAX(created_at) FROM assets WHERE content_id IS NOT NULL GROUP BY content_id
     UNION ALL SELECT 'version', content_id, MAX(created_at) FROM content_versions GROUP BY content_id
     UNION ALL SELECT 'slot', content_id, MAX(date) FROM calendar_slots WHERE content_id IS NOT NULL AND status != 'skipped' GROUP BY content_id
     UNION ALL SELECT 'marks', NULL, value_json FROM settings WHERE key = ?`, KEY);
  const f = { busy: new Map(), stopped: new Map(), edit: new Map(), posted: new Map(), made: new Map(), recorded: new Map(), file: new Map(), version: new Map(), slot: new Map(), marks: {} };
  for (const r of rows) {
    if (r.fact === 'marks') f.marks = parseJson(r.value, {}) ?? {};
    else f[r.fact].set(r.id, r.value);
  }
  return f;
}

/** Is this piece aside now? The mark holds only while nothing has happened to it since. */
const holds = (mark, item, f) => Boolean(mark) && UNFINISHED.has(item.state) && mark.state === item.state
  && mark.versionId === (item.current_version_id ?? null) && !f.busy.has(item.id) && !f.posted.has(item.id)
  && !(later(f.file.get(item.id), f.edit.get(item.id), f.stopped.get(item.id)) > mark.at);

/**
 * For each row of the list, null for work that is finished or out, else { at, canSetAside, old, planned, ready,
 * recording }. at: when he set it aside (null: it is not aside). planned: 'YYYY-MM-DD' or null. old: untouched for 30
 * days, no job and no plan date still to come (what "Set aside old ones" offers).
 */
export function asideOf(db, items, now = new Date()) {
  const f = factsOf(db);
  const cutoff = new Date(now.getTime() - OLD_DAYS * 86_400_000).toISOString();
  const today = now.toISOString().slice(0, 10);
  return new Map(items.map((item) => {
    if (!UNFINISHED.has(item.state) || f.posted.has(item.id)) return [item.id, null];
    const at = holds(f.marks[item.id], item, f) ? f.marks[item.id].at : null;
    const planned = later(item.scheduled_at?.slice(0, 10), f.slot.get(item.id));
    const busy = f.busy.has(item.id);
    const touched = later(item.updated_at, f.file.get(item.id), f.version.get(item.id), f.edit.get(item.id));
    const old = !busy && !at && touched < cutoff && !(planned && planned >= today);
    return [item.id, { at, canSetAside: !busy, old, planned, ready: f.made.has(item.current_version_id), recording: f.recorded.has(item.id) }];
  }));
}

/** The list's rows plus the pieces he set aside that its row limit would drop: they must stay reachable. */
export function withAside(db, rows) {
  const have = new Set(rows.map((r) => r.id));
  const extra = Object.keys(readMarks(db)).filter((id) => !have.has(id));
  if (!extra.length) return rows;
  const more = db.all(`SELECT * FROM content_items WHERE state != 'cancelled' AND id IN (${extra.map(() => '?').join(',')})`, ...extra);
  return [...rows, ...more.map((r) => ({ ...r, targetPlatforms: parseJson(r.target_platforms_json, []) }))];
}

const idsOf = (ids) => {
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((id) => typeof id !== 'string' || !id)) throw invalid('Choose the videos first');
  return [...new Set(ids)];
};

/** His press: all of them or none. A piece the app is working on, or one already posted, is refused. */
export function setAside(db, ids) {
  const wanted = idsOf(ids);
  const f = factsOf(db);
  return db.tx(() => {
    const marks = readMarks(db);
    const at = nowIso();
    const added = Object.fromEntries(wanted.map((id) => {
      const item = db.get('SELECT id, state, current_version_id FROM content_items WHERE id = ?', id);
      if (!item) throw notFound('Video');
      if (f.busy.has(id)) throw conflict('The app is working on one of these videos now', 'Wait until it has finished, or cancel its job.');
      if (!UNFINISHED.has(item.state) || f.posted.has(id)) throw conflict('Only unfinished videos can be set aside');
      return [id, { at, state: item.state, versionId: item.current_version_id ?? null }];
    }));
    writeMarks(db, { ...marks, ...added });
    db.audit('owner', 'content.set_aside', wanted[0], { ids: wanted });
    return { ids: wanted };
  });
}

/** His press: back to exactly where it was (nothing about the piece was ever changed). */
export function bringBack(db, ids) {
  const wanted = new Set(idsOf(ids));
  return db.tx(() => {
    writeMarks(db, Object.fromEntries(Object.entries(readMarks(db)).filter(([id]) => !wanted.has(id))));
    db.audit('owner', 'content.bring_back', [...wanted][0], { ids: [...wanted] });
    return { ids: [...wanted] };
  });
}
