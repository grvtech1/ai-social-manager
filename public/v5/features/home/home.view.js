// App v5 P1A: the Home renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes
// (css/home.css).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fixWords, gainWords, hisRows, placeOf, stepHref } from './fix-places.js';
import { briefModel } from '../../ui/brief.model.js';
import { brief as B } from '../../strings/en.brief.js';
import { storiesLink } from '../ideas/ways-in.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';

const H = STRINGS.home;

/** The button of a setup line: to the place where it is put right, or "Check again" when the app has no screen for it. */
function goView(id, i) {
  const place = placeOf(id);
  if (place) return html`<a class="btn sm band-go" href="${place.href}" aria-describedby="band-why-${i}">${place.label}</a>`;
  return html`<button type="button" class="btn sm band-go" data-again="${id}" aria-describedby="band-why-${i}">${W.setup.again}</button>`;
}

/**
 * The setup list: his own lines first, a technician's after them. Closed, none of it is on the page (home.css): the chip in
 * the top bar says how many and opens it, and its own head closes it. With only a technician's lines there is no chip, so
 * the closed head stays as a quiet line. Nothing when there are no rows.
 * One number in the list: how many he has to do, and only without any of those the six setup steps ({ done, total, open } or null).
 * The steps that are missing are named, each a way to its place.
 */
export function bandView(rows, done = null) {
  if (!rows.length) return html``;
  const mine = hisRows(rows);
  const tech = !mine.length;
  const open = Boolean(done && done.done < done.total);
  const level = mine.some((r) => r.level === 'block') ? 'block' : 'warn';
  const label = tech
    ? fmt(rows.length === 1 ? W.setup.waitOne : W.setup.waitMany, { n: rows.length })
    : fmt(mine.length === 1 ? H.setupOne : H.setupMany, { n: mine.length });
  const blocking = mine.filter((r) => r.level === 'block').length;
  const heard = blocking ? html`<span class="sr">${fmt(blocking === 1 ? H.setupBlockOne : H.setupBlockMany, { n: blocking })}</span>` : '';
  const list = [...mine, ...rows.filter((r) => !mine.includes(r))].map((r, i) => {
    const gain = gainWords(r);
    const fix = fixWords(r);
    return html`<div class="band-row ${r.level}" data-row="${r.id}">${icon('warn', { small: true })}<span><b id="band-why-${i}">${r.message}</b>${gain ? html`<span class="gain">${gain}</span>` : ''}</span>${fix ? html`<span class="fix">${fix}</span>` : ''}${goView(r.id, i)}</div>`;
  });
  const steps = !open ? '' : html`<p class="band-done"><span>${tech ? fmt(W.setup.done, done) : W.setup.notDone}</span>${done.open.map((id) => html` <a class="tlink" href="${stepHref(id)}">${W.setup.steps[id]}</a>`)}</p>`;
  const most = done && done.done * 3 >= done.total * 2 ? ' small' : '';
  return html`<details class="band${tech ? ' tech-only' : ''}${most}" id="preflight"><summary class="band-chip ${level}">${icon('warn', { small: true })}<span>${label}</span>${heard}<span class="shut">${W.closeSetup}</span></summary><div class="band-list" role="group" aria-label="${H.preflightTitle}">${list}${steps}<p class="band-said" role="status" aria-live="polite"></p></div></details>`;
}

/** The quiet way into today's brief, only when GET /api/brief has something to tell. */
export const briefLinkView = (answer) => (briefModel(answer).points.length
  ? html`<button type="button" class="tlink brief-link" data-brief>${B.read}</button>` : '');

/** The new video box: its heading labels the textarea; the main button starts the script. */
export function promptView({ busy = false, say = '', bad = false, text = '' } = {}) {
  return html`<section class="hero"><h2 id="prompt-title">${H.title}</h2>
<form class="prompt" id="prompt" novalidate><textarea class="in" id="topic" rows="2" maxlength="120" aria-labelledby="prompt-title" placeholder="${H.placeholder}">${text}</textarea>
<div class="prow"><span class="say${bad ? ' bad' : ''}" role="status" aria-live="polite">${say}</span>
<button class="btn k" type="submit"${busy ? html` disabled aria-busy="true"` : ''}>${busy ? H.writing : H.write}${icon('arrow', { small: true })}</button></div></form><p class="muted choose-make">${W.chooseOnMake}</p><p class="id-ways">${storiesLink(null)}</p></section>`;
}
