// App v5: the markup of the search list under the top bar's box. Pure: state in, markup out (every value is escaped).
import { html } from '../core/html.js';
import { fmt } from '../strings/en.js';
import { FIND as T, KEY_LIST } from '../strings/en.find-all.js';
import { pictureOf, videoPicture } from './video-picture.js';

export const optionId = (i) => `find-o-${i}`;

const pictureView = (v) => html`<span class="find-pic${pictureOf(v) ? '' : ' nopic'}" aria-hidden="true">${videoPicture(v, { lazy: true, tiny: true })}</span>`;

const lineView = (l, i, active) => html`<li role="option" class="find-line" id="${optionId(i)}" data-i="${i}" aria-selected="${i === active ? 'true' : 'false'}">${l.video ? pictureView(l.video) : ''}<span class="find-name">${l.label}</span><span class="find-kind">${T.kind[l.kind]}</span>${l.sub ? html`<span class="find-sub">${l.sub}</span>` : ''}</li>`;

export const linesView = (lines, active) => lines.map((l, i) => lineView(l, i, active));

/** The keys, screen by screen. nameOf = a route name -> what the screen is called. */
export function keysView(nameOf) {
  return html`<h2 class="find-h">${T.keysTitle}</h2>${KEY_LIST.map(([screen, rows]) => html`<section><h3>${screen ? nameOf(screen) : T.everyScreen}</h3><dl>${rows.map(([key, does]) => html`<div><dt><kbd>${key}</kbd></dt><dd>${does}</dd></div>`)}</dl></section>`)}`;
}

/** The quiet line under the list: still reading, nothing found, what could not be read, else how to use it. */
export function noteText({ lines, query, busy, failed = [], keys = false }) {
  const broken = failed.length ? fmt(T.failed, { what: failed.map((f) => T.what[f]).join(T.and) }) : '';
  if (keys || (broken && !lines.length && !busy)) return broken; // not all was read: "nothing called that" would be a guess
  const main = lines.length ? T.hint : busy ? T.looking : fmt(T.none, { query: query.trim() });
  return broken ? `${main} ${broken}` : main;
}

/** What a screen reader hears once the typing stops. */
export function saidText({ lines, busy, failed = [], keys = false }) {
  if (keys) return T.keysSaid;
  if (!lines.length) return busy ? '' : failed.length ? noteText({ lines, query: '', busy, failed }) : T.noResults;
  return lines.length === 1 ? T.oneResult : fmt(T.results, { n: lines.length });
}
