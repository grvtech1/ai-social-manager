// What he taught the app about his heard words (table word_fixes): the pairs he corrected (heard -> right), used for every next
// recording; and for one video the words he put back, and the ones he said are right. Kept beside the video, never in its
// package: none of it makes a version or touches an approval.
import { notFound } from '../core/errors.js';
import { newId, nowIso } from '../core/util.js';
import { bare, isCommon } from '../edit/common-words.js';
import { ear } from '../edit/ear.js';
import { turnsMeaning } from '../edit/respelled.js';
import { MAX_PAIR_WORDS, isAppName, isCapital, phrase } from '../edit/heard-finish.js';

const MAX_LETTERS = 160;

const rowsOf = (db, kind, contentId) => db.all('SELECT heard FROM word_fixes WHERE kind = ? AND content_id = ? ORDER BY created_at, rowid', kind, contentId).map((r) => r.heard);

/** The pairs of all videos, oldest first: [{ id, heard, right, ask (1: only proposed) }]. */
export const wordPairs = (db) => db.all("SELECT id, heard, right_text AS right, kind = 'maybe' AS ask FROM word_fixes WHERE kind IN ('pair','maybe') ORDER BY created_at, rowid");
/** The heard words he put back in this video. */
export const putBack = (db, contentId) => rowsOf(db, 'back', contentId);
/** The doubts he said are right in this video (heard-check.js doubtKey). */
export const saidFine = (db, contentId) => new Set(rowsOf(db, 'fine', contentId));

/** Heard words he corrected in two ways: Map(heard -> [right, right]). They are asked, not guessed. */
export function twoWays(pairs) {
  const all = pairs.reduce((map, { heard, right }) => map.set(heard, [...(map.get(heard) ?? []), right]), new Map());
  return new Map([...all].filter(([, rights]) => rights.length > 1));
}

function add(db, kind, contentId, heard, right = '') {
  const key = phrase(heard).slice(0, MAX_LETTERS);
  if (!key) return;
  db.run('INSERT OR IGNORE INTO word_fixes (id, kind, content_id, heard, right_text, created_at) VALUES (?, ?, ?, ?, ?, ?)', newId('wfx'), kind, contentId, key, right.slice(0, MAX_LETTERS), nowIso());
}

/** A pair is worth keeping when what was heard is no common word and no bare number, and is short. */
export const teaches = ({ heard, right }) => {
  const words = phrase(heard).split(' ').filter(Boolean);
  return words.length > 0 && words.length <= MAX_PAIR_WORDS && right.split(' ').length <= MAX_PAIR_WORDS && !words.every(isCommon) && words.join(' ') !== phrase(right) && words.some((w) => bare(w).length > 1 && /\p{L}/u.test(w));
};

const sound = (text) => ear(text.replace(/y(?= |$)/gi, 'i')); // "Zentari", "Zentary"

/**
 * What a correction is for other recordings: 'pair', the app changes it; 'maybe', it asks; null, right here only. Another name (Ramesh, Rakesh) or a
 * name for a plain word may be that person the next time; of two names that differ in their vowels alone (Rita, Ritu) nobody can tell.
 */
function lesson({ heard, right }) {
  if (turnsMeaning(heard.split(' '), right.split(' '))) return null;
  const [from, to] = [heard, right].map((text) => ({ isName: text.split(' ').some(isCapital), ...sound(text) }));
  if (!from.isName && !to.isName) return 'pair';
  if (!to.isName || from.key !== to.key) return null;
  return !from.isName || from.vowels === to.vowels || isAppName(right) ? 'pair' : 'maybe';
}

/** What a save teaches (caption-truth.js): pairs [{ heard, right }], back [heard], again [{ from, right }] (he corrects his own correction). */
export function learnWords(db, contentId, { pairs = [], back = [], again = [] }) {
  const taught = new Set(wordPairs(db).map((p) => p.heard)); // a second answer for the same heard word is kept: from then on it is asked
  pairs.filter(teaches).forEach((p) => {
    const kind = lesson(p) ?? (taught.has(phrase(p.heard)) ? 'maybe' : null);
    if (kind) add(db, kind, contentId, p.heard, p.right);
  });
  back.forEach((heard) => {
    add(db, 'back', contentId, heard);
    db.run("DELETE FROM word_fixes WHERE kind IN ('pair','maybe') AND heard = ?", phrase(heard)); // a pair that was wrong once is no rule
  });
  for (const { from, right } of again) {
    const kind = lesson({ heard: from, right });
    if (!kind) continue;
    const old = wordPairs(db).filter((p) => phrase(p.right) === phrase(from));
    old.forEach((p) => { removePair(db, p.id); add(db, p.ask ? 'maybe' : kind, contentId, p.heard, right); });
  }
}

export const keepFine = (db, contentId, key) => add(db, 'fine', contentId, key);

/** Takes one pair off the list: the next recording is no longer changed by it. */
export function removePair(db, id) {
  const gone = db.run("DELETE FROM word_fixes WHERE id = ? AND kind IN ('pair','maybe')", String(id));
  if (!Number(gone.changes)) throw notFound('This word');
}
