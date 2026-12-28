// UI3 "Your files": the drawer, pure HTML. Each kind is its own thing on the desk (a video tape, a screen print, a photo
// print, a sheet of paper, a strip of film, a cassette), so they are told apart by shape.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { linked } from '../../ui/text-links.js';
import { fmt } from '../../strings/en.js';
import { FILES as F } from '../../strings/en.files.js';
import { RECORDING, STOCK } from '../../strings/en.files-more.js';
import { GROUP_ORDER, SHAPE, addressOf, dayText, kindName, lengthText, nameOf, previewOf, usedText } from './files.model.js';

/** On the phone only adding: the screen is recorded, and a free clip fetched, at the laptop. */
export const headView = ({ laptop = true } = {}) => html`<div class="fl-head"><a class="back" href="#/home">${icon('back', { small: true })}${F.home}</a>
<h1>${F.title}</h1><div class="fl-add"><div class="fl-ways"><button type="button" class="btn y" data-act="add" data-focus="add">${icon('upload')}${F.add}</button>${laptop
  ? html`<button type="button" class="btn" data-act="record" data-focus="record">${RECORDING.press}</button><button type="button" class="btn" data-act="stock" data-focus="stock">${STOCK.press}</button>`
  : ''}</div><p class="fl-hint">${F.drop}</p>${laptop ? '' : html`<p class="fl-phone">${RECORDING.atLaptop}</p>`}</div></div>`;

export const searchView = () => html`<form class="fl-search" role="search" data-act="search">${icon('search')}<input id="fl-q" type="search" maxlength="80" autocomplete="off" placeholder="${F.search}" aria-label="${F.search}"></form>`;

/** The dividers of the drawer: "All" and one for each kind, with how many it holds. */
export function dividersView(counts, { kind, q }) {
  const all = GROUP_ORDER.reduce((sum, group) => sum + (counts?.[group] ?? 0), 0);
  const tab = (group, label, n) => html`<a href="${addressOf({ kind: group, q })}" data-focus="tab:${group || 'all'}"${group === kind ? html` aria-current="page"` : ''}>${label}${counts ? html` <b>${n}</b>` : ''}</a>`;
  return html`<nav class="fl-tabs" aria-label="${F.dividers}">${tab('', F.all, all)}${GROUP_ORDER.map((group) => tab(group, F.groups[group], counts?.[group] ?? 0))}</nav>`;
}

/** The picture of a file, where it has one. Takes and music are their own case: the label says which one it is. */
function face(item) {
  if (item.missing) return html`<span class="fl-gone">${F.missing}</span>`;
  const shows = previewOf(item);
  if (shows === 'image') return html`<img src="${item.url}" alt="" loading="lazy" decoding="async">`;
  if (shows === 'video') return html`<video src="${item.url}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video>`;
  return html`<span class="fl-blank"></span>`;
}

const SHAPES = Object.freeze({
  tape: (item) => html`<span class="fl-label">${nameOf(item)}</span><span class="fl-window"><i></i><span></span><i></i></span>`,
  cassette: (item) => html`<span class="fl-label">${nameOf(item)}</span><span class="fl-window"><i></i><span></span><i></i></span><span class="fl-lip"></span>`,
  screen: (item) => html`<span class="fl-bar"><i></i><i></i><i></i></span><span class="fl-face">${face(item)}</span>`,
  photo: (item) => html`<span class="fl-face">${face(item)}</span>`,
  page: (item) => html`<span class="fl-face">${face(item)}</span>`,
  film: (item) => html`<span class="fl-face">${face(item)}</span>`,
});

/** Ink stamps: only what he has to act on. */
function stamps(item, shape) {
  const marks = [
    item.missing && (shape === 'tape' || shape === 'cassette') ? html`<span class="fl-stamp bad">${F.missing}</span>` : '',
    !item.rights ? html`<span class="fl-stamp bad">${F.noRight}</span>` : '',
    item.needsLook && !item.checked && !item.missing ? html`<span class="fl-stamp">${F.lookFirst}</span>` : '',
  ].filter(Boolean);
  return marks.length ? html`<span class="fl-stamps">${marks}</span>` : '';
}

export function thingView(item, group, now) {
  const shape = SHAPE[group];
  const titled = shape !== 'tape' && shape !== 'cassette';
  const meta = [dayText(item.addedAt, now), lengthText(item.seconds), usedText(item.usedIn)].filter(Boolean).join(' · ');
  return html`<li class="fl-item ${shape} is-${item.kind}${item.missing ? ' gone' : ''}"><button type="button" class="fl-thing" data-open="${item.id}" data-focus="file:${item.id}" aria-haspopup="dialog">
<span class="sr">${kindName(item)}: </span><span class="fl-shape">${SHAPES[shape](item)}</span>${titled ? html`<span class="fl-name">${nameOf(item)}</span>` : ''}<span class="fl-meta">${meta}</span>${stamps(item, shape)}</button></li>`;
}

function sheetView(group, { kind, q, now, loadingMore }) {
  const left = group.count - group.items.length;
  const seeAll = !kind && left > 0 ? html`<a class="link fl-all" href="${addressOf({ kind: group.kind, q })}" data-focus="all:${group.kind}" aria-label="${fmt(F.seeAllHeard, { n: group.count, kind: F.groups[group.kind] })}">${fmt(F.seeAll, { n: group.count })}</a>` : '';
  const more = kind && group.next ? html`<p class="fl-more"><button type="button" class="btn" data-act="more" data-focus="more"${loadingMore ? html` aria-busy="true" aria-disabled="true"` : ''}>${loadingMore ? F.loadingMore : fmt(F.more, { n: left })}</button></p>` : '';
  return html`<section class="fl-sheet" aria-labelledby="fl-h-${group.kind}"><div class="fl-sheet-head"><h2 id="fl-h-${group.kind}">${F.groups[group.kind]}</h2>${seeAll}</div>
<ul class="fl-row">${group.items.map((item) => thingView(item, group.kind, now))}</ul>${more}</section>`;
}

const note = (text, extra = '') => html`<div class="fl-note"><p>${text}</p>${extra}</div>`;

export function drawerView(data, { kind, q, now = Date.now(), loadingMore = false }) {
  const shown = data.groups.filter((group) => group.items.length);
  if (shown.length) return html`${shown.map((group) => sheetView(group, { kind, q, now, loadingMore }))}`;
  if (q) return note(fmt(kind ? F.noneInKind : F.none, { q }), html`<button type="button" class="btn sm" data-act="clear" data-focus="clear">${F.clearSearch}</button>`);
  return note(linked(kind ? F.emptyKind[kind] : F.empty));
}

export const loadingView = () => note(F.loading);
export const failedView = (why) => html`<div class="fl-note" role="alert"><p>${fmt(F.failed, { why })}</p><button type="button" class="btn sm" data-act="retry" data-focus="retry">${F.retry}</button></div>`;

export const foundText = (total) => (total === 1 ? F.foundOne : fmt(F.found, { n: total }));
