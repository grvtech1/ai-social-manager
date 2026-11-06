// R4-V2 P3-B1: page header: the small strip line, the h1 and an optional one-line summary.
// The h1 has tabindex="-1" so the router can move focus to it after a route change (X8); it shows no ring then (CSS).
// accentWord (the italic serif word) belongs to the Today and Videos pages only (test/v2-accent-rule.test.js).
import { html } from '../core/dom.js';

/** The title with the first occurrence of `accent` wrapped in <em>; the whole title when it does not contain it. */
export function titleWithAccent(title, accent) {
  const text = String(title ?? '');
  const word = String(accent ?? '');
  const at = word ? text.indexOf(word) : -1;
  if (at < 0) return html`${text}`;
  return html`${text.slice(0, at)}<em>${word}</em>${text.slice(at + word.length)}`;
}

/** pageHeader({ strip?, title, accentWord?, summaryHtml? }); summaryHtml is markup only when it is a raw() value, else it is text. */
export function pageHeader({ strip, title, accentWord, summaryHtml } = {}) {
  return html`<header class="page-head">${strip ? html`<p class="strip mono">${strip}</p>` : ''}<h1 class="title" tabindex="-1">${titleWithAccent(title, accentWord)}</h1>${summaryHtml ? html`<p class="page-sub">${summaryHtml}</p>` : ''}</header>`;
}
