// Which saved look still belongs to which line of the current script. Pure: rows in, new frozen objects out.
// A look belongs to the WORDS of a line, not to a version: whatever versions came after a rewrite, only the words decide.
import { lineHash, wordsOf, wordsSimilar } from './text-hash.js';

/**
 * One object per scene, in script order: { lineId, look, source, reason, rev, planned }.
 * A row is valid when its text hash matches the line, or when it is his pick and its saved words are similar to the
 * line's words now (a small edit keeps his pick; another sentence that reuses the id does not). The AI's rows are valid
 * only for the exact same words. A line without a valid row has look null and planned false; its `rev` is still the row's
 * rev (0 with no row), so a compare-and-set write lines up with the table. Rows of lines that are gone are not output.
 */
export function resolveLooks({ scenes, rows }) {
  const byLine = new Map((rows ?? []).map((r) => [r.line_id, r]));
  return Object.freeze((scenes ?? []).map((scene) => {
    const row = byLine.get(scene.id);
    const valid = row && (row.text_hash === lineHash(scene.narration) || (row.source === 'owner' && wordsSimilar(row.words, wordsOf(scene.narration))));
    return Object.freeze(valid
      ? { lineId: scene.id, look: row.look, source: row.source, reason: row.reason, rev: row.rev, planned: true }
      : { lineId: scene.id, look: null, source: null, reason: '', rev: row?.rev ?? 0, planned: false });
  }));
}
