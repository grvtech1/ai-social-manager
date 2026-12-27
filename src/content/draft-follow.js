// The database side of draft-carry.js: an Edit draft behind the current version moves on to it, when nothing of his is at
// risk. Called inside the caller's transaction (edit-drafts.js). A draft it cannot move is left as it is.
import { carry } from './draft-carry.js';
import { createEditProject, sameProject } from './edit-project.js';
import { MAX_DRAFT_BYTES, checkEntries } from './edit-history.js';
import { AppError, conflict } from '../core/errors.js';
import { nowIso } from '../core/util.js';

/** The row's project, base and log; null when it cannot be read (edit-drafts.js then says so, with Reset). */
function saved(row) {
  try {
    const project = JSON.parse(row.project_json);
    const base = JSON.parse(row.base_json);
    const entries = JSON.parse(row.commands_json);
    if (!project?.package || !base?.package || !Array.isArray(entries) || !(row.cursor >= 0 && row.cursor <= entries.length)) return null;
    checkEntries(entries);
    return { project, base, entries };
  } catch {
    return null;
  }
}

function moved(version) {
  try {
    return createEditProject(version.package);
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

/**
 * { row, said, reread }. `said` goes into the draft's answer: { carried: keys } when changes of his were kept,
 * { conflicts: names } when both changed the same thing. `reread`: the step in hand (`commands`) counts with or names
 * something that is not what it was, so it must not be applied. A draft without a change of his follows silently; with
 * `cleanOnly` no other draft moves.
 */
export function followVersion(db, row, version, { cleanOnly = false, commands = [] } = {}) {
  const stays = { row, said: {}, reread: false };
  if (row.base_version_id === version.id) return stays;
  const draft = saved(row);
  if (!draft || (cleanOnly && !sameProject(draft.project, draft.base))) return stays;
  const next = moved(version);
  if (!next) return stays;
  const result = carry(draft.base, draft.project, draft.entries, next);
  if (result.conflict) return { ...stays, said: { conflicts: result.conflict } };
  const project = JSON.stringify(result.project);
  const log = JSON.stringify(result.entries);
  if (Buffer.byteLength(project) + Buffer.byteLength(log) > MAX_DRAFT_BYTES) return stays;
  const reread = result.moved || commands.some((c) => result.replaced.includes(c.type === 'voice.pick' ? 'voice' : c.sceneId));
  // The revision moves when a page from before could aim at something that changed; else only two windows of Edit are told.
  const written = db.run(
    'UPDATE edit_drafts SET rev = rev + ?, project_json = ?, base_json = ?, commands_json = ?, cursor = ?, base_version_id = ?, updated_at = ? WHERE content_id = ? AND rev = ? AND base_version_id = ?',
    result.moved || result.replaced.length ? 1 : 0, project, JSON.stringify(result.base), log, result.clean ? 0 : row.cursor, version.id, nowIso(), row.content_id, row.rev, row.base_version_id,
  );
  if (Number(written.changes) !== 1) throw conflict('This draft changed in another window');
  const now = db.get('SELECT * FROM edit_drafts WHERE content_id = ?', row.content_id);
  if (result.clean) return { row: now, said: {}, reread };
  db.audit('system', 'editor.carried', row.content_id, { keys: result.keys, rev: now.rev, versionId: version.id });
  return { row: now, said: result.keys.length ? { carried: result.keys } : {}, reread };
}

/** The refusal of a step on a draft that could not move, naming what both changed. */
export function refusalOf(names) {
  if (!names?.length) return 'A newer saved version is available';
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
  return `${list[0].toUpperCase()}${list.slice(1)} also changed on another screen`;
}
