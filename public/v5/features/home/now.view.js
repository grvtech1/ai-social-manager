// App v5 Home: the one thing that needs him now, and what comes after it. Pure: model in, markup out (core/html.js escapes every value).
// No style attributes. data-focus names a control, so a redraw gives the keyboard focus back to the same one.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { lengthText } from './hero.model.js';

const PLATFORM = STRINGS.post.platform;
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

/** The words of an item: a recording that waits opens Edit, so it does not say "the script is ready"; when he posts by hand there is no time to pick. */
export function wordsOf(item, manual = false) {
  const key = item.kind === 'record' && item.to === 'edit' ? 'edit' : item.kind === 'ready' && manual ? 'readyByHand' : item.kind;
  const words = W.now[key];
  return { ...words, line: fmt(words.line, { platform: PLATFORM[item.platform] ?? W.aPlatform }) };
}

export const hrefOf = (item) => (item.kind === 'stopped' ? '#/settings/safety' : `#/${item.to}/${encodeURIComponent(item.id)}`);

/** The inside of a video's frame: its cover, or its title on paper. A cover that is gone turns into the paper (home.route.js reads data-title). */
export const pictureView = (v) => (v.coverUrl
  ? html`<img src="${v.coverUrl}" alt="" decoding="async" data-title="${v.title}">`
  : html`<span class="pt"${langOf(v)}>${v.title}</span>`);
export const frameClass = (v) => (v.coverUrl ? 'hf' : 'hf paper');

function factsView(facts) {
  if (!facts?.total) return '';
  const passed = fmt(facts.total === 1 ? W.checks.one : W.checks.many, { n: facts.passed, total: facts.total });
  const open = facts.open ? html`<li class="look">${icon('warn')}<span>${many(facts.open, W.open)}</span></li>` : '';
  return html`<ul class="facts"><li class="ok">${icon('check')}<span>${passed}</span></li>${open}</ul>`;
}

// The frame repeats the main button for a mouse; the keyboard and a screen reader get the button only.
const heroFrame = (item, facts) => html`<a class="${frameClass(item)}" href="${hrefOf(item)}" tabindex="-1" aria-hidden="true">${pictureView(item)}${item.kind === 'review' && item.coverUrl ? html`<span class="play">${icon('play')}</span>` : ''}${facts?.seconds ? html`<span class="len">${lengthText(facts.seconds)}</span>` : ''}</a>`;

/** The card. facts = hero.model.js factsOf() or null; canWait = there is another item to go to; manual = he posts by hand. */
export function heroView(item, { facts = null, canWait = false, manual = false } = {}) {
  const words = wordsOf(item, manual);
  const stop = item.kind === 'stopped';
  const later = canWait ? html`<button type="button" class="btn big" data-later="${item.key}" data-focus="later:${item.key}">${W.later}</button>` : '';
  return html`<section class="hnow${stop ? ' solo' : ''}" aria-labelledby="now-h">${stop ? '' : heroFrame(item, facts)}<div class="nb"><h1 id="now-h">${words.title}${stop ? '' : html` <q${langOf(item)}>${item.title}</q>`}</h1>
<p class="lead">${words.line}</p>${item.kind === 'review' ? factsView(facts) : ''}
<div class="acts"><a class="btn y big" href="${hrefOf(item)}" data-focus="main:${item.key}">${words.button}${icon('arrow')}</a>${later}</div></div></section>`;
}

/** Nothing needs him (or there is no video yet): the way to a new one. */
export function calmView(hasVideos) {
  const words = hasVideos ? W.nothing : W.empty;
  return html`<section class="hnow solo" aria-labelledby="now-h"><div class="nb"><h1 id="now-h">${words.title}</h1><p class="lead">${words.line}</p><div class="acts"><button type="button" class="btn y big" data-new data-focus="main:new">${words.button}${icon('arrow')}</button></div></div></section>`;
}

export const loadingView = () => html`<section class="hnow solo"><p class="lead" role="status">${W.loading}</p></section>`;
export const failedView = (why) => html`<section class="hnow solo"><div class="nb" role="alert"><p class="lead">${fmt(STRINGS.home.loadFailed, { why })}</p><div class="acts"><button type="button" class="btn big" data-retry>${STRINGS.home.retry}</button></div></div></section>`;

function rowView(item, manual) {
  const words = wordsOf(item, manual);
  const stop = item.kind === 'stopped';
  return html`<li>${stop ? html`<span class="hf paper">${icon('pause')}</span>` : html`<span class="${frameClass(item)}">${pictureView(item)}</span>`}<div><b${langOf(item)}>${stop ? words.title : item.title}</b><p>${words.line}</p></div><a class="btn" href="${hrefOf(item)}" data-focus="after:${item.key}">${words.button}${stop ? '' : html`<span class="sr">: ${item.title}</span>`}</a></li>`;
}

/** The next items and how many more need him (more = every one but the card's). Nothing when the card's is the only one. */
export function afterView(items, more, { manual = false } = {}) {
  if (!items.length) return html``;
  const all = more > items.length ? html`<a class="tlink all" href="#/videos" data-focus="all">${W.seeAll}</a>` : '';
  return html`<h2 class="sec">${W.after} <span>${many(more, W.more)}</span></h2><ul class="queue">${items.map((item) => rowView(item, manual))}</ul>${all}`;
}
