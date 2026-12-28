// The slip of the first edit (first.model.js firstModel) above the text: what it did, at most two questions, and what is
// out. Pure: data in, escaped markup out. One black button at a time: the first question's. No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { FIRST as F } from '../../strings/en.first.js';
import { clockText, lengthSaid } from './clock.model.js';
import { MAX_SECONDS } from './first.model.js';

/** "1 line" or "7 lines": the key's own words for one. */
export const counted = (key, n, more = {}) => (n === 1 ? fmt(F[`${key}One`], more) : fmt(F[key], { n, ...more }));

/** The facts as they stand in the sentence when they stand side by side ("28 September"), else one by one. */
export const factText = (facts, text) => (text.toLowerCase().includes(facts.join(' ').toLowerCase()) ? facts.join(' ') : facts.join(', '));

const press = (what, label, { main = false, small = '', mark = '', off = false } = {}) => html`<button type="button" class="btn${main ? ' k' : ''}" data-first="${what}"${off ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}${small ? html` <small>${small}</small>` : ''}</button>`;

const words = (q) => (q.kind === 'fact' ? fmt(F.fact, { facts: factText(q.facts, q.text) }) : counted(q.kind, q.n));
const under = (q) => (q.kind === 'fact' ? `"${q.text}"` : q.kind === 'unheard' ? counted('notIn', q.n) : q.numbers ? counted('numbers', q.n) : '');

function questionView(q, { main, hear, busy }) {
  const missed = q.kind === 'unheard'; // out already: "Keep" is what changes the video
  const listen = hear === 'none' ? '' : press(`hear:${q.kind}`, missed ? F.listen : q.n === 1 ? F.hearOne : F.hear, { main: main && (q.kind === 'side' || missed), small: clockText(q.hear), mark: 'play', off: busy || hear === 'wait' });
  const cut = press(`cut:${q.kind}`, q.n === 1 ? F.cutOne : F.cut, { main: main && (q.kind === 'again' || (q.kind === 'side' && hear === 'none')), small: missed ? '' : fmt(F.cutTo, { now: clockText(q.left) }), off: busy });
  const keep = missed ? press('keep:unheard', q.n === 1 ? F.keep : F.keepAll, { main: main && hear === 'none', small: fmt(F.cutTo, { now: clockText(q.left) }), off: busy })
    : q.kind === 'fact' ? press('keep:fact', F.keep, { main, off: busy }) : '';
  return html`<div class="fe-q" data-ask="${q.kind}"><p><b>${words(q)}</b>${under(q) ? html`<small>${under(q)}</small>` : ''}</p><div class="fe-acts">${listen}${keep}${cut}</div></div>`;
}

const confirmView = () => html`<div class="confirm" role="alert"><b>${F.everythingAsk}</b><div class="acts"><button type="button" class="btn sm k" data-first="all:yes">${F.everythingYes}</button><button type="button" class="btn sm" data-first="all:keep-cancel">${F.everythingNo}</button></div></div>`;

/** In More: every line back in (asked first, in the slip). */
export const everythingButton = () => html`<button type="button" class="btn" data-first="all:ask">${F.everything}</button>`;

/** One line of plain words about this edit, when there is something to say. */
function notes(m, lost) {
  return [m.byRules ? F.byRules : '', m.takes === 1 ? F.oneTake : '', m.nothing ? F.nothing : '', lost ? counted('lost', lost) : ''].filter(Boolean).join(' ');
}

/** What the last answer did, by its question: "Said again: 8 lines out, you kept 2." */
export function doneText({ kind, cut, kept, all = false }) {
  if (all) return F.allBack;
  const what = [...(cut ? [counted('doneOut', cut)] : []), ...(kept ? [cut ? fmt(F.doneKept, { n: kept }) : counted('onlyKept', kept)] : [])];
  return fmt(F.done, { about: F.about[kind], what: what.join(', ') });
}

/** What is out of the video, each kind by its number: "11 lines (4 cut by you) and 18 long pauses are out in all." Together they are the number on the tab Cuts. */
export function outText({ n, mine = 0, parts, pauses }, all = false) {
  const his = !mine ? '' : mine === n ? F.outMineAll : fmt(F.outMine, { n: mine });
  const what = [['outLines', n], ['outParts', parts], ['outPauses', pauses]].filter(([, k]) => k).map(([key, k]) => counted(key, k) + (key === 'outLines' ? his : ''));
  if (!what.length) return '';
  const list = what.length > 1 ? fmt(F.outAnd, { list: what.slice(0, -1).join(', '), last: what.at(-1) }) : what[0];
  return counted(all ? 'outAll' : 'out', n + parts + pauses, { what: list });
}

/** While lines are heard, in place of the questions: how far it is, Pause, Next and Stop. The bar's width is an attribute. */
const hearingView = (x) => html`<div class="fe-q"><p><b>${fmt(x.kept ? F.hearingKept : F.hearing, x)}</b> ${x.kind === 'unheard' ? F.staysOut : x.cuts ? F.willCut : F.areOut}</p><div class="fe-acts">${press('pause', x.paused ? F.goOn : F.pause, { mark: x.paused ? 'play' : 'pause' })}${press('next', F.next)}${press('stop', F.stop)}</div></div><svg class="fe-run" aria-hidden="true"><rect class="bg" x="0" y="0" width="100%" height="100%" rx="2"/><rect class="fg" id="e-firstbar" x="0" y="0" width="0%" height="100%" rx="2"/></svg>`;

/**
 * m: firstModel(); opts: { done: { cut, kept, now } | null (what the last answer did, while one Undo takes it back),
 * hear: 'on' | 'wait' (the preview is being made) | 'none', busy (an answer is on its way), confirm (the question of
 * "Start from everything I said"), lost (lines that changed under their question), hearing: first.hear.js slip() while lines play }.
 */
export function slipView(m, { done = null, hear = 'none', busy = false, confirm = false, lost = 0, hearing = null } = {}) {
  const length = m.before > m.now + 0.5 ? fmt(F.lengths, { before: clockText(m.before), now: lengthSaid(m, m.now) }) : lengthSaid(m, m.now);
  const title = html`<h2>${F.name}</h2><span class="fe-len">${length}</span>`;
  if (hearing) return html`<section class="fe-slip" aria-label="${F.name}"><div class="fe-h">${title}</div>${hearingView(hearing)}</section>`;
  const note = [notes(m, lost), hear === 'wait' && (m.questions.length || m.out.ks.length) ? F.hearLater : ''].filter(Boolean).join(' ');
  const said = note ? html`<p class="fe-note">${note}</p>` : '';
  const over = m.over ? html`<p class="fe-over">${counted('over', m.over, { max: MAX_SECONDS / 60, now: lengthSaid(m, m.now) })}</p>` : '';
  const undo = done ? press('undo', F.undo, { mark: 'undo', off: busy }) : '';
  const listen = m.out.ks.length && hear !== 'none' ? html`<button type="button" class="fe-link" data-first="hear:out"${hear === 'wait' || busy ? html` aria-disabled="true"` : ''}>${F.hearOut} (${clockText(m.out.hear)})</button>` : '';
  const gone = outText(m.out, Boolean(done));
  const out = gone ? html`<span>${gone}</span>` : '';
  // Nothing is asked any more: one line, smaller than the text under it.
  if (!m.questions.length) return html`<section class="fe-slip fe-short" aria-label="${F.name}"><div class="fe-line">${title}${done ? html`<b>${doneText(done)}</b>` : ''}${out}${listen}${undo}</div>${said}${over}${confirm ? confirmView() : ''}</section>`;
  return html`<section class="fe-slip" aria-label="${F.name}"><div class="fe-h">${title}</div>${said}${confirm ? confirmView() : ''}${done ? html`<div class="fe-q"><p><b>${doneText(done)}</b></p><div class="fe-acts">${undo}</div></div>` : ''}${m.questions.map((q, i) => questionView(q, { main: i === 0 && !confirm, hear, busy }))}${over}${out ? html`<div class="fe-foot">${out}${listen}</div>` : ''}</section>`;
}

/**
 * On a video of several takes that has no first edit: the way to one. offer: { takes, ai } (src/web/api-editor-first.js);
 * making: it is on its way; error: why it could not be made; note: what is no error (it is still being made).
 */
export function offerView({ takes, ai }, { making = false, error = '', note = '' } = {}) {
  const reads = making ? fmt(F.making, { n: takes }) : F.reads[ai];
  const acts = making ? '' : html`<div class="fe-acts">${press('make:ai', fmt(F.make, { n: takes }))}${ai === 'google' ? press('make:rules', F.makeRules) : ''}</div>`;
  return html`<section class="fe-slip" aria-label="${F.name}"><div class="fe-h"><h2>${F.name}</h2></div><div class="fe-q"><p><b>${F.offer}</b><small role="status">${reads}</small></p>${acts}</div>${note ? html`<p class="say" role="status">${note}</p>` : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</section>`;
}
