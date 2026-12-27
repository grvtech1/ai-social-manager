// "Loose ends" in Edit: which slips stand now (the draft's `looseEnds`, src/edit/loose-ends.js) and one slip's markup.
// Quiet on purpose: no red, no count, no alert, at most three at a time. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { LOOSE as L } from '../../strings/en.loose.js';

const AT_ONCE = 3;

/** { [sentence number]: { lineId, word, cutLineId, error? } }: the first three in the video that he has not put away. */
export function looseSlips(doc, found = [], { gone = new Set(), errors = new Map() } = {}) {
  const kept = new Map(doc.lines.filter((l) => l.kind === 'kept').map((l) => [l.id, l.k]));
  return Object.fromEntries(found
    .filter((x) => kept.has(x.lineId) && !gone.has(x.lineId))
    .map((x) => [kept.get(x.lineId), errors.has(x.lineId) ? { ...x, error: errors.get(x.lineId) } : x])
    .sort(([a], [b]) => a - b)
    .slice(0, AT_ONCE));
}

export const looseSlip = (x) => html`<span class="loose"><span class="lt">${fmt(L.text, { word: x.word })}</span><span class="la"><button type="button" class="btn sm lb" data-looseback="${x.cutLineId}">${L.back}</button><button type="button" class="btn sm" data-loosefine="${x.lineId}">${L.fine}</button></span>${x.error ? html`<span class="say bad" role="status">${x.error}</span>` : ''}</span>`;
