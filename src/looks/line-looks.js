// The line_looks table: the look of each script line, keyed by (content_id, line_id) and kept outside the package, so a look
// change is never a new version and never revokes an approval. Every function returns new frozen objects; a write is a
// compare-and-set on `rev` (0 when the line has no row yet) and a batch is one transaction.
import { conflict, invalid } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { isLook } from './catalog.js';
import { EMPTY_LINE_HASH, HASH_FORMAT, wordsSimilar } from './text-hash.js';

const SOURCES = ['ai', 'owner'];
const ENTRIES_MAX = 50; // a script has at most 10 lines; 50 full-size rows stay inside the 64 KB an AI pick may hold
const STALE = "This line's look changed in another window. Reload.";
const REASON_MAX = 300;
const WORDS_MAX = 400;
const ID_MAX = 80;

const freeze = (row) => Object.freeze({ ...row });
const cut = (text, max) => [...text].slice(0, max).join(''); // by code points: never splits a surrogate pair
const lineRow = (db, contentId, lineId) => db.get('SELECT * FROM line_looks WHERE content_id = ? AND line_id = ?', contentId, lineId);

/** Every saved row of one video, in line-id order (rows of lines that no longer exist are still here: nothing is deleted). */
export function listRows(db, contentId) {
  return Object.freeze(db.all('SELECT * FROM line_looks WHERE content_id = ? ORDER BY line_id', contentId).map(freeze));
}

// ---- checks: fail fast with a plain 422, before anything is written ----
const idOk = (v) => typeof v === 'string' && v.length > 0 && v.length <= ID_MAX;
const checkIds = (contentId, versionId) => {
  if (!idOk(contentId) || !idOk(versionId)) throw invalid('A look needs its video and its script version.');
};
/**
 * The plain reason a look cannot be written, or null. `strict` (restoring a saved row) also refuses text longer than a write
 * would have kept; a write cuts it instead.
 */
function lineProblem({ lineId, look, textHash, rev, reason, words }, source, { strict = false } = {}) {
  if (!idOk(lineId)) return 'A look needs its line.';
  if (typeof textHash !== 'string' || !HASH_FORMAT.test(textHash) || !Number.isSafeInteger(rev) || rev < 0) return 'A look needs the words and the revision of its line.';
  if (reason !== undefined && typeof reason !== 'string') return 'A look reason must be text.';
  // The words of the line, or nothing for a line that has no words at all (its hash is then the empty line's).
  if (typeof words !== 'string' || (words === '' && textHash !== EMPTY_LINE_HASH)) return 'A look needs the words of its line.';
  if (strict && ([...words].length > WORDS_MAX || [...(reason ?? '')].length > REASON_MAX)) return 'A saved look is too long.';
  if (!isLook(look)) return 'Choose one of the looks in the list.';
  // The AI never picks Paper drawing (his rule). 3D is a planner decision (P1B never plans it), not a guard here.
  if (source === 'ai' && look === 'riso') return 'The AI does not pick Paper drawing: only he does.';
  return null;
}
const checkLine = (line, source) => {
  const problem = lineProblem(line, source);
  if (problem) throw invalid(problem);
};

/** Write one row with compare-and-set on `rev`: insert at rev 1 when there was none, else rev + 1; a stale rev is a 409. */
function writeRow(db, { contentId, lineId, versionId, look, source, reason, textHash, words, rev }) {
  const at = nowIso();
  const existing = lineRow(db, contentId, lineId);
  if ((existing?.rev ?? 0) !== rev) throw conflict(STALE);
  const saved = { reason: cut(reason, REASON_MAX), words: cut(words, WORDS_MAX) };
  if (existing) {
    const done = db.run('UPDATE line_looks SET version_id = ?, look = ?, source = ?, reason = ?, text_hash = ?, words = ?, rev = rev + 1, updated_at = ? WHERE content_id = ? AND line_id = ? AND rev = ?', versionId, look, source, saved.reason, textHash, saved.words, at, contentId, lineId, rev);
    if (done.changes !== 1) throw conflict(STALE);
  } else {
    db.run('INSERT INTO line_looks (content_id, line_id, version_id, look, source, reason, text_hash, words, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)', contentId, lineId, versionId, look, source, saved.reason, textHash, saved.words, at);
  }
  return freeze(lineRow(db, contentId, lineId));
}

/** His pick for one line: any of the 6 looks (Paper drawing and 3D too), source 'owner', no reason. `words` = the line's normalised words. */
export function putOwnerRow(db, { contentId, lineId, versionId, look, textHash, words, rev }) {
  checkIds(contentId, versionId);
  checkLine({ lineId, look, textHash, rev, words }, 'owner');
  return db.tx(() => writeRow(db, { contentId, lineId, versionId, look, source: 'owner', reason: '', textHash, words, rev }));
}

/**
 * Put back a saved row exactly as it was (all its columns, its rev too), or remove the line's row when `row` is null: only
 * when the table row still has `expectedRev` (nothing wrote to it since). Returns true when it did, false when the row had
 * moved on (or `row` is not a row this table could hold). Used by Undo; call it inside the Undo's transaction.
 */
export function restoreRow(db, contentId, lineId, expectedRev, row) {
  const current = lineRow(db, contentId, lineId);
  if (!current || current.rev !== expectedRev) return false;
  if (row === null) return db.run('DELETE FROM line_looks WHERE content_id = ? AND line_id = ? AND rev = ?', contentId, lineId, expectedRev).changes === 1;
  // The same rules as a write: a saved row from a damaged or edited snapshot never gets back what a write would refuse.
  const sound = row && typeof row === 'object' && row.line_id === lineId && SOURCES.includes(row.source) && idOk(row.version_id) && typeof row.updated_at === 'string'
    && !lineProblem({ lineId: row.line_id, look: row.look, textHash: row.text_hash, rev: row.rev, reason: row.reason, words: row.words }, row.source, { strict: true });
  if (!sound) return false;
  return db.run('UPDATE line_looks SET version_id = ?, look = ?, source = ?, reason = ?, text_hash = ?, words = ?, rev = ?, updated_at = ? WHERE content_id = ? AND line_id = ? AND rev = ?',
    row.version_id, row.look, row.source, row.reason, row.text_hash, row.words, row.rev, row.updated_at, contentId, lineId, expectedRev).changes === 1;
}

/**
 * Write a batch of looks in one transaction (all or nothing; inside a caller's transaction it joins it).
 * entries (at most 50): [{ lineId, look, reason?, textHash, words, rev }] where rev is the row's rev now (0 when new), textHash
 * is lineHash of the line and `words` are its normalised words (wordsOf in text-hash.js; '' only for a line with no words).
 * options: { source: 'ai'|'owner' (default 'ai'), actor (default 'ai', passed back for the ai_picks row), reason (default
 *   for entries without one), replaceOwner (default false) }.
 *
 * Owner rule (his picks): with source 'ai' and replaceOwner false, a row that is his is never overwritten when the entry is
 * for the same words (same hash) or for similar words (a small edit of his line, see wordsSimilar); it is skipped. His row is
 * overwritten only when the entry's words are not similar to the row's: the caller (resolveLooks) has said the line is a
 * different sentence now and has no valid look. replaceOwner true overwrites it always (a later Mix that was asked to).
 * A line already holding this look from this source for the same words is skipped, so planning twice writes once.
 * Returns { before, after, skipped, source, actor }: the rows replaced (exact old rows), the rows written, the line ids skipped.
 */
export function applyPlan(db, { contentId, versionId, entries, source = 'ai', actor = 'ai', reason = '', replaceOwner = false }) {
  checkIds(contentId, versionId);
  if (!SOURCES.includes(source)) throw invalid('A look comes from the AI or from him.');
  if (!Array.isArray(entries)) throw invalid('Planned looks must be a list.');
  if (typeof reason !== 'string') throw invalid('A look reason must be text.');
  if (entries.length > ENTRIES_MAX) throw invalid(`At most ${ENTRIES_MAX} lines can be planned at once.`);
  for (const e of entries) {
    if (!e || typeof e !== 'object') throw invalid('A planned look must be an object.');
    checkLine(e, source);
  }
  return db.tx(() => {
    const before = [];
    const after = [];
    const skipped = [];
    for (const e of entries) {
      const existing = lineRow(db, contentId, e.lineId);
      const { words } = e;
      const sameWords = existing?.text_hash === e.textHash;
      const keepsHis = source === 'ai' && !replaceOwner && existing?.source === 'owner' && (sameWords || wordsSimilar(existing.words, words));
      const alreadyThere = sameWords && existing.look === e.look && existing.source === source;
      if (keepsHis || alreadyThere) {
        skipped.push(e.lineId);
        continue;
      }
      if (existing) before.push(freeze(existing));
      after.push(writeRow(db, { contentId, lineId: e.lineId, versionId, look: e.look, source, reason: e.reason ?? reason, textHash: e.textHash, words, rev: e.rev }));
    }
    return Object.freeze({ before: Object.freeze(before), after: Object.freeze(after), skipped: Object.freeze(skipped), source, actor });
  });
}
