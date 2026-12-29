// App v5 Home: the one thing that needs him now, and what comes after it. Pure: model in, markup out (core/html.js escapes every value).
// No style attributes. data-focus names a control, so a redraw gives the keyboard focus back to the same one.
import { html } from '../../core/html.js';
import { kept } from '../../core/kept.js';
import { icon } from '../../ui/icons.js';
import { pictureOf, videoPicture } from '../../ui/video-picture.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { missingText } from '../../core/missing.model.js';
import { EDIT_WAITS } from '../../strings/en.edit-waits.js';
import { lengthText } from './hero.model.js';

const PLATFORM = STRINGS.post.platform;
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

/** The words of an item: a recording that waits opens Edit, so it does not say "the script is ready"; when he posts by hand there is no time to pick. */
export function wordsOf(item, manual = false) {
  const key = item.kind === 'record' && item.to === 'edit' ? 'edit' : item.kind === 'ready' && manual ? 'readyByHand' : item.kind;
  const words = W.now[key];
  if (item.editWaits) return { ...words, line: item.soundWaits ? EDIT_WAITS.listSound : EDIT_WAITS.list };
  if (key === 'edit' && item.noWords) return { ...words, line: missingText(item.noWords, 'edit') };
  return { ...words, line: fmt(words.line, { platform: PLATFORM[item.platform] ?? W.aPlatform }) };
}

export const hrefOf = (item) => (item.kind === 'stopped' ? '#/settings/safety' : `#/${item.to}/${encodeURIComponent(item.id)}`);

/** The inside of a video's small frame (ui/video-picture.js draws it the same on every screen), and the frame's class. */
export const pictureView = (v, options) => videoPicture(v, options);
export const frameClass = (v) => (pictureOf(v) ? 'hf' : 'hf paper nopic');

function factsView(facts) {
  if (!facts?.total) return '';
  const passed = fmt(facts.total === 1 ? W.checks.one : W.checks.many, { n: facts.passed, total: facts.total });
  const open = facts.open ? html`<li class="look">${icon('warn')}<span>${many(facts.open, W.open)}</span></li>` : '';
  return html`<ul class="facts"><li class="ok">${icon('check')}<span>${passed}</span></li>${open}</ul>`;
}

/** His caption style: the first word in the serif italic, on a strip of paper. */
const strip = (text) => { const [first, ...rest] = text.split(' '); return html`<span class="hw"><em>${first}</em> ${rest.join(' ')}</span>`; };
const presenter = html`<img class="me" src="${kept('/v5/look/me.webp')}" alt="" width="460" height="338" decoding="async">`;

// The frame repeats the main button for a mouse; the keyboard and a screen reader get the button only.
const heroFrame = (item, facts) => html`<a class="${frameClass(item)}" href="${hrefOf(item)}" tabindex="-1" aria-hidden="true">${pictureView(item, { words: item.title })}${item.kind === 'review' && item.coverUrl ? html`<span class="play">${icon('play')}</span>` : ''}${facts?.seconds ? html`<span class="len">${lengthText(facts.seconds)}</span>` : ''}</a>`;

/** The card. facts = hero.model.js factsOf() or null; canWait = there is another item to go to; manual = he posts by hand. */
export function heroView(item, { facts = null, canWait = false, manual = false } = {}) {
  const words = wordsOf(item, manual);
  const stop = item.kind === 'stopped';
  const later = canWait ? html`<button type="button" class="btn big" data-later="${item.key}" data-focus="later:${item.key}">${W.later}</button>` : '';
  return html`<section class="hnow${stop ? ' solo' : ''}" aria-labelledby="now-h">${stop ? '' : heroFrame(item, facts)}<div class="nb"><h1 id="now-h">${strip(words.title)}${stop ? '' : html` <q${langOf(item)}>${item.title}</q>`}</h1>
<p class="lead">${words.line}</p>${item.kind === 'review' ? factsView(facts) : ''}
<div class="acts"><a class="btn y big" href="${hrefOf(item)}" data-focus="main:${item.key}">${words.button}${icon('arrow')}</a>${later}</div></div>${presenter}</section>`;
}

/** Nothing needs him: the way to a new video. With no video yet the new video box itself is under these words (home.route.js), so no button. waits = the video of which a file is heard now (side.model.js waitsForWords). */
export function calmView(hasVideos, waits = null) {
  if (waits) return html`<section class="hnow" aria-labelledby="now-h"><a class="${frameClass(waits)}" href="#/review/${encodeURIComponent(waits.id)}" tabindex="-1" aria-hidden="true">${pictureView(waits, { words: waits.title })}</a><div class="nb"><h1 id="now-h">${strip(waits.hears ? W.hears.title : W.working.words)} <q${langOf(waits)}>${waits.title}</q></h1><p class="lead">${waits.hears || waits.hearsBeside}</p><div class="acts"><a class="btn big" href="#/edit/${encodeURIComponent(waits.id)}" data-focus="main:hears">${W.hears.button}</a></div></div>${presenter}</section>`;
  const words = hasVideos ? W.nothing : W.empty;
  const go = hasVideos ? html`<div class="acts"><button type="button" class="btn y big" data-new data-focus="main:new">${words.button}${icon('arrow')}</button></div>` : '';
  return html`<section class="hnow solo" aria-labelledby="now-h"><div class="nb"><h1 id="now-h">${strip(words.title)}</h1><p class="lead">${words.line}</p>${go}</div>${hasVideos ? presenter : ''}</section>`;
}

export const loadingView = () => html`<section class="hnow solo"><p class="lead" role="status">${W.loading}</p></section>`;
export const failedView = (why) => html`<section class="hnow solo"><div class="nb" role="alert"><p class="lead">${fmt(STRINGS.home.loadFailed, { why })}</p><div class="acts"><button type="button" class="btn big" data-retry>${STRINGS.home.retry}</button></div></div></section>`;

function rowView(item, manual) {
  const words = wordsOf(item, manual);
  const stop = item.kind === 'stopped';
  return html`<li>${stop ? html`<span class="hf paper">${icon('pause')}</span>` : html`<span class="${frameClass(item)}">${pictureView(item)}</span>`}<div><b${langOf(item)}>${stop ? words.title : item.title}</b><p>${words.line}</p></div><a class="btn" href="${hrefOf(item)}" data-focus="after:${item.key}">${words.button}${stop ? '' : html`<span class="sr">: ${item.title}</span>`}</a></li>`;
}

const NEEDS_HIM = Object.freeze(['stopped', 'fix', 'check', 'failed', 'review', 'plan']); // the kinds of the Videos tab "Needs you" (and the stop)
const TAB = Object.freeze({ ready: 'ready', ideas: 'drafts' });

function listView(name, { items, count }, { note, all, manual }) {
  if (!items.length) return '';
  const link = count > items.length ? html`<a class="tlink all" href="#/videos?tab=${TAB[name]}" data-focus="all:${name}">${all}</a>` : '';
  return html`<h2 class="sec">${W.lists[name].title}${note ? html` <span>${note}</span>` : ''}</h2><ul class="queue">${items.map((item) => rowView(item, manual))}</ul>${link}`;
}

/** Beside the card: what else needs him (with the number of the Videos tab), as a pile of prints and one line for each. The pile is a picture; the lines are the links. */
export function pileView(plan, { manual = false } = {}) {
  const { items, count } = plan.needs;
  if (!items.length) return '';
  const { needs } = W.lists;
  const note = fmt(NEEDS_HIM.includes(plan.first?.kind) ? needs.more : needs.count, { n: count });
  const prints = items.filter((item) => item.kind !== 'stopped');
  const line = (item) => { const words = wordsOf(item, manual); const stop = item.kind === 'stopped';
    return html`<li><a href="${hrefOf(item)}" data-focus="after:${item.key}"><b${langOf(item)}>${stop ? words.title : item.title}</b><span>${words.button}</span></a></li>`; };
  return html`<h2 class="sec">${needs.title} <span>${note}</span></h2><div class="stack n${prints.length}" aria-hidden="true">${prints.map((item) => html`<span class="${frameClass(item)}">${pictureView(item)}</span>`)}</div><ul class="plines">${items.map(line)}</ul>${count > items.length ? html`<a class="tlink all" href="#/videos?tab=needs" data-focus="all:needs">${fmt(needs.all, { n: plan.needsTotal })}</a>` : ''}`;
}

/** What comes after the week, from homePlan(): what is ready to post, then next ideas. */
export function afterView(plan, { manual = false } = {}) {
  const { ready, ideas } = W.lists;
  return html`${
    listView('ready', plan.ready, { note: manual ? '' : ready.note, all: ready.all, manual })}${
    listView('ideas', plan.ideas, { note: ideas.note, all: ideas.all, manual })}`;
}
