// UI3, the AI clip of one line: reads the words and the minutes when a line with an AI clip is on screen (once for each
// version of the video), and copies the words for Flow. It writes nothing.
import { lineApi } from './line.api.js';
import { clipInfoOf, flowWords } from './clip-words.model.js';
import { selectedLine } from './shot.model.js';

const soft = (p) => p.catch(() => null);

/** ctx = the Make screen's; copyText (tests) = (words) => Promise. */
export function createClipWords(ctx, { copyText = (words) => navigator.clipboard.writeText(words) } = {}) {
  const calls = lineApi(ctx.api);
  let asked = null; // the version the answers were asked for: a failed read is not repeated on every redraw, only on his press

  /** Called after every draw: loads when the line on screen needs it and this version has not been asked for. */
  async function wanted() {
    const state = ctx.state;
    if (!state?.versionId || asked === state.versionId || selectedLine(state, ctx.ui.selected)?.look !== 'clip') return;
    asked = state.versionId;
    const [clips, presenter] = await Promise.all([soft(calls.aiClips(ctx.id)), soft(calls.presenter(ctx.id))]);
    if (!ctx.alive() || asked !== state.versionId) return;
    ctx.set({ clipInfo: clipInfoOf(state.versionId, clips, presenter) });
    ctx.draw();
  }
  async function again() {
    asked = null;
    ctx.set({ clipInfo: null, clipCopy: null });
    ctx.draw();
    await wanted();
  }
  async function copy() {
    const line = selectedLine(ctx.state, ctx.ui.selected);
    if (!line) return;
    const words = flowWords(ctx.ui.clipInfo, line.lineId, ctx.ui.shotTexts?.[line.lineId]);
    let ok = false;
    if (words) {
      try { await copyText(words); ok = true; } catch { /* the words are shown below, to copy by hand */ }
    }
    if (!ctx.alive()) return;
    ctx.set({ clipCopy: { lineId: line.lineId, ok, words } });
    ctx.draw();
  }
  return Object.freeze({ wanted, again, copy });
}
