// Which saved look still belongs to which line of the current script. Pure: rows in, new frozen objects out.
import { lineHash } from './text-hash.js';

/** A version that rewrote the whole script (a fresh draft or a regenerate); a hook, cover or caption version did not. */
export const isRewrite = (version) => /^(Script drafted|Regenerated)/.test(String(version?.change_note ?? ''));

/**
 * One object per scene, in script order: { lineId, look, source, reason, rev, planned }.
 * A row is valid when its text hash still matches the line, or when it is his pick and the script was not rewritten (a small
 * edit keeps his pick). A line without a valid row has look null and planned false; its `rev` is still the row's rev (0 with
 * no row), so a compare-and-set write lines up with the table. Rows of lines that are gone are simply not output.
 */
export function resolveLooks({ scenes, rows, rewritten }) {
  const byLine = new Map((rows ?? []).map((r) => [r.line_id, r]));
  return Object.freeze((scenes ?? []).map((scene) => {
    const row = byLine.get(scene.id);
    const valid = row && (row.text_hash === lineHash(scene.narration) || (row.source === 'owner' && !rewritten));
    return Object.freeze(valid
      ? { lineId: scene.id, look: row.look, source: row.source, reason: row.reason, rev: row.rev, planned: true }
      : { lineId: scene.id, look: null, source: null, reason: '', rev: row?.rev ?? 0, planned: false });
  }));
}
