// The slip of the first edit (first.model.js firstModel) above the text: what it did, at most two questions, and what is
// out. Pure: data in, escaped markup out. One black button at a time: the first question's. No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { FIRST as F } from '../../strings/en.first.js';
import { clockText } from './clock.model.js';
import { MAX_SECONDS } from './first.model.js';

/** "1 line" or "7 lines": the key's own words for one. */
export const counted = (key, n, more = {}) => (n === 1 ? fmt(F[`${key}One`], more) : fmt(F[key], { n, ...more }));

/** The facts as they stand in the sentence when they stand side by side ("28 September"), else one by one. */
export const factText = (facts, text) => (text.toLowerCase().includes(facts.join(' ').toLowerCase()) ? facts.join(' ') : facts.join(', '));

const press = (what, label, { main = false, small = '', mark = '', off = false } = {}) => html`<button type="button" class="btn${main ? ' k' : ''}" data-first="${what}"${off ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}${small ? html` <small>${small}</small>` : ''}</button>`;

const words = (q) => (q.kind === 'fact' ? fmt(F.fact, { facts: factText(q.facts, q.text) }) : counted(q.kind, q.n));
const under = (q) => (q.kind === 'fact' ? `"${q.text}"` : q.numbers ? counted('numbers', q.n) : '');

function questionView(q, { main, hear, busy }) {
  const listen = hear === 'none' ? '' : press(`hear:${q.kind}`, q.n === 1 ? F.hearOne : F.hear, { main: main && q.kind === 'side', small: clockText(q.hear), mark: 'play', off: busy || hear === 'wait' });
  const cut = press(`cut:${q.kind}`, q.n === 1 ? F.cutOne : F.cut, { main: main && (q.kind === 'again' || (q.kind === 'side' && hear === 'none')), small: fmt(F.cutTo, { now: clockText(q.left) }), off: busy });
  const keep = q.kind === 'fact' ? press('keep:fact', F.keep, { main, off: busy }) : '';
  return html`<div class="fe-q" data-ask="${q.kind}"><p><b>${words(q)}</b>${under(q) ? html`<small>${under(q)}</small>` : ''}</p><div class="fe-acts">${listen}${keep}${cut}</div></div>`;
}

const confirmView = () => html`<div class="confirm" role="alert"><b>${F.everythingAsk}</b><div class="acts"><button type="button" class="btn sm k" data-first="all:yes">${F.everythingYes}</button><button type="button" class="btn sm" data-first="all:keep-cancel">${F.everythingNo}</button></div></div>`;

/** In More: every line back in (asked first, in the slip). */
export const everythingButton = () => html`<button type="button" class="btn" data-first="all:ask">${F.everything}</button>`;

/** One line of plain words about this edit, when there is something to say. */
function notes(m, lost) {
  return [m.byRules ? F.byRules : '', m.takes === 1 ? F.oneTake : '', m.nothing ? F.nothing : '', lost ? counted('lost', lost) : ''].filter(Boolean).join(' ');
}

/** "17 lines out, 2 kept. 3:41 now." */
export function doneText({ cut, kept, now, all = false }) {
  if (all) return F.allBack;
  if (!cut) return fmt(F.allKept, { n: kept });
  return fmt(F.done, { what: [counted('doneOut', cut), ...(kept ? [fmt(F.doneKept, { n: kept })] : [])].join(', '), now: clockText(now) });
}

/** While lines are heard, in place of the questions: how far it is, Pause, Next and Stop. The bar's width is an attribute. */
const hearingView = (x) => html`<div class="fe-q"><p><b>${fmt(x.kept ? F.hearingKept : F.hearing, x)}</b> ${x.cuts ? F.willCut : F.areOut}</p><div class="fe-acts">${press('pause', x.paused ? F.goOn : F.pause, { mark: x.paused ? 'play' : 'pause' })}${press('next', F.next)}${press('stop', F.stop)}</div></div><svg class="fe-run" aria-hidden="true"><rect class="bg" x="0" y="0" width="100%" height="100%" rx="2"/><rect class="fg" id="e-firstbar" x="0" y="0" width="0%" height="100%" rx="2"/></svg>`;

/**
 * m: firstModel(); opts: { done: { cut, kept, now } | null (what the last answer did, while one Undo takes it back),
 * hear: 'on' | 'wait' (the preview is being made) | 'none', busy (an answer is on its way), confirm (the question of
 * "Start from everything I said"), lost (lines that changed under their question), hearing: first.hear.js slip() while lines play }.
 */
export function slipView(m, { done = null, hear = 'none', busy = false, confirm = false, lost = 0, hearing = null } = {}) {
  const head = html`<div class="fe-h"><h2>${F.name}</h2><span>${fmt(F.lengths, { before: clockText(m.before), now: clockText(m.now) })}</span></div>`;
  if (hearing) return html`<section class="fe-slip" aria-label="${F.name}">${head}${hearingView(hearing)}</section>`;
  const note = [notes(m, lost), hear === 'wait' && (m.questions.length || m.out.n) ? F.hearLater : ''].filter(Boolean).join(' ');
  const over = m.over ? html`<p class="fe-over">${counted('over', m.over, { max: MAX_SECONDS / 60, now: clockText(m.now) })}</p>` : '';
  const result = done ? html`<div class="fe-q"><p><b>${doneText(done)}</b></p><div class="fe-acts">${press('undo', F.undo, { mark: 'undo', off: busy })}</div></div>` : '';
  const out = m.out.n ? html`<p class="fe-foot"><span>${counted(done ? 'outAll' : 'out', m.out.n)}</span>${hear === 'none' ? '' : html` <button type="button" class="fe-link" data-first="hear:out"${hear === 'wait' || busy ? html` aria-disabled="true"` : ''}>${F.hearOut} (${clockText(m.out.hear)})</button>`}</p>` : '';
  return html`<section class="fe-slip" aria-label="${F.name}">${head}${note ? html`<p class="fe-note">${note}</p>` : ''}${confirm ? confirmView() : ''}${result}${m.questions.map((q, i) => questionView(q, { main: i === 0 && !confirm, hear, busy }))}${over}${out}</section>`;
}
