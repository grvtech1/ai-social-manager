// App v5 W3.2 S5: "Next" on Home = the first board row that needs him (the columns left to right, each newest first), keyed
// by why it needs him, with the screen the board itself would open. Pure: no DOM, no network, no server text.
import { linkOf } from './board.model.js';

/** The stages whose videos wait for him: the shared YOU_STAGES of v2/shared/status-model.js (a test keeps them equal). */
export const NEED_STAGES = Object.freeze(['record', 'review', 'ready']);

/**
 * board = buildBoard(...) (all rows, no search); needIds = the snapshot's needsYouIds (the shared "needs you" rule).
 * -> { kind: 'record' | 'review' | 'ready' | 'fix', id, title, lang, to } or null when nothing needs him.
 * 'fix' = a video at another stage that needs him for an upload that needs one tap.
 */
export function nextStep(board, needIds = []) {
  const need = new Set(needIds);
  for (const column of board?.columns ?? []) {
    const row = column.rows.find((r) => need.has(r.id));
    if (!row) continue;
    const kind = NEED_STAGES.includes(row.stage) ? row.stage : 'fix';
    return Object.freeze({ kind, id: row.id, title: row.title, lang: row.lang ?? '', to: linkOf(row, column.key) });
  }
  return null;
}
