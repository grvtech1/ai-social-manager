// App v5 Comments: the page around the chosen comment: heading, index tabs, the tray of slips, the calm pages, the note strip.
// Pure: data in, markup out. Every value is escaped by html``.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { plural, hashOf, commentLang } from './comments.model.js';

export const PAGE = html`<div class="wrap cm-page"><header class="cm-head"><h1>${COM.title}</h1><div id="cm-head-slot"></div></header>
<div id="cm-held-slot"></div><div id="cm-state-slot"></div>
<div class="cm-desk" id="cm-desk" hidden><section class="cm-left" aria-label="${COM.tray.label}"><div id="cm-tabs-slot"></div><div id="cm-tray-slot"></div></section><div class="cm-right" id="cm-sheet-slot"></div></div>
<div id="cm-aside-slot"></div><div id="cm-ask-slot"></div><div id="cm-note-slot"></div><div id="cm-more-slot"></div>
<p class="sr" id="cm-say" role="status"></p></div>`;

const lang = (code) => (code ? html` lang="${code}"` : '');
const platformMark = (item) => html`<span class="cm-pf cm-pf-${item.platform}">${COM.platform[item.platform] ?? item.platformName}</span>`;
export const videoLine = (item) => (item.video ? fmt(COM.tray.on, { video: item.video.title || COM.tray.unknownVideo }) : item.hasPost ? COM.tray.unknownVideo : COM.tray.noVideo);

export function headView({ line }) {
  return html`<p class="cm-line">${line}</p>`;
}

/** A count over a list cut at 200 is a floor: it gets a plus, unless the server says it is all of them. */
const floor = (tab, cut) => Boolean(cut) && (tab.key === 'all' || tab.key === 'flagged'
  || (cut.more && tab.key !== 'later' && !(tab.key === 'correction' && cut.total !== null && cut.wrong <= tab.n)));

export function tabsView(tabs, { cut = null } = {}) {
  return html`<div class="cm-tabs" role="group" aria-label="${COM.tabs.label}">${tabs.map((t) => html`<button type="button" class="cm-tab cm-tab-${t.key}" data-act="cat" data-cat="${t.key}" data-focus="cat-${t.key}" aria-pressed="${t.current ? 'true' : 'false'}">${t.label} <b>${floor(t, cut) ? `${t.n}+` : t.n}</b></button>`)}</div>`;
}

/** The one small stamp of a slip: what already happened to it. */
function slipStamp(item, { written, seconds }) {
  if (seconds !== null) return html`<span class="cm-stamp cm-s-wait" data-count="${item.id}">${fmt(COM.wait.count, { n: seconds })}</span>`;
  if (item.sendState === 'check') return html`<span class="cm-stamp cm-s-check">${COM.tray.check}</span>`;
  if (written) return html`<span class="cm-stamp cm-s-written">${COM.tray.written}</span>`;
  if (!item.canSend && item.cat !== 'flagged') return html`<span class="cm-stamp cm-s-pasted">${COM.tray.pasted}</span>`;
  return '';
}

export function slipView(item, { current = false, written = false, seconds = null } = {}) {
  return html`<li><button type="button" class="cm-slip cm-k-${item.cat}" data-act="pick" data-id="${item.id}" data-focus="slip-${item.id}" aria-current="${current ? 'true' : 'false'}">
    <span class="cm-who"><b${lang(commentLang(item.author))}>${item.author}</b>${platformMark(item)}<span class="cm-age">${item.age}</span></span>
    <span class="cm-kind">${COM.kind[item.cat]}</span>
    <span class="cm-words"${lang(item.lang)}>${item.text}</span>
    <span class="cm-foot"><span class="cm-on">${videoLine(item)}</span>${slipStamp(item, { written, seconds })}</span>
  </button></li>`;
}

export function trayView(items, { currentId, limit, written = () => false, seconds = () => null }) {
  if (!items.length) return html`<p class="cm-none">${COM.tray.none} <button type="button" class="cm-link" data-act="cat" data-cat="all">${COM.tray.showAll}</button></p>`;
  const rest = items.length - limit;
  return html`<ul class="cm-tray">${items.slice(0, limit).map((item) => slipView(item, { current: item.id === currentId, written: written(item), seconds: seconds(item) }))}</ul>
    ${rest > 0 ? html`<button type="button" class="btn cm-moreslips" data-act="show-more">${fmt(COM.tray.more, { n: Math.min(rest, limit) })}</button>` : ''}
    <p class="cm-keys">${COM.keys}</p>`;
}

export function loadingView() {
  const slip = html`<div class="cm-ghost"><i></i><i></i><i></i></div>`;
  return html`<div class="cm-loading"><p class="sr">${COM.loading}</p><div class="cm-ghosts" aria-hidden="true">${slip}${slip}${slip}</div><div class="cm-ghost cm-ghost-sheet" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>`;
}

export const failedView = (why) => html`<section class="cm-calm cm-failed" role="alert"><p class="cm-calm-h">${COM.failed}</p><p>${why}.</p><button type="button" class="btn y" data-act="retry" data-focus="retry">${COM.retry}</button></section>`;

/** Nothing waits: when the app last looked, "Look now", what is in Later, and why nothing may be arriving. */
export function emptyView({ lookedText, looking, note, fetchOn, missing = [], later = 0 }) {
  return html`<section class="cm-calm" aria-labelledby="cm-calm-h">
    <h2 id="cm-calm-h" class="cm-calm-h" tabindex="-1">${COM.empty.heading}</h2>
    ${note ? '' : html`<p class="cm-calm-when">${lookedText ? fmt(COM.empty.looked, { when: lookedText }) : COM.empty.never}</p>`}
    <button type="button" class="btn y" data-act="look" data-focus="look"${looking ? html` disabled aria-busy="true"` : ''}>${looking ? COM.empty.looking : COM.empty.look}</button>
    ${note ? html`<p class="cm-calm-note">${note}</p>` : ''}
    ${later ? html`<p><button type="button" class="cm-link" data-act="cat" data-cat="later">${plural(later, COM.empty.later)}</button></p>` : ''}
    ${fetchOn ? '' : html`<p class="cm-warn">${COM.empty.off} <a class="cm-link" href="#/settings">${COM.empty.offFix}</a></p>`}
    ${missing.map((p) => html`<p class="cm-warn">${fmt(COM.empty.notConnected, { platform: COM.platform[p] })} <a class="cm-link" href="#/settings">${COM.sheet.settings}</a></p>`)}
  </section>`;
}

/** The last step, and replies still waiting that are not the one on the desk. */
/** Replies queued to go: the words, and the way to stop one. */
export const heldView = (held) => (held.length ? html`<section class="cm-held" aria-labelledby="cm-held-h"><h2 id="cm-held-h">${COM.held.heading}</h2>
  <ul>${held.map((h) => html`<li class="cm-held-row"><div><p class="cm-held-who">${h.name}</p><p class="cm-held-text"${lang(commentLang(h.text))}>${h.text}</p>
    <p class="cm-hint">${h.running ? COM.held.running : h.paused ? COM.held.paused : COM.held.queued}</p></div>
    ${h.running || !h.jobId ? '' : html`<button type="button" class="btn" data-act="do-not-send" data-id="${h.id}" data-focus="stop-${h.id}">${COM.held.stop}<span class="sr"> ${fmt(COM.sheet.answerFor, { name: h.name })}</span></button>`}</li>`)}</ul></section>` : '');

/** What he ignored, or copied by hand: folded away, never lost. rows: null while it is being read. */
export const asideView = (rows, open) => html`<section class="cm-aside"><button type="button" class="cm-link" data-act="aside" data-focus="aside" aria-expanded="${open ? 'true' : 'false'}">${COM.aside.open}</button>
  ${open ? (rows === null ? html`<p class="cm-hint">${COM.aside.loading}</p>` : ignoredView(rows)) : ''}</section>`;
export const ignoredView = (rows) => (rows.length ? html`<ul>${rows.map((r) => html`<li class="cm-held-row"><div><p class="cm-held-who">${String(r.author ?? '').trim() || COM.viewer} <span class="cm-hint">${r.status === 'ignored' ? COM.aside.ignored : COM.aside.copied}</span></p>
  <p class="cm-held-text"${lang(commentLang(r.text))}>${r.text}</p></div><button type="button" class="btn" data-act="put-back" data-id="${r.id}" data-focus="back-${r.id}">${COM.aside.back}</button></li>`)}</ul>` : html`<p class="cm-hint">${COM.aside.none}</p>`);

export function noteView(strip, waiting = [], aside = null) {
  if (!strip && !aside && !waiting.length) return '';
  return html`<div class="cm-note">
    ${waiting.map((w) => html`<p class="cm-note-row"><span data-count="${w.id}" data-name="${w.name}">${fmt(COM.wait.other, { name: w.name, n: w.seconds })}</span><button type="button" class="btn" data-act="undo-send" data-id="${w.id}" data-focus="undo-${w.id}">${COM.wait.undo}</button></p>`)}
    ${strip ? html`<p class="cm-note-row"><span>${strip.text}</span><span class="cm-note-acts">
      ${strip.show ? html`<button type="button" class="btn" data-act="show" data-id="${strip.show}" data-focus="show">${COM.tray.showAll}</button>` : ''}
      ${strip.link ? html`<a class="btn" href="${strip.link}">${COM.strip.calendar}</a>` : ''}
      <button type="button" class="cm-x" data-act="close-note" aria-label="${COM.strip.close}">×</button></span></p>` : ''}
    ${aside ? html`<p class="cm-note-row"><span>${aside.text}</span><span class="cm-note-acts">
      <button type="button" class="btn" data-act="undo" data-focus="undo">${COM.strip.undo}</button>
      <button type="button" class="cm-x" data-act="close-note" data-which="aside" aria-label="${COM.strip.close}">×</button></span></p>` : ''}
  </div>`;
}

export const leaveView = () => html`<div class="cm-ask confirm" role="alertdialog" aria-labelledby="cm-leave-h" aria-describedby="cm-leave-why">
  <p class="cm-ask-h" id="cm-leave-h">${COM.leave.heading}</p><p id="cm-leave-why">${COM.leave.why}</p>
  <p class="cm-ask-acts"><button type="button" class="btn y" data-act="leave-no" data-cancel data-focus="leave-no">${COM.leave.stay}</button>
  <button type="button" class="btn" data-act="leave-go" data-focus="leave-go">${COM.leave.go}</button></p></div>`;

export const moreView = () => html`<nav class="cm-more" aria-label="${COM.more.label}"><h2>${COM.more.label}</h2>
  <a href="${hashOf({ view: 'paste' })}">${COM.more.paste}</a><a href="${hashOf({ view: 'corrections' })}">${COM.more.corrections}</a><a href="${hashOf({ view: 'dm' })}">${COM.more.dm}</a></nav>`;
