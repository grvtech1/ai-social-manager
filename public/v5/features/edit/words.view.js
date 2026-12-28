// The heard words that are spelled right (pure markup): the line over his words, the list of what the app corrected, the walk through
// what he should listen to, and what stands under a sentence he has just corrected.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { WORDS as W } from '../../strings/en.words.js';
import { counted } from './words.model.js';

const press = (what, label, { main = false, small = true, mark = '', name = '', off = false } = {}) => html`<button type="button" class="btn${small ? ' sm' : ''}${main ? ' k' : ''}" data-words="${what}"${name ? html` aria-label="${name}"` : ''}${off ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}</button>`;

/** places: words.model.js morePlaces. */
export const moreView = (places) => html`<div class="estrip"><div class="esel" role="group" aria-label="${places.name}">${press('more', places.name)}${press('leave', W.leave)}</div></div>`;

/** "8 words corrected"; on a phone "8 corrected", so that both stand in one row with the way to his takes (words.css). */
const brief = (label) => { const [, n, word, rest] = label.match(/^(\S+ )(words? )(.*)$/); return html`<span>${n}<span class="wd-w">${word}</span>${rest}</span>`; };

/** "8 words corrected" and "5 words to check"; nothing when there is nothing. `open`: 'fixed' while its list is open. */
export function lineView({ fixed, checks, open = null, done = false }) {
  if (!fixed && !checks && !done) return '';
  return html`<div class="wd-line"><b>${W.row}</b>${fixed ? html`<button type="button" class="btn sm" data-words="fixed" aria-expanded="${open === 'fixed' ? 'true' : 'false'}">${brief(counted(W.fixed, fixed))}</button>` : ''}${checks ? press('walk', brief(counted(W.toCheck, checks))) : ''}${done ? html`<span class="wd-done" id="e-wd-done" tabindex="-1">${icon('check', { small: true })}${W.done}</span>` : ''}</div>`;
}

/** The list of what the app corrected. rows: [{ n, time, heard, now }]; can: something can be played now. */
export const fixedView = ({ rows, can }) => html`<section class="fe-slip wd-slip" aria-labelledby="e-wd-title"><div class="fe-h"><h2 id="e-wd-title" tabindex="-1">${W.fixedTitle}</h2>${press('close', W.close)}</div><p class="fe-note">${W.fixedWhy}</p><ul class="wd-list">${rows.map((r) => html`<li><span class="wd-time">${r.time}</span><span class="wd-pair"><span>${r.heard}</span> <span class="sr">${W.isNow}</span><span aria-hidden="true">→</span> <b>${r.now}</b></span>${press(`play:${r.n}`, W.hear, { mark: 'play', name: fmt(W.hearOf, r), off: !can })}${press(`back:${r.n}`, W.putBack, { name: fmt(W.putBackOf, r) })}</li>`)}</ul></section>`;

const reading = ([start, word, end]) => html`${start} <b>${word}</b> ${end}`;

/** One word of the walk. check: heardWords.checks; n, of: how far; more: the other places of the word he corrected before this one; error: why the last answer was not kept. */
export function walkView({ check, n, of, can, main = true, more = null, error = '' }) {
  const offers = check.offers.map((o, i) => press(`offer:${i}`, html`<span>${reading(o.words)}</span>`, { small: false }));
  return html`<section class="fe-slip wd-slip wd-walk" aria-labelledby="e-wd-title"><div class="fe-h"><h2 id="e-wd-title">${fmt(W.walkTitle, { n, of })}</h2>${press('stop', W.stop)}</div>
${more ? html`<div class="wd-more"><span>${more.now}</span>${press('more', more.name)}${press('leave', W.leave)}</div>` : ''}<p class="wd-said"><span>${W.asks[check.why] ?? W.ask}</span> <q>${reading(check.now)}</q></p>
<textarea id="e-wd-text" rows="2" maxlength="400" spellcheck="false" aria-label="${W.field}" aria-describedby="e-wd-keys">${check.text}</textarea>
<div class="wd-acts">${press('next', W.right, { main, small: false })}${press('again', W.again, { mark: 'play', small: false, off: !can })}${offers.length ? html`<span class="wd-or">${W.or}</span>${offers}` : ''}</div>
<p class="fe-note fe-key" id="e-wd-keys">${offers.length ? W.keys : W.keysPlain}</p>${can ? '' : html`<p class="fe-note">${W.noSound}</p>`}<p class="say bad" role="alert" id="e-wd-error">${error}</p></section>`;
}
