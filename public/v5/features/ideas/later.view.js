// App v5 Ideas, Later: the stories he kept: put back, make, drop. Pure.
import { html } from '../../core/html.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { actionsView, mastheadOf, stampOf, warningsView } from './cutting.view.js';
import { storyHref } from './words.js';

/** `stories` in the order he kept them; `ui` = { making, asking, errors }. */
export function laterView(stories, ui = {}) {
  return html`<section class="id-list" aria-labelledby="view-h"><h2 id="view-h">${W.laterView.head}</h2>
${stories.length ? html`<ul class="slips">${stories.map((s) => html`<li class="slip" data-story="${s.id}" tabindex="-1"><div class="cut-top">${mastheadOf(s)}${stampOf(s)}</div>
<h3 class="cut-h"><a href="${storyHref(s.id)}" data-focus="title:${s.id}"${s.lang ? html` lang="${s.lang}"` : ''}>${s.title}</a></h3>
${warningsView(s, 2)}<div class="slip-acts"><button type="button" class="btn sm" data-act="putback" data-id="${s.id}" data-focus="putback:${s.id}">${W.laterView.putBack}</button>
${actionsView(s, ui, { prefix: 'later', noLater: true, dropWord: W.laterView.drop })}</div></li>`)}</ul>` : html`<p class="id-empty">${W.laterView.empty}</p>`}</section>`;
}
