// App v5 P1A: the Home renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes
// (css/home.css).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { storiesLink } from '../ideas/ways-in.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';

const H = STRINGS.home;

/**
 * The setup list (block rows, then lighter warn rows). Closed, none of it is on the page (home.css): the chip in the top bar says how many
 * and opens it, and its own head closes it. Nothing when there are no rows.
 */
export function bandView(rows) {
  if (!rows.length) return html``;
  const level = rows.some((r) => r.level === 'block') ? 'block' : 'warn';
  const label = fmt(rows.length === 1 ? H.setupOne : H.setupMany, { n: rows.length });
  const blocking = rows.filter((r) => r.level === 'block').length;
  const heard = blocking ? html`<span class="sr">${fmt(blocking === 1 ? H.setupBlockOne : H.setupBlockMany, { n: blocking })}</span>` : '';
  const list = rows.map((r) => html`<div class="band-row ${r.level}">${icon('warn', { small: true })}<span><b>${r.message}</b></span>${r.fix ? html`<span class="fix">${r.fix}</span>` : ''}</div>`);
  return html`<details class="band" id="preflight"><summary class="band-chip ${level}">${icon('warn', { small: true })}<span>${label}</span>${heard}<span class="shut">${W.closeSetup}</span></summary><div class="band-list" role="group" aria-label="${H.preflightTitle}">${list}</div></details>`;
}

/** The new video box: its heading labels the textarea; the main button starts the script. */
export function promptView({ busy = false, say = '', bad = false, text = '' } = {}) {
  return html`<section class="hero"><h2 id="prompt-title">${H.title}</h2>
<form class="prompt" id="prompt" novalidate><textarea class="in" id="topic" rows="2" maxlength="120" aria-labelledby="prompt-title" placeholder="${H.placeholder}">${text}</textarea>
<div class="prow"><span class="say${bad ? ' bad' : ''}" role="status" aria-live="polite">${say}</span>
<button class="btn k" type="submit"${busy ? html` disabled aria-busy="true"` : ''}>${busy ? H.writing : H.write}${icon('arrow', { small: true })}</button></div></form><p class="id-ways">${storiesLink(null)}</p></section>`;
}
