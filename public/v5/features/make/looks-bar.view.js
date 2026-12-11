// App v5 P1D (PR D4): "Looks in this video". Pure: a chip per catalog look with a real frame from his reels and its count
// (0 shots = dimmed, never removed), the "Mix looks for me / One look for all" switch, the short One look list (Paper
// drawing last, a look that cannot be made off with its reason and Fix), and after a change the note with Undo: the black
// AI PICK note after a Mix, a plain note after One look (his own choice carries no AI tag).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { lookCounts } from './board.model.js';

const M = STRINGS.make;
const LOOKS = STRINGS.looks;

const thumb = (img) => (img ? html`<img src="${img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-mini">${LOOKS.text.sampleMark}</span>`);

const chipView = (c) => html`<li class="mk-chip${c.dim ? ' dim' : ''}" data-count="${c.key}" aria-label="${fmt(M.countAria, { look: c.label, n: c.count })}"><span class="mk-th lk-${c.key}">${thumb(c.img)}</span><span class="mk-cl">${c.label}</span><span class="mk-ct">${c.count}</span></li>`;

const oneLookUsed = (lines) => lines.length > 1 && lines.every((l) => l.look && l.look === lines[0].look);

function oneListView(state, busy) {
  const ordered = [...state.looks.filter((l) => l.mixable), ...state.looks.filter((l) => !l.mixable)];
  const items = ordered.map((l) => {
    const av = state.availability[l.key];
    const off = av.available === false || busy;
    const why = av.available === false ? html`<span class="mk-off">${av.reason} <span class="mk-fix"><b>${M.state.fix}</b> ${av.fix}</span></span>` : '';
    return html`<li class="${av.available === false ? 'dim' : ''}"><button type="button" class="mk-onebtn" data-one="${l.key}"${off ? html` disabled` : ''}><span class="mk-th lk-${l.key}">${thumb(l.img)}</span><span>${l.label}</span>${l.mixable ? '' : html`<span class="mk-hand">${M.pickByHand}</span>`}</button>${why}</li>`;
  });
  return html`<div class="mk-one" role="group" aria-labelledby="mk-one-h"><p class="mk-oneh" id="mk-one-h">${M.oneTitle}</p><ul>${items}</ul><button type="button" class="btn sm q" data-act="one-cancel">${M.oneCancel}</button></div>`;
}

/** note = { kind: 'mix'|'one', pickId, text, skipped: [string], notes: [string] } after a Mix or One look this session. */
function noteView(note) {
  if (!note) return '';
  const extra = [...(note.notes ?? []), ...(note.skipped ?? [])];
  const list = extra.length ? html`<ul class="mk-skip">${extra.map((s) => html`<li>${s}</li>`)}</ul>` : '';
  if (note.kind === 'mix') return html`<div class="mk-note-row">${aiPick({ reason: note.text, undoId: note.pickId })}${list}</div>`;
  return html`<div class="mk-note-row"><div class="pick mk-own"><span>${note.text}</span>${note.pickId ? html`<button type="button" class="u" data-undo="${note.pickId}">${icon('undo', { small: true })}${M.undo}</button>` : ''}</div>${list}</div>`;
}

const errorView = (e) => (e?.where === 'looks' && e.message ? html`<p class="mk-err" role="alert">${icon('warn', { small: true })}<span>${e.message} <span class="mk-fix"><b>${M.state.fix}</b> ${e.fix || M.fixGeneric}</span></span></p>` : '');

/** ui = { oneOpen, note, busy, error ({ where: 'looks', message, fix }) }. */
export function looksBarView(state, { oneOpen = false, note = null, busy = false, error = null } = {}) {
  const one = note?.kind === 'one' || (!note && oneLookUsed(state.lines));
  const off = !state.canWrite || busy;
  return html`<section class="mk-looks" aria-labelledby="mk-looks-h"><div class="mk-lrow"><h3 class="mk-lab" id="mk-looks-h">${M.looksTitle}</h3>
<ul class="mk-lookrow">${lookCounts(state).map(chipView)}</ul>
<div class="mk-mode" role="group" aria-label="${M.modeAria}"><button type="button" data-mode="mix" aria-pressed="${one ? 'false' : 'true'}"${off ? html` disabled` : ''}>${icon('mix', { small: true })}${M.mix}</button><button type="button" data-mode="one" aria-pressed="${one ? 'true' : 'false'}" aria-expanded="${oneOpen ? 'true' : 'false'}"${off ? html` disabled` : ''}>${M.one}</button></div></div>
${oneOpen && state.canWrite ? oneListView(state, busy) : ''}${noteView(note)}${errorView(error)}</section>`;
}
