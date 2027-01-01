// App v5 Settings: the search box, its results and the few settings on top. Pure: markup only.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { find as T, QUICK_WORDS } from '../../strings/en.find.js';
import { settings as W } from '../../strings/en.settings.js';
import { QUICK } from './find.index.js';
import { waitsFor } from './find.model.js';
import { captionsNow, newVideoLook } from './sample.page.js';
import { defOf, valueNow } from './settings.model.js';
import { fieldWords, optionLabel, readOnlyText } from './settings.view.js';

const SHOWN = 8;

export function waitLine({ path, in: values }) {
  const def = defOf(path);
  const names = values.map((v) => (v === true ? W.on : optionLabel(path, v))).join(T.or);
  return fmt(T.waits, { label: def ? fieldWords(path).label : T.mainAi, value: names });
}

function resultRow(entry, store) {
  const waits = waitsFor(entry, store);
  return html`<li><button type="button" class="set-hit" data-find="${entry.id}"><b>${entry.label}</b><span>${entry.place}</span>${waits ? html`<span>${waitLine(waits)}</span>` : ''}</button></li>`;
}

export function resultsView(found, { query, store }) {
  if (!query.trim()) return '';
  if (!found.length) return html`<p class="set-find-none"><b>${fmt(T.none, { query: query.trim() })}</b> ${T.noneHelp}</p>`;
  return html`<ul class="set-hits">${found.slice(0, SHOWN).map((e) => resultRow(e, store))}</ul>${found.length > SHOWN ? html`<p class="set-hint">${fmt(T.more, { n: found.length - SHOWN })}</p>` : ''}`;
}

/** Said to a screen reader after typing. */
export const countLine = (found, query) => {
  if (!query.trim()) return '';
  if (!found.length) return fmt(T.none, { query: query.trim() });
  return found.length === 1 ? T.one : fmt(T.many, { n: found.length });
};

/** A value as he would say it: its own sentence where there is one, else the name of the choice without brackets ("Kokoro, free, on this laptop"). */
export function quickValue(path, value) {
  const own = QUICK_WORDS[path]?.values;
  if (own && Object.hasOwn(own, value)) return own[value];
  return readOnlyText(defOf(path), value).replace(/ \(([^)]*)\)/g, ', $1').replace(/\bthis PC\b/g, 'this laptop');
}

/** The value of one note. The caption look is the one a new video gets ("Paper strip"): the field itself only says whole lines or word by word. */
function noteValue(store, path) {
  const value = valueNow(store, path);
  const look = path === 'production.captions.style' && value !== 'kinetic' ? CS.looks[newVideoLook(captionsNow(store)).look] : null;
  return look ?? quickValue(path, value);
}

/** The six notes, each with its value now (an unsaved change too). They are not second controls: a press goes to the one real field. */
export const quickView = (store) => html`<h2>${T.quick}</h2><ul>${QUICK.map((path) => html`<li><button type="button" class="set-memo" data-find="${path}"><span>${QUICK_WORDS[path]?.label ?? fieldWords(path).label}</span><b>${noteValue(store, path)}</b><i>${T.change}</i></button></li>`)}</ul>`;

export const findView = () => html`<div role="search"><label class="set-find-l" for="set-find-in">${T.label}</label>
  <input class="set-in" id="set-find-in" type="search" autocomplete="off" spellcheck="false" aria-describedby="set-find-h"><p class="set-hint" id="set-find-h">${T.help}</p>
  <p class="set-live" id="set-find-n" role="status"></p><div id="set-find-out"></div></div>`;
