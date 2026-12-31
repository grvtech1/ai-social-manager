// Set aside: unfinished work he does not want on Home and Videos. Nothing is deleted, moved or re-dated: one row of the
// settings table says which pieces he set aside, and in which state, version and plan date they were. A mark ends for
// good when anything happens to its piece (a job, a video, a post, a plan date, a version, a file, an edit), and with one
// press on "Bring back". Only his press adds one.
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

// The app's own re-check after a privacy tick (or when a page is only opened) is not work on the piece.
const WORK = "NOT (j.type = 'content.qc' AND (ifnull(j.idempotency_key, '') LIKE 'qc:looked:%' OR ifnull(j.idempotency_key, '') LIKE 'qc:privacy:%'))";
const ENDED = `j.status IN ('succeeded', 'failed', 'cancelled') AND ${WORK}`;
// A publishing job names only its post, and a Facebook version or a cover only its file: those name the video.
const JOB_VIDEO = "coalesce(json_extract(j.payload_json, '$.contentId'), p.content_id, r.content_id)";
const JOBS = "jobs j LEFT JOIN posts p ON p.id = json_extract(j.payload_json, '$.postId') LEFT JOIN renders r ON r.id = json_extract(j.payload_json, '$.renderId')";
const CLOUD_OVER = "('done', 'failed', 'cancelled')";
// The kinds of fact that say "something happened to this piece", each with the time it last did.
const HAPPENED = Object.freeze(['file', 'version', 'edit', 'render', 'post', 'note', 'slotted', 'ended', 'clouded', 'clips', 'voice']);

/** What the whole list needs, in one query: jobs and runs in the cloud, posts, videos, files, edits, notes, plan dates; and his marks. */
function factsOf(db) {
  const rows = db.all(
    `SELECT 'busy' AS fact, ${JOB_VIDEO} AS id, '1' AS value FROM ${JOBS} WHERE j.status IN ('queued', 'running', 'paused') AND ${WORK}
     UNION ALL SELECT 'busy', e.value, '1' FROM cloud_batches b, json_each(b.content_ids_json) e WHERE b.status NOT IN ${CLOUD_OVER}
     UNION ALL SELECT 'busy', content_id, '1' FROM ai_clip_runs WHERE status NOT IN ${CLOUD_OVER}
     UNION ALL SELECT 'busy', content_id, '1' FROM voice_runs WHERE status NOT IN ${CLOUD_OVER}
     UNION ALL SELECT 'ended', ${JOB_VIDEO}, MAX(j.updated_at) FROM ${JOBS} WHERE ${ENDED}
       AND j.updated_at > (SELECT MIN(json_extract(m.value, '$.at')) FROM settings s, json_each(s.value_json) m WHERE s.key = ?) GROUP BY 2
     UNION ALL SELECT 'clouded', e.value, MAX(b.updated_at) FROM cloud_batches b, json_each(b.content_ids_json) e WHERE b.status IN ${CLOUD_OVER} GROUP BY 2
     UNION ALL SELECT 'clips', content_id, MAX(updated_at) FROM ai_clip_runs WHERE status IN ${CLOUD_OVER} GROUP BY 2
     UNION ALL SELECT 'voice', content_id, MAX(updated_at) FROM voice_runs WHERE status IN ${CLOUD_OVER} GROUP BY 2
     UNION ALL SELECT 'note', content_id, MAX(created_at) FROM feedback WHERE source = 'note' GROUP BY 2
     UNION ALL SELECT 'render', content_id, MAX(created_at) FROM renders GROUP BY content_id
     UNION ALL SELECT 'post', content_id, MAX(updated_at) FROM posts GROUP BY content_id
     UNION ALL SELECT 'slotted', content_id, MAX(updated_at) FROM calendar_slots WHERE content_id IS NOT NULL GROUP BY content_id
     UNION ALL SELECT 'edit', content_id, updated_at FROM edit_drafts WHERE cursor > 0
     UNION ALL SELECT 'posted', content_id, '1' FROM posts WHERE state NOT IN ('failed', 'cancelled')
     UNION ALL SELECT 'made', version_id, '1' FROM renders WHERE status = 'succeeded'
     UNION ALL SELECT 'recorded', content_id, '1' FROM assets WHERE content_id IS NOT NULL AND kind IN ${HIS_RECORDING}
     UNION ALL SELECT 'file', content_id, MAX(created_at) FROM assets WHERE content_id IS NOT NULL GROUP BY content_id
     UNION ALL SELECT 'version', content_id, MAX(created_at) FROM content_versions GROUP BY content_id
     UNION ALL SELECT 'slot', content_id, MAX(date) FROM calendar_slots WHERE content_id IS NOT NULL AND status != 'skipped' GROUP BY content_id
     UNION ALL SELECT 'marks', NULL, value_json FROM settings WHERE key = ?`, KEY, KEY);
  const f = Object.fromEntries(['busy', 'posted', 'made', 'recorded', 'slot', ...HAPPENED].map((kind) => [kind, new Map()]));
  f.marks = {};
  for (const r of rows) {
    if (r.fact === 'marks') f.marks = parseJson(r.value, {}) ?? {};
    else f[r.fact].set(r.id, r.value);
  }
  return f;
}

/** The plan date of a piece ('YYYY-MM-DD'), from itself or from a slot of the plan; null when it has none. */
const plannedOf = (item, f) => later(item.scheduled_at?.slice(0, 10), f.slot.get(item.id));
/** Work with a plan date still to come is never hidden: he counts on it. */
const isStillPlanned = (planned, now) => Boolean(planned) && planned >= now.toISOString().slice(0, 10);

/** Does his mark still hold: the piece is as he left it and nothing has happened to it since. */
const holds = (mark, item, f) => UNFINISHED.has(item.state) && mark.state === item.state
  && mark.versionId === (item.current_version_id ?? null) && (mark.planned ?? null) === plannedOf(item, f)
  && !f.posted.has(item.id) && !(later(...HAPPENED.map((kind) => f[kind].get(item.id))) > mark.at);

const dropMarks = (db, ids) => writeMarks(db, Object.fromEntries(Object.entries(readMarks(db)).filter(([id]) => !ids.has(id))));

/**
 * For each row of the list, null for work that is finished or out, else { at, canSetAside, old, planned, ready,
 * recording }. at: when he set it aside (null: it is not aside). planned: 'YYYY-MM-DD' or null. old: untouched for 30
 * days, not approved, no job and no plan date still to come (what "Set aside old ones" offers). A mark that no longer holds is removed
 * here, for good: what happened may go away again (a schedule cancelled, a date taken off) and must not hide the piece.
 * While the app works on a piece it is shown, and its mark waits: the job's end ends it.
 */
export function asideOf(db, items, now = new Date()) {
  const f = factsOf(db);
  const over = new Set(items.filter((item) => f.marks[item.id] && !holds(f.marks[item.id], item, f)).map((item) => item.id));
  try {
    if (over.size) dropMarks(db, over);
  } catch { /* a full disk or a copy that is only read: the answer below is right all the same, and the next read tries again */ }
  const cutoff = new Date(now.getTime() - OLD_DAYS * 86_400_000).toISOString();
  return new Map(items.map((item) => {
    if (!UNFINISHED.has(item.state) || f.posted.has(item.id)) return [item.id, null];
    const busy = f.busy.has(item.id);
    const at = busy || over.has(item.id) ? null : f.marks[item.id]?.at ?? null;
    const planned = plannedOf(item, f);
    const touched = later(item.updated_at, ...['file', 'version', 'edit', 'render', 'post', 'note', 'clips', 'voice'].map((kind) => f[kind].get(item.id)));
    const canSetAside = !busy && !isStillPlanned(planned, now);
    const old = canSetAside && !at && touched < cutoff && item.state !== 'approved';
    return [item.id, { at, canSetAside, old, planned, ready: f.made.has(item.current_version_id), recording: f.recorded.has(item.id) }];
  }));
}

/** The ids set aside now, for counts outside the list. A mark that no longer holds is dropped, as on the list. */
export function asideIds(db) {
  const ids = Object.keys(readMarks(db));
  if (!ids.length) return new Set();
  const items = db.all(`SELECT id, state, current_version_id, scheduled_at, updated_at FROM content_items WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return new Set([...asideOf(db, items)].filter(([, a]) => a?.at).map(([id]) => id));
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

/**
 * His press: all of them or none. A piece the app is working on, one already posted or still planned, or one with a plan date his page did
 * not show (seen: { id: 'YYYY-MM-DD' }, an old tab) is refused. onlyOld: he pressed for the untouched ones, so one that
 * was worked on since is refused too.
 */
export function setAside(db, ids, seen = {}, { onlyOld = false } = {}) {
  const wanted = idsOf(ids);
  const f = factsOf(db);
  const now = onlyOld ? asideOf(db, db.all(`SELECT id, state, current_version_id, scheduled_at, updated_at FROM content_items WHERE id IN (${wanted.map(() => '?').join(',')})`, ...wanted)) : null;
  return db.tx(() => {
    const marks = readMarks(db);
    const at = nowIso();
    const added = Object.fromEntries(wanted.map((id) => {
      const item = db.get('SELECT id, state, current_version_id, scheduled_at FROM content_items WHERE id = ?', id);
      if (!item) throw notFound('Video');
      if (f.busy.has(id)) throw conflict('The app is working on one of these videos now', 'Wait until it has finished, or cancel its job.');
      if (!UNFINISHED.has(item.state) || f.posted.has(id)) throw conflict('Only unfinished videos can be set aside');
      const planned = plannedOf(item, f);
      if (isStillPlanned(planned, new Date(at))) throw conflict('One of these videos is still on your plan', 'Take it off the plan first, then set it aside.');
      if (planned !== (seen?.[id] ?? null)) throw conflict('One of these videos has another plan date now', 'Look at the list again, then set it aside.');
      if (now && !now.get(id)?.old) throw conflict('One of these videos was worked on since', 'Look at the list again, then set it aside.');
      return [id, { at, state: item.state, versionId: item.current_version_id ?? null, planned }];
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
    dropMarks(db, wanted);
    db.audit('owner', 'content.bring_back', [...wanted][0], { ids: [...wanted] });
    return { ids: [...wanted] };
  });
}
