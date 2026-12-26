// The "Play it" buttons beside a check, on Check and in the Approve box. Pure. The route plays them (jump.js) and leaves the focus on the
// button: two seconds are short, and the same press plays them again.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const T = CHECK_POST.play;

/** c = { name, plays: [{ t, label }] }: one place is a button that says where, more are small times behind the words. '' without a place. */
export function playsView({ name, plays = [] }) {
  if (!plays.length) return '';
  const one = plays.length === 1;
  const button = (p) => html`<button type="button" class="btn sm" data-play="${p.t}" aria-label="${fmt(T.name, { time: p.label, name })}">${icon('play', { small: true })}${one ? fmt(T.one, { time: p.label }) : p.label}</button>`;
  return html`<span class="rv-plays">${one ? '' : html`<span aria-hidden="true">${T.many}</span>`}${plays.map(button)}</span>`;
}
