// UI3, "Other tries" of the voice, under the voice row. Pure: state + ui.tries in, markup out, in two parts: the list (drawn
// from the tries alone, so that a choice never stops a sound that plays) and the foot with the one press.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { TRIES as T } from '../../strings/en.make-files.js';
import { offAttr } from './off.js';
import { selectionsOf } from './tries.model.js';

/** ui.tries = { data (tries.model.js, null = nothing to show), open, picks: { unitId: candidateId }, ask, busy, error, fix, done } */
export function triesHeadView(state, t) {
  const done = t?.done ? html`<p class="lf-done" role="status">${t.done}</p>` : '';
  if (!t?.data) return done;
  return html`<div class="tr-head"><button type="button" class="btn sm q" data-tries="${t.open ? 'hide' : 'show'}" aria-expanded="${t.open ? 'true' : 'false'}">${t.open ? T.hide : T.show}</button>${done}</div>`;
}

const takeRow = (state, unit, take, chosen) => html`<li class="tr-take"><label><input type="radio" name="try-${unit.id}" value="${take.id}" data-trypick="${unit.id}"${take.id === chosen ? html` checked` : ''}${offAttr(!state.canWrite)}> <b>${fmt(T.take, { n: take.n })}</b>${take.id === unit.now ? html` <span class="tr-now">${T.now}</span>` : ''}</label>
<p class="tr-heard">${take.heard ? fmt(T.heard, { words: take.heard }) : T.notHeard}</p>${take.url ? html`<audio controls preload="none" src="${take.url}" aria-label="${fmt(T.hear, { n: unit.n, t: take.n })}"></audio>` : html`<p class="mk-why">${T.noSound}</p>`}</li>`;

/** The list without what is ticked: a radio he pressed is ticked already, and drawing the list again would stop a sound. */
export const listKey = (markup) => String(markup).replace(/(data-trypick="[^"]*") checked/g, '$1');

/** The sentences: each one a slip with its words, and under it every try. */
export function triesListView(state, t) {
  if (!t?.data || !t.open) return '';
  const langAttr = state.lang ? html` lang="${state.lang}"` : '';
  return html`<section class="tr" aria-labelledby="tr-h"><h3 id="tr-h">${T.title}</h3><p class="mk-why">${t.data.units.length ? T.about : T.one}</p>
${t.data.units.map((u) => html`<fieldset class="tr-unit"><legend>${fmt(T.sentence, { n: u.n })}</legend><p class="tr-words"${langAttr}>${u.text}</p><ul>${u.takes.map((take) => takeRow(state, u, take, t.picks?.[u.id] ?? u.now))}</ul></fieldset>`)}</section>`;
}

export function triesFootView(state, t) {
  if (!t?.data || !t.open || !t.data.units.length) return '';
  const error = t.error ? html`<p class="mk-err" role="alert">${t.error}${t.fix ? html` <span>${t.fix}</span>` : ''}</p>` : '';
  if (t.ask) {
    return html`<div class="confirm tr-ask" role="alertdialog" aria-label="${T.use}" aria-describedby="tr-ask-say"><p id="tr-ask-say">${T.ask}</p><div class="acts"><button type="button" class="btn sm" data-tries="cancel">${T.no}</button><button type="button" class="btn sm k" data-tries="yes">${T.yes}</button></div></div>`;
  }
  const n = selectionsOf(t.data, t.picks).length;
  return html`<div class="tr-foot"><p role="status">${n === 0 ? T.changedNone : n === 1 ? T.changedOne : fmt(T.changedMany, { n })}</p>${error}<button type="button" class="btn k" data-tries="use"${offAttr(!state.canWrite, n === 0 || t.busy)}>${t.busy ? T.using : T.use}</button></div>`;
}
