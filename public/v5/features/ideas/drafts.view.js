// App v5 Ideas, Drafts: ideas the app wrote (approve, reject, ask for new ones) on one side, a blank card for an idea of his own on the other. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { countText } from './words.js';

const D = W.drafts;

const field = (name, label, value, max, extra = '') => html`<label class="f"><span>${label}</span><input class="in" name="${name}" maxlength="${max}" value="${value ?? ''}" data-focus="own:${name}"${extra}></label>`;

/** The blank index card. `form` = { values: { title, first, points }, problem: 'title'|'first'|'points'|'', say, busy }. */
export function ownFormView({ values = {}, problem = '', say = '', busy = false } = {}) {
  const more = Boolean(values.points) || problem === 'points';
  return html`<form class="slip own" data-form="own" novalidate aria-labelledby="own-h"><h3 id="own-h">${D.ownHead}</h3>
${field('title', D.ownTitle, values.title, 100)}
${field('first', D.ownFirst, values.first, 120)}
<p class="muted">${D.ownShort}</p>
<details${more ? html` open` : ''}><summary data-focus="own:more">${D.ownMore}</summary>
<label class="f"><span>${D.ownPoints}</span><textarea class="in" name="points" rows="4" data-focus="own:points">${values.points ?? ''}</textarea></label></details>
<p class="muted">${fmt(D.ownEnd, { cta: D.cta })}</p>
${problem ? html`<p class="cut-error" role="alert">${D.problems[problem]}</p>` : ''}${say ? html`<p class="cut-error" role="alert">${say}</p>` : ''}
<button type="submit" class="btn k" data-focus="own:save"${busy ? html` aria-busy="true" aria-disabled="true"` : ''}>${D.ownSave}</button></form>`;
}

const draftView = (x, busy) => {
  const idea = x.idea ?? {};
  const problems = x.verification?.problems ?? [];
  return html`<li class="slip"><h3 class="cut-h">${idea.title}</h3>${idea.question && idea.question !== idea.title ? html`<p>${idea.question}</p>` : ''}${idea.takeaway ? html`<p class="muted">${idea.takeaway}</p>` : ''}
${x.status === 'needs_fix' ? html`<p class="cut-error">${D.needsFix} ${problems.join('. ')}</p>` : ''}
<div class="cut-acts">${x.status === 'pending' ? html`<button type="button" class="btn sm" data-act="approve" data-id="${x.id}" data-focus="approve:${x.id}"${busy === x.id ? html` aria-busy="true" aria-disabled="true"` : ''}>${D.approve}</button>` : ''}
<button type="button" class="btn sm quiet" data-act="reject" data-id="${x.id}" data-focus="reject:${x.id}"${busy === x.id ? html` aria-disabled="true"` : ''}>${D.reject}</button></div></li>`;
};

/** `data` = GET /api/ideas/drafts (or null while it loads); `ui` = { asking, busy: draftId, say, bad }. The card of his own idea is drawn by the tab. */
export function draftsView(data, ui = {}) {
  return html`<section class="id-list id-drafts" aria-labelledby="view-h"><div class="list-main"><div class="list-head"><h2 id="view-h">${D.head}</h2>
<p class="list-acts"><button type="button" class="btn k" data-act="ask" data-focus="ask"${ui.asking ? html` aria-busy="true" aria-disabled="true"` : ''}>${D.ask}</button></p></div>
${data ? html`<p class="muted">${countText(data.pool ?? 0, D.poolOne, D.pool)}</p>` : ''}
${ui.asking ? html`<p class="paste-say" role="status">${D.asking}</p>` : ui.say ? html`<p class="paste-say${ui.bad ? ' bad' : ''}" role="${ui.bad ? 'alert' : 'status'}">${ui.say}</p>` : ''}
${!data ? html`<p class="id-empty" role="status">${W.loading}</p>` : data.drafts?.length ? html`<ul class="slips">${data.drafts.map((x) => draftView(x, ui.busy))}</ul>` : html`<p class="id-empty">${D.empty}</p>`}</div>
<div class="list-side" id="own-slot"></div></section>`;
}
