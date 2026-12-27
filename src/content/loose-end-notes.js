// The draft's `looseEnds` (src/edit/loose-ends.js), computed on every read and never saved, and his "Fine as it is".
// A "Fine as it is" is one audit row, so no version is made and an approval is not touched. It is kept by the words of
// the sentence (as a hash), not by its place: it stays with that sentence for good.
import { looseEnds } from '../edit/loose-ends.js';
import { tokensOf } from '../edit/tokens.js';
import { savedTranscript } from '../media/transcript.js';
import { parseJson, sha256 } from '../core/util.js';

const ACTION = 'editor.loose.fine';
const keyOf = (line) => sha256(tokensOf(line.text).join(' '));

/** Every row of this video, however old: read only when there is a slip to show (or one is put away). */
const fineKeys = (db, contentId) => new Set(db.all("SELECT json_extract(details_json, '$.key') AS key FROM audit_log WHERE action = ? AND target = ?", ACTION, contentId).map((r) => r.key));

/** The saved words of the takes that have cut words. */
function cutTakeWords(db, contentId, plan) {
  return Object.fromEntries((plan?.wordCuts ?? []).map(({ takeId }) => {
    const row = db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, contentId);
    return [takeId, row ? savedTranscript({ ...row, meta: parseJson(row.meta_json, {}) })?.words : undefined];
  }));
}

/** { looseEnds: [...] } for the draft's package, or {} when there is nothing to say. */
export function looseEndNotes(db, contentId, pkg) {
  const plan = pkg?.takePlan;
  const found = looseEnds(plan, cutTakeWords(db, contentId, plan));
  if (!found.length) return {};
  const fine = fineKeys(db, contentId);
  const open = found.filter((x) => !fine.has(keyOf(plan.lines.find((l) => l.id === x.lineId))));
  return open.length ? { looseEnds: open } : {};
}

/** True when a row was written now. */
export function keepSentence(db, contentId, line) {
  const key = keyOf(line);
  return db.tx((tx) => {
    if (fineKeys(tx, contentId).has(key)) return false;
    tx.audit('owner', ACTION, contentId, { key });
    return true;
  });
}
