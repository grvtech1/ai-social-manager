// App v5 W3.2 S5: "Next" on Home = the first board row that needs him (the columns left to right, each newest first), keyed
// by why it needs him, with the screen the board itself would open. Pure: no DOM, no network, no server text.
import { linkOf } from './board.model.js';

/** The stages whose videos wait for him: the shared YOU_STAGES of v2/shared/status-model.js (a test keeps them equal). */
export const NEED_STAGES = Object.freeze(['record', 'review', 'ready']);

/**
 * board = buildBoard(...) (all rows, no search); needIds = the snapshot's needsYouIds (the shared "needs you" rule);
 * videos = the snapshot's videos, for one that needs him but is not on the board (a cancelled video with a failed post).
 * -> { kind: 'record' | 'review' | 'ready' | 'fix', id, title, lang, to } or null when nothing needs him.
 * 'fix' = a video that needs one tap from him at another stage (a failed render or a failed upload).
 */
export function nextStep(board, needIds = [], videos = []) {
  const need = new Set(needIds);
  for (const column of board?.columns ?? []) {
    const row = column.rows.find((r) => need.has(r.id));
    if (!row) continue;
    const kind = NEED_STAGES.includes(row.stage) ? row.stage : 'fix';
    return Object.freeze({ kind, id: row.id, title: row.title, lang: row.lang ?? '', to: linkOf(row, column.key) });
  }
  const off = videos.find((v) => need.has(v.id));
  return off ? Object.freeze({ kind: 'fix', id: off.id, title: off.title, lang: off.lang ?? '', to: 'post' }) : null;
}
