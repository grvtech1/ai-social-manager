// The line_looks table: the look of each script line, keyed by (content_id, line_id) and kept outside the package, so a look
// change is never a new version and never revokes an approval. Every function returns new frozen objects; a write is a
// compare-and-set on `rev` (0 when the line has no row yet) and a batch is one transaction.
import { conflict, invalid } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { isLook } from './catalog.js';

const SOURCES = ['ai', 'owner'];
const STALE = "This line's look changed in another window. Reload.";
const REASON_MAX = 300;

const freeze = (row) => Object.freeze({ ...row });
const lineRow = (db, contentId, lineId) => db.get('SELECT * FROM line_looks WHERE content_id = ? AND line_id = ?', contentId, lineId);

/** Every saved row of one video, in line-id order (rows of lines that no longer exist are still here: nothing is deleted). */
export function listRows(db, contentId) {
  return Object.freeze(db.all('SELECT * FROM line_looks WHERE content_id = ? ORDER BY line_id', contentId).map(freeze));
}

/** Write one row with compare-and-set on `rev`: insert at rev 1 when there was none, else rev + 1; a stale rev is a 409. */
function writeRow(db, { contentId, lineId, versionId, look, source, reason, textHash, rev }) {
  const at = nowIso();
  const existing = lineRow(db, contentId, lineId);
  if ((existing?.rev ?? 0) !== rev) throw conflict(STALE);
  if (existing) {
    const done = db.run('UPDATE line_looks SET version_id = ?, look = ?, source = ?, reason = ?, text_hash = ?, rev = rev + 1, updated_at = ? WHERE content_id = ? AND line_id = ? AND rev = ?', versionId, look, source, reason, textHash, at, contentId, lineId, rev);
    if (done.changes !== 1) throw conflict(STALE);
  } else {
    db.run('INSERT INTO line_looks (content_id, line_id, version_id, look, source, reason, text_hash, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)', contentId, lineId, versionId, look, source, reason, textHash, at);
  }
  return freeze(lineRow(db, contentId, lineId));
}

/** His pick for one line: any of the 6 looks (Paper drawing and 3D too), source 'owner', no reason. */
export function putOwnerRow(db, { contentId, lineId, versionId, look, textHash, rev }) {
  if (!isLook(look)) throw invalid('Choose one of the looks in the list.');
  return db.tx(() => writeRow(db, { contentId, lineId, versionId, look, source: 'owner', reason: '', textHash, rev }));
}

function checkEntry(e, source) {
  if (!e || typeof e !== 'object' || typeof e.lineId !== 'string' || !e.lineId || typeof e.textHash !== 'string' || !Number.isSafeInteger(e.rev) || e.rev < 0) throw invalid('A planned look needs its line, its words and its revision.');
  if (!isLook(e.look)) throw invalid('Choose one of the looks in the list.');
  // The AI never picks Paper drawing (his rule). 3D is a planner decision (P1B never plans it), not a guard here.
  if (source === 'ai' && e.look === 'riso') throw invalid('The AI does not pick Paper drawing: only he does.');
}

/**
 * Write a batch of looks in one transaction (all or nothing; inside a caller's transaction it joins it).
 * entries: [{ lineId, look, reason?, textHash, rev }] where rev is the row's rev now (0 when new).
 * options: { source: 'ai'|'owner' (default 'ai'), actor (default 'ai', passed back for the ai_picks row), reason (default
 *   for entries without one), replaceOwner (default false: his picks for the same words are skipped) }.
 * A line already holding this look from this source for the same words is skipped, so planning twice writes once.
 * Returns { before, after, skipped, source, actor }: the rows replaced (exact old rows), the rows written, the line ids skipped.
 */
export function applyPlan(db, { contentId, versionId, entries, source = 'ai', actor = 'ai', reason = '', replaceOwner = false }) {
  if (!SOURCES.includes(source)) throw invalid('A look comes from the AI or from him.');
  for (const e of entries) checkEntry(e, source);
  return db.tx(() => {
    const before = [];
    const after = [];
    const skipped = [];
    for (const e of entries) {
      const existing = lineRow(db, contentId, e.lineId);
      const sameWords = existing?.text_hash === e.textHash;
      const keepsHis = source === 'ai' && !replaceOwner && existing?.source === 'owner' && sameWords;
      const alreadyThere = sameWords && existing.look === e.look && existing.source === source;
      if (keepsHis || alreadyThere) {
        skipped.push(e.lineId);
        continue;
      }
      if (existing) before.push(freeze(existing));
      const why = typeof e.reason === 'string' ? e.reason : reason;
      after.push(writeRow(db, { contentId, lineId: e.lineId, versionId, look: e.look, source, reason: why.slice(0, REASON_MAX), textHash: e.textHash, rev: e.rev }));
    }
    return Object.freeze({ before: Object.freeze(before), after: Object.freeze(after), skipped: Object.freeze(skipped), source, actor });
  });
}
