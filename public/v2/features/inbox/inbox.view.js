// R4-V2 P6-B2: the Inbox markup. inboxHtml() turns the queue (pp-triage model) into the page: the day line, the group filter, the item in
// focus with ONE primary button (Enter does what it says), and the queue beside it. Every word comes from strings/en.js (block `inbox`);
// a comment, a name or a draft is data and goes through the html`` door (escaped). No inline style, no handler attribute: the route binds
// one delegated listener. A Hinglish comment or draft carries lang="hi-Latn" (Hindi script: hi).
import { html } from '../../core/dom.js';
import { attr, button, fmt, fmtHtml, safeLang } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { field } from '../../ui/field.js';
import { empty, error } from '../../ui/state.js';
import { categoryFilter } from '../../ui/category-filter.js';
import { counts, current, queueRow, queueWindow, triageFrame, visible } from '../../ui/pp-triage.js';
import { STRINGS } from '../../strings/en.js';
import { daySummary, filterOptions, planOf } from './inbox.model.js';

const T = STRINGS.inbox;
const REPLY_MAX = 500; // updateComment keeps at most 500 characters of a reply

const kbd = (text, key) => html`${text}<kbd class="pp-kbd" aria-hidden="true">${key}</kbd>`;
const avatar = (item) => html`<span class="inb-avatar" aria-hidden="true">${item.initials}</span>`;
const PRIMARY = Object.freeze({ draft: T.action.draft, send: T.action.send, copy: T.action.copy });

// ---------- the card ----------
function actions(item, plan, drafting) {
  const later = button({ label: kbd(T.action.later, 'L'), action: 'later', keyshortcuts: 'L' });
  if (plan === 'drop') return html`<div class="pp-tf-act">${button({ variant: 'primary', label: kbd(T.action.drop, 'X'), action: 'drop', keyshortcuts: 'X' })}${later}</div>`;
  const busy = drafting === item.id;
  const primary = button({ variant: 'primary', label: kbd(PRIMARY[plan], 'Enter'), action: 'keep', keyshortcuts: 'Enter', busy, busyLabel: T.action.drafting });
  const edit = button({ label: kbd(T.action.edit, 'E'), action: 'edit', keyshortcuts: 'E' });
  const drop = button({ variant: 'quiet', label: kbd(T.action.drop, 'X'), action: 'drop', keyshortcuts: 'X' });
  return html`<div class="pp-tf-act">${primary}${edit}${later}<span class="pp-tf-end">${drop}</span></div>`;
}

function draftBlock(item, ui) {
  if (item.cat === 'flagged') return html`<p class="inb-note">${fmt(T.flagged[item.flag], { platform: item.platformName })}</p>`;
  if (ui.editing) {
    return field({ id: 'draft-in', label: T.editLabel, type: 'textarea', value: ui.editText ?? item.draft, hint: T.editHint, max: REPLY_MAX, counter: true, lang: item.draftLang, attrs: { rows: 4, 'data-draft-editor': '' } });
  }
  if (!item.draft.trim()) return html`<p class="inb-note">${T.noDraft}</p>`;
  return html`<div class="inb-draft"><p class="inb-draft-h">${T.draftLabel}</p><p class="inb-draft-text"${attr('lang', safeLang(item.draftLang))}>${item.draft}</p></div>`;
}

const notes = (item, plan, ui) => html`${plan === 'copy' ? html`<p class="inb-note">${fmt(T.copyNote, { platform: item.platformName })}</p>` : ''}${plan === 'send' && ui.stopped ? html`<p class="inb-note">${T.stoppedNote}</p>` : ''}`;

function focusCard(item, ui) {
  const base = planOf(item);
  const plan = ui.editing && base !== 'drop' ? (item.canSend ? 'send' : 'copy') : base; // with the reply box open Enter sends what is in it
  const where = item.video ? html`<a class="inb-on" href="#/videos/${encodeURIComponent(item.video.id)}">${fmtHtml(T.on, { title: html`<strong>${item.video.title}</strong>` })}</a>` : '';
  const head = html`<h2 class="inb-who" id="tf-h">${avatar(item)}<span>${fmt(T.who, { author: item.author, platform: item.platformName })}</span></h2><p class="inb-meta">${fmt(T.meta, { age: item.age, group: T.catOne[item.cat] })}</p>`;
  const text = html`<p class="inb-text"${attr('lang', safeLang(item.lang))}>${item.text}</p>${where}`;
  return html`<article class="pp-tfocus${ui.enter ? ' pp-in' : ''}" id="tfocus" aria-labelledby="tf-h" data-swipe data-id="${item.id}">${head}${text}${draftBlock(item, ui)}${notes(item, plan, ui)}${actions(item, plan, ui.drafting)}</article>`;
}

// ---------- the queue ----------
function rowFor(item, selected) {
  const sub = item.video ? fmt(T.rowSub, { platform: item.platformName, video: item.video.title }) : item.platformName;
  return queueRow({ id: item.id, selected, leadHtml: avatar(item), title: item.text, lang: item.lang, sub, age: item.age });
}

function triage(queue, ui) {
  const list = visible(queue);
  const cur = current(queue);
  const { rows, hidden } = queueWindow(list, cur.id);
  return triageFrame({
    kind: 'inbox', done: queue.done, left: list.length, progressText: fmt(T.progress, { done: queue.done, left: list.length }), queueLabel: T.queue,
    rows: rows.map((it) => rowFor(it, it.id === cur.id)), moreText: hidden ? fmt(T.more, { n: hidden }) : '', focusHtml: focusCard(cur, ui),
  });
}

// ---------- the page ----------
/** inboxHtml({ queue, stopped?, editing?, editText?, drafting? (the id being drafted), enter? (play the 200 ms enter) }) */
export function inboxHtml({ queue, stopped = false, editing = false, editText = null, drafting = null, enter = false }) {
  const c = counts(queue);
  const day = daySummary(c);
  const summary = day.empty ? day.text : html`<strong>${day.strong}</strong>${day.rest} ${day.tail}`;
  const ui = { stopped, editing, editText, drafting, enter };
  const fetch = button({ label: T.fetch, action: 'fetch', size: 'sm', variant: 'quiet' });
  let body;
  let filter = '';
  if (!queue.items.length) body = empty({ title: T.wrap.title, body: T.wrap.body, action: { label: T.wrap.today, href: '#/today' } });
  else {
    filter = categoryFilter({ name: 'cat', label: T.catLegend, options: filterOptions(c, queue.cat), value: queue.cat });
    body = current(queue) ? triage(queue, ui) : html`<div class="inb-none"><p>${T.catEmpty}</p>${button({ label: fmt(T.showAll, { n: c.all }), action: 'catall', size: 'sm' })}</div>`;
  }
  return html`${pageHeader({ strip: T.strip, title: T.title, summaryHtml: summary })}<div class="inb-stack"><div class="inb-bar">${filter}${fetch}</div>${body}</div>`;
}

/** The page when the comments could not be read: one sentence and one Try again button. */
export const errorHtml = (what) => html`${pageHeader({ strip: T.strip, title: T.title })}<div class="inb-stack">${error({ what, retryAction: 'retry' })}</div>`;
