// App v5 Ideas, All topics: everything found, with search and a filter; start or drop; drawn in parts when long. The search box is drawn once
// (topicsView) and only the list under it is redrawn (topicListView), so typing is never interrupted. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { actionsView, stampOf } from './cutting.view.js';
import { TOPIC_FILTERS, TOPIC_PART } from './lists.model.js';
import { ageText, countText, storyHref } from './words.js';

const T = W.topics;

export function topicsView({ q = '', filter = 'all' } = {}) {
  return html`<section class="id-list" aria-labelledby="view-h"><h2 id="view-h">${T.head}</h2>
<form class="topic-find" data-form="search" role="search" novalidate><label class="f grow"><span>${T.search}</span><input class="in" type="search" name="q" value="${q}" data-focus="q" autocomplete="off"></label>
<fieldset class="filters"><legend>${T.filterLabel}</legend>${TOPIC_FILTERS.map((f) => html`<button type="button" class="btn sm" data-act="filter" data-filter="${f}" data-focus="filter:${f}" aria-pressed="${f === filter ? 'true' : 'false'}">${T.filters[f]}</button>`)}</fieldset></form>
<div id="topic-slot"></div></section>`;
}

/** `stories` = the filtered list; `ui` = { shown, searching, capped, making, asking, errors }. */
export function topicListView(stories, ui = {}) {
  const offButton = ui.offCount ? html`<p><button type="button" class="btn sm quiet" data-act="off" data-focus="off" aria-pressed="${ui.off ? 'true' : 'false'}">${fmt(T.offShow, { n: ui.offCount })}</button></p>` : '';
  if (!stories.length) return html`${offButton}<p class="id-empty">${ui.searching ? T.none : T.empty}</p>`;
  const shown = stories.slice(0, ui.shown ?? TOPIC_PART);
  const more = stories.length - shown.length;
  return html`${offButton}<p class="muted" role="status">${countText(stories.length, T.countOne, T.count)}${ui.capped ? ` ${T.cut}` : ''}</p>
<ul class="rows">${shown.map((s) => html`<li class="row-topic" data-story="${s.id}" tabindex="-1"><div><h3 class="cut-h"><a href="${storyHref(s.id)}" data-focus="title:${s.id}"${s.lang ? html` lang="${s.lang}"` : ''}>${s.title}</a></h3>
<p class="thin-meta">${stampOf(s)} <span>${s.masthead}</span>${s.off ? html` <b>${T.offMark}</b>` : ''}${s.ageHours === null ? '' : html` <span>${ageText(s.ageHours)}</span>`}</p></div>
${actionsView(s, ui, { prefix: 'all', noLater: true, makeWord: T.make, dropWord: T.drop })}</li>`)}</ul>
${more > 0 ? html`<p class="id-more"><button type="button" class="btn sm" data-act="more-topics" data-focus="more">${fmt(W.showMore, { n: Math.min(TOPIC_PART, more) })}</button></p>` : ''}`;
}
