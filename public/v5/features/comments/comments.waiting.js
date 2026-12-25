// The one line on Home when somebody waits for an answer. It asks only the cheap count (GET /api/comments/waiting); nothing is drawn when
// nobody waits or the count cannot be read, so Home never breaks for it.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';

const W = COM.waiting;

export function homeLine(count) {
  const n = Number(count?.waiting) || 0;
  if (n < 1) return '';
  const wrong = Number(count.wrong) || 0;
  return html`<p class="cm-homeline${wrong ? ' cm-hot' : ''}"><span>${n === 1 ? W.one : fmt(W.many, { n })}${wrong ? ` ${wrong === 1 ? W.wrongOne : fmt(W.wrongMany, { n: wrong })}` : ''}</span>
    <a href="#/comments">${n === 1 ? W.openOne : W.open}</a></p>`;
}

/** Draws the line into `slot` once the count is known, unless the page was left meanwhile. Returns the cleanup. */
export function mountCommentsLine({ slot, api }) {
  let alive = true;
  Promise.resolve(api('GET', '/api/comments/waiting')).then((count) => { if (alive && slot) slot.innerHTML = String(homeLine(count)); }, () => {});
  return () => { alive = false; };
}
