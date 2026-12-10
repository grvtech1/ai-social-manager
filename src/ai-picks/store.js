// ai_picks (migration 34): one row for each thing the AI changed (looks, the hook, a cover), with the exact state before, so
// "Undo" can put it back. Rows are never edited except by markUndone; every read gives new frozen objects.
import { conflict, invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';

export const PICK_KINDS = Object.freeze(['look', 'hook', 'cover']);
/** Who may undo: him on the laptop or on his phone. Never a tool or a body field. */
export const UNDO_ACTORS = Object.freeze(['owner', 'phone']);
const REASON_MAX = 300;
const LIST_MAX = 50;
const FIELD_MAX = 80;
const STATE_MAX = 64 * 1024; // characters of the serialised before or after

const MISSING = Symbol('missing');
const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};
const read = (text) => (text === null || text === undefined ? null : parseJson(text, MISSING));

function pickOf(row) {
  const before = read(row.before_json);
  const after = read(row.after_json);
  return deepFreeze({
    id: row.id,
    contentId: row.content_id,
    versionId: row.version_id,
    kind: row.kind,
    target: row.target,
    before: before === MISSING ? null : before,
    after: after === MISSING ? null : after,
    reason: row.reason,
    actor: row.actor,
    createdAt: row.created_at,
    undoneAt: row.undone_at,
    undoneBy: row.undone_by,
  });
}

const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= FIELD_MAX;

/**
 * Keep one AI change. `before` = the exact state before (null = there was nothing); `after` = the state the AI made (null is a
 * real value: the AI cleared something). Both are JSON values. Call it in the same transaction as the change.
 */
export function recordPick(db, { contentId, versionId = null, kind, target, before = null, after, reason, actor = 'ai' }) {
  if (!PICK_KINDS.includes(kind)) throw invalid('Unknown kind of AI pick.');
  if (!text(contentId) || !text(target) || !text(actor) || (versionId !== null && !text(versionId))) throw invalid('An AI pick needs its video, target and actor.');
  if (typeof reason !== 'string' || !reason.trim()) throw invalid('An AI pick needs a reason.');
  if (after === undefined) throw invalid('An AI pick needs the state it made.');
  let beforeJson;
  let afterJson;
  try {
    beforeJson = before === null ? null : JSON.stringify(before);
    afterJson = JSON.stringify(after);
  } catch {
    throw invalid('An AI pick must be plain data.');
  }
  if ((beforeJson?.length ?? 0) > STATE_MAX || afterJson.length > STATE_MAX) throw invalid('An AI pick is too large.');
  const id = newId('pick');
  db.run('INSERT INTO ai_picks (id, content_id, version_id, kind, target, before_json, after_json, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, contentId, versionId, kind, target, beforeJson, afterJson, [...reason.trim()].slice(0, REASON_MAX).join(''), actor, nowIso());
  return getPick(db, id);
}

export function getPick(db, id) {
  const row = db.get('SELECT * FROM ai_picks WHERE id = ?', id);
  return row ? pickOf(row) : null;
}

/** Newest first, at most 50; `kind` narrows to one kind, `open` to the picks not undone. */
export function listPicks(db, contentId, { kind = null, open = false } = {}) {
  const rows = db.all(
    `SELECT * FROM ai_picks WHERE content_id = ?${kind ? ' AND kind = ?' : ''}${open ? ' AND undone_at IS NULL' : ''} ORDER BY created_at DESC, rowid DESC LIMIT ${LIST_MAX}`,
    ...(kind ? [contentId, kind] : [contentId]),
  );
  return Object.freeze(rows.map(pickOf));
}

/** Compare-and-set: the pick is undone once. A second call is a 409 and changes nothing. Call it in the undo's transaction. */
export function markUndone(db, id, by = 'owner') {
  if (!UNDO_ACTORS.includes(by)) throw invalid('Only you can undo an AI pick.');
  const done = db.run('UPDATE ai_picks SET undone_at = ?, undone_by = ? WHERE id = ? AND undone_at IS NULL', nowIso(), by, id);
  if (done.changes !== 1) {
    if (!getPick(db, id)) throw notFound('AI pick');
    throw conflict('Already undone');
  }
  return getPick(db, id);
}
