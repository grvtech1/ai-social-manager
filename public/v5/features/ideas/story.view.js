// App v5 Ideas: the open story, a sheet over the board with its own address: every fact with its sources and state, a flag for a page that is
// wrong, the reasons for and against, other stories on the same thing, and Make. Pure; the route opens it as a modal dialog.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { actionsView, mastheadOf, stampOf, warningsView, whyLineView } from './cutting.view.js';
import { reasonText, storyHref, viewHref, whenText } from './words.js';

const T = W.story;
const outside = (url, label, focus) => (url ? html`<a class="link" href="${url}" target="_blank" rel="noopener noreferrer" data-focus="${focus}" aria-label="${fmt(T.openSource, { name: label })}">${label}</a>` : html`<span>${label}</span>`);

const factsView = (s) => html`<section><h3>${T.facts}</h3>${s.facts.length ? html`<ul class="sheet-facts">${s.facts.map((f, i) => html`<li class="f-${f.state}"><span class="f-state">${W.state[f.state]}</span><p>${f.text}</p>
${f.byCompany ? html`<p class="f-note">${W.byCompany}</p>` : ''}${f.rumour ? html`<p class="f-note">${W.rumour}</p>` : ''}
<p class="f-from">${f.sources.map((x, j) => html`${j ? ', ' : ''}${outside(x.url, x.publisher || x.title, `fact:${i}:${j}`)}`)}</p></li>`)}</ul>` : html`<p>${T.noFacts}</p>`}</section>`;

const flagForm = (x, note = '') => html`<form data-form="flag" data-source="${x.id}" novalidate><label class="f"><span>${T.flagLabel}</span><textarea class="in" name="note" rows="2" maxlength="300" data-focus="note:${x.id}">${note}</textarea></label>
<p class="f-note">${fmt(T.flagNote, { name: x.publisher })}</p>
<button type="submit" class="btn sm k" data-focus="flagsave:${x.id}">${T.flagSave}</button> <button type="button" class="link" data-act="flag-cancel" data-focus="flagcancel:${x.id}">${W.cancel}</button></form>`;

const sourcesView = (s, view) => (s.sources.length ? html`<section><h3>${T.sources}</h3><ul class="sheet-sources">${s.sources.map((x) => html`<li><p><b>${x.publisher}</b> <span class="muted">${whenText(x.publishedAt, view.now)}</span></p>
<p>${outside(x.url, x.title || x.publisher, `source:${x.id}`)}</p>
${x.status === 'active'
    ? (view.flagging === x.id ? flagForm(x, view.note) : html`<button type="button" class="link" data-act="flag" data-source="${x.id}" data-focus="flag:${x.id}">${T.flag}</button>`)
    : html`<p class="f-note">${T.flagged}</p><button type="button" class="link" data-act="unflag" data-source="${x.id}" data-focus="unflag:${x.id}">${T.unflag}</button>`}</li>`)}</ul>
${view.flagSay ? html`<p class="paste-say${view.flagBad ? ' bad' : ''}" role="${view.flagBad ? 'alert' : 'status'}">${view.flagSay}</p>` : ''}</section>` : '');

const sidesView = (s) => {
  const { pro, con } = s.sides;
  if (!pro.length && !con.length) return html`<section><h3>${T.pro}</h3><p>${W.noReasons}</p></section>`;
  return html`<section class="sheet-sides"><div><h3>${T.pro}</h3><ul>${pro.map((k) => html`<li class="good">${reasonText(k, true)}</li>`)}</ul></div>
<div><h3>${T.con}</h3>${con.length ? html`<ul>${con.map((k) => html`<li class="bad">${reasonText(k, false)}</li>`)}</ul>` : html`<p>${T.nothingAgainst}</p>`}</div></section>`;
};

const packView = (view) => {
  if (view.checking) return html`<p role="status">${T.checking}</p>`;
  const pack = view.pack;
  const again = view.checkError ? html`<p class="cut-error" role="alert">${fmt(T.checkFailed, { why: view.checkError.replace(/\.?$/, '.') })}</p>` : '';
  if (!pack) return html`${again}<button type="button" class="btn sm" data-act="check" data-focus="check">${T.check}</button>`;
  const sure = (pack.facts ?? []).filter((f) => f.usable);
  return html`${sure.length ? html`<h4>${T.confirmed}</h4><ul class="sheet-sure">${sure.map((f) => html`<li>${f.quote ?? f.text ?? ''}${f.disputed ? html` <span class="f-state">${T.disputedMark}</span>${f.sayInstead ? html` <span class="f-note">${fmt(T.sayInstead, { words: f.sayInstead })}</span>` : ''}` : ''}</li>`)}</ul>` : html`<p>${T.noneConfirmed}</p>`}
${pack.numberDisagreements?.length ? html`<h4>${T.disputes}</h4><ul>${pack.numberDisagreements.map((d) => html`<li>${d.context}: ${d.values.join(' or ')}</li>`)}</ul>` : ''}
${pack.doNotUse?.length ? html`<h4>${T.notLoaded}</h4><ul>${pack.doNotUse.map((d) => html`<li>${d.url}: ${d.reason}</li>`)}</ul>` : ''}`;
};

/** The inside of the sheet (the route keeps one <dialog> and writes this into it). `view` = { making, asking, errors, flagging, flagSay, flagBad, pack, checking, checkError, others: story[], now }. */
export function storyView(s, view = {}) {
  return html`<div class="sheet-bar"><button type="button" class="btn sm" data-act="close" data-focus="close">${T.close}</button></div>
<div class="sheet-body"><div class="cut-top">${mastheadOf(s)}${stampOf(s)}</div>
<h2 id="sheet-h" class="sheet-h" tabindex="-1"${s.lang ? html` lang="${s.lang}"` : ''}>${s.title}</h2>
${s.what.map((line) => html`<p class="cut-what">${line}</p>`)}
${whyLineView(s)}${warningsView(s)}
${factsView(s)}
${sidesView(s)}
${sourcesView(s, view)}
${s.sources.length ? html`<section class="sheet-check">${packView(view)}</section>` : ''}
${view.others?.length ? html`<section><h3>${T.others}</h3><ul>${view.others.map((o) => html`<li><a class="link" href="${storyHref(o.id)}" data-focus="other:${o.id}">${o.title}</a></li>`)}</ul></section>` : ''}
</div>
<div class="sheet-foot">${actionsView(s, view, { main: true, prefix: 'sheet' })}</div>`;
}

/** The story could not be read: say why, and ask again only when he presses. */
export const unreadView = (why) => html`<div class="sheet-bar"><button type="button" class="btn sm" data-act="close" data-focus="close">${T.close}</button></div>
<div class="sheet-body"><h2 id="sheet-h" class="sheet-h" tabindex="-1">${T.unread}</h2><p role="alert">${why.replace(/\.?$/, '.')}</p><p><button type="button" class="btn k" data-act="made-retry" data-focus="made-retry">${W.retry}</button></p></div>`;

export const missingView = () => html`<div class="sheet-bar"><button type="button" class="btn sm" data-act="close" data-focus="close">${T.close}</button></div>
<div class="sheet-body"><h2 id="sheet-h" class="sheet-h" tabindex="-1">${T.missing}</h2><p><a class="btn k" href="${viewHref('today')}" data-focus="back">${T.back}</a></p></div>`;
