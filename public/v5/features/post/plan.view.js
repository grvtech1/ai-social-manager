// UI3 step 5b (F14): how the folded decisions and the bar with the main button look. Pure: model in, markup out.
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { PLAN as W } from '../../strings/en.post-plan.js';
import { pointed } from './post.links.js';
import { LOGO } from './post.view.js';

const TITLES = Object.freeze({ where: STRINGS.post.where, when: STRINGS.post.when, cover: STRINGS.cover.title, caption: STRINGS.caption.title });

/** One decision in one line: its name, what is chosen, and Change (Done while it is open; no button while the row needs him). */
export function planRowView({ key, text, note, needs, open, logos, thumb, lang, fixed = false }) {
  const marks = logos.map((k) => html`<span class="lg lg-${k}">${icon(LOGO[k])}</span>`);
  const picture = ownFile(thumb) ? html`<img class="pr-cv" src="${thumb}" alt="" decoding="async">` : '';
  const button = needs || fixed ? '' : html`<button type="button" class="btn sm" data-plan="${key}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="pb-${key}">${open ? W.done : W.change}<span class="sr"> ${W.about[key]}</span></button>`;
  return html`<h3 class="pr-n" id="pr-${key}">${TITLES[key]}</h3><div class="pr-s">${marks.length ? html`<span class="pr-logos">${marks}</span>` : ''}${picture}<div class="pr-w"><p class="pr-t${fixed ? ' wrap' : ''}"${lang ? html` lang="${lang}"` : ''}>${text}</p>${note ? html`<p class="pr-note">${note}</p>` : ''}</div></div>${button}`;
}

/** The bar that stays in view: the sentence, what the Settings change about it, why the button is off, the one main button, what happened. */
export function goView({ line, notes = [], action, busy = false, held = false, quiet = false, id = null }) {
  const why = action.disabled && action.reason ? html`<p class="why" id="post-why">${pointed(action.reason, id)}</p>` : '';
  const off = action.disabled || busy || held ? html` disabled` : '';
  return html`<section class="pgo" aria-label="${W.bar}"><div class="pgo-t">${held ? '' : html`<p class="pgo-line" id="post-line">${line}</p>`}${notes.map((n) => html`<p class="pgo-note">${pointed(n, id)}</p>`)}${why}</div>
<button type="button" class="btn${quiet ? '' : ' k'}" id="post-go"${off} aria-describedby="post-line${why ? ' post-why' : ''}">${icon(action.mode === 'now' ? 'send' : 'cal', { small: true })}${busy ? STRINGS.post.sending : action.label}</button><span id="post-done" role="status" tabindex="-1" aria-live="polite"></span></section>`;
}
