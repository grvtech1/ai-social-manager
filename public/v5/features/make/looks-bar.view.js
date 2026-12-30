// App v5 P1D (PR D4): "Looks in this video". Pure: a chip per catalog look with a real frame from his reels and its count
// (0 shots = dimmed, never removed), the "Mix looks for me / One look for all" switch, the short One look list (Paper
// drawing last; looks that cannot be made wait under it, off, with their reason and Fix), and after a change the note with Undo: the black
// AI PICK note after a Mix, a plain note after One look (his own choice carries no AI tag).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { lookCounts } from './board.model.js';
import { offAttr } from './off.js';
import { previewTag } from './preview.view.js';
import { notReadyView } from './not-ready.view.js';

const M = STRINGS.make;
const LOOKS = STRINGS.looks;

const thumb = (img) => (img ? html`<img src="${img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-mini">${LOOKS.text.sampleMark}</span>`);

const chipView = (c) => html`<li class="mk-chip${c.dim ? ' dim' : ''}" data-count="${c.key}" aria-label="${fmt(M.countAria, { look: c.label, n: c.count })}"><span class="mk-th lk-${c.key}">${thumb(c.img)}</span><span class="mk-cl">${c.label}</span><span class="mk-ct">${c.count}</span></li>`;

const oneLookUsed = (lines) => lines.length > 1 && lines.every((l) => l.look && l.look === lines[0].look);

function oneListView(state, busy) {
  const noPages = state.availability.screen?.available !== false && state.lines.length > 0 && state.lines.every((l) => l.noPage); // a shot of it could only fail
  const ordered = [...state.looks.filter((l) => l.mixable), ...state.looks.filter((l) => !l.mixable)].map((l) => ({ ...l, ...state.availability[l.key], ...(l.key === 'clip' && state.availability.clip?.available !== false ? { available: false, reason: M.clipNotAll, fix: '' } : {}), ...(l.key === 'screen' && noPages ? { available: false, reason: M.noPageAll, fix: '' } : {}) }));
  const off = (l) => l.available === false;
  // An AI clip never opens a video and a video takes two: it can not be the one look of every shot.
  const pick = (l, tagged = true) => html`<button type="button" class="mk-onebtn" data-one="${l.key}"${offAttr(off(l), busy)}><span class="mk-th lk-${l.key}">${thumb(l.img)}</span><span>${l.name}</span>${tagged ? previewTag(l.previewOnly) : ''}${l.mixable ? '' : html`<span class="mk-hand">${M.pickByHand}</span>`}</button>`;
  return html`<div class="mk-one" role="group" aria-labelledby="mk-one-h"><p class="mk-oneh" id="mk-one-h">${M.oneTitle}</p><ul>${ordered.filter((l) => !off(l)).map((l) => html`<li>${pick(l)}</li>`)}</ul>${notReadyView(ordered.filter(off), (l) => pick(l, false))}<button type="button" class="btn sm q" data-act="one-cancel">${M.oneCancel}</button></div>`;
}

/**
 * note = { kind: 'mix'|'one'|'done', pickId, text, skipped: [string], notes: [string] } after a change this session. A Mix
 * that left lines out does not claim "no two shots look the same". Undo waits (aria-disabled) while a change is on its way.
 */
function noteView(note, { busy, phone }) {
  if (!note) return '';
  const skipped = note.skipped ?? [];
  const extra = [...(note.notes ?? []), ...skipped];
  const list = extra.length ? html`<ul class="mk-skip">${extra.map((s) => html`<li>${s}</li>`)}</ul>` : '';
  const undoId = phone ? null : note.pickId;
  if (note.kind === 'mix') return html`<div class="mk-note-row">${aiPick({ reason: skipped.length ? M.mixPartly : note.text, undoId, busy })}${list}</div>`;
  return html`<div class="mk-note-row"><div class="pick mk-own"><span>${note.text}</span>${undoId ? html`<button type="button" class="u" data-undo="${undoId}"${offAttr(false, busy)}>${icon('undo', { small: true })}${M.undo}</button>` : ''}</div>${list}</div>`;
}

/** Lines with no look yet: said plainly, with a button; nothing is planned just by opening the page. */
function planView(state, busy) {
  if (!(state.unplanned > 0)) return '';
  const words = state.unplanned === 1 ? M.planOne : fmt(M.planMany, { n: state.unplanned });
  return html`<p class="mk-plan">${words} <button type="button" class="btn sm" data-act="plan"${offAttr(!state.canWrite, busy)}>${M.planButton}</button></p>`;
}

const errorView = (e) => (e?.where === 'looks' && e.message ? html`<p class="mk-err" role="alert">${icon('warn', { small: true })}<span>${e.message} <span class="mk-fix"><b>${M.state.fix}</b> ${e.fix || M.fixGeneric}</span></span></p>` : '');

/** ui = { oneOpen, note, busy, error ({ where: 'looks', message, fix }) }. */
export function looksBarView(state, { oneOpen = false, note = null, busy = false, error = null } = {}) {
  const one = note?.kind === 'one' || (!note && oneLookUsed(state.lines));
  const off = offAttr(!state.canWrite, busy);
  return html`<section class="mk-looks" aria-labelledby="mk-looks-h"><div class="mk-lrow"><h3 class="mk-lab" id="mk-looks-h">${M.looksTitle}</h3>
<ul class="mk-lookrow" tabindex="0" aria-label="${M.looksRowAria}">${lookCounts(state).map(chipView)}</ul>
<div class="mk-mode" role="group" aria-label="${M.modeAria}"><button type="button" data-mode="mix" aria-pressed="${one ? 'false' : 'true'}"${off}>${icon('mix', { small: true })}${M.mix}</button><button type="button" data-mode="one" aria-pressed="${one ? 'true' : 'false'}" aria-expanded="${oneOpen ? 'true' : 'false'}"${off}>${M.one}</button></div></div>
${planView(state, busy)}${oneOpen && state.canWrite ? oneListView(state, busy) : ''}${noteView(note, { busy, phone: !state.canWrite })}${errorView(error)}</section>`;
}
