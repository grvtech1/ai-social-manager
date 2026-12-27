// App v5 Settings: the search box, its results and the few settings on top. Pure: markup only.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { find as T } from '../../strings/en.find.js';
import { settings as W } from '../../strings/en.settings.js';
import { QUICK } from './find.index.js';
import { waitsFor } from './find.model.js';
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

/** Short cuts with the value now (an unsaved change too). They are not second controls: a press goes to the one real field. */
export const quickView = (store) => html`<h2 id="set-quick-h">${T.quick}</h2><ul>${QUICK.map((path) => html`<li><button type="button" class="set-hit" data-find="${path}"><span>${fieldWords(path).label}</span><b>${readOnlyText(defOf(path), valueNow(store, path))}</b></button></li>`)}</ul>`;

export const findView = (store) => html`<div role="search"><label class="set-find-l" for="set-find-in">${T.label}</label>
  <input class="set-in" id="set-find-in" type="search" autocomplete="off" spellcheck="false" aria-describedby="set-find-h"><p class="set-hint" id="set-find-h">${T.help}</p>
  <p class="set-live" id="set-find-n" role="status"></p><div id="set-find-out"></div></div>
  <section class="set-quick" id="set-quick" aria-labelledby="set-quick-h">${quickView(store)}</section>`;
