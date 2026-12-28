// The lists of checks, on Check and on the Post screen. Pure: the review model in, markup out (core/html.js escapes every value).
// What is wrong stands first on a paper of its own; what holds is folded into one line that gives the number. css/check-post.css.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
import { playsView } from './jump.view.js';

const R = STRINGS.review;
const PROBLEM_KEYS = Object.freeze(['fix', 'okNeeded', 'warn']);

const wayOf = (c) => (c.to ? html`<a class="btn sm" href="${c.to.href}">${c.to.label}</a>` : c.plays?.length ? playsView(c) : '');
const checkItem = (c) => html`<li data-check="${c.id}" tabindex="-1">${c.to || c.plays?.length ? html`<span>${c.name}</span>${wayOf(c)}` : c.name}</li>`;
const list = (checks) => html`<ul class="rv-list">${checks.map(checkItem)}</ul>`;
const groupOf = (m, key) => m.groups.find((g) => g.key === key);

/** The faults and the warnings, each with its places. Nothing wrong: no paper at all. */
export function problemsView(m) {
  if (m.problem === 'noChecks') return html`<section class="box rv-checks"><p class="empty">${R.noChecks}</p></section>`;
  const groups = m.groups.filter((g) => PROBLEM_KEYS.includes(g.key));
  if (!groups.length) return '';
  return html`<section class="box rv-checks rv-problems" aria-label="${R.checksTitle}">${groups.map((g) => html`<h3 class="sh rv-${g.key}">${R.groups[g.key]} <span>${g.checks.length}</span></h3>${list(g.checks)}`)}</section>`;
}

/** One folded line: its name and the number, the list under it. */
const fold = (cls, title, g, open = false) => (g
  ? html`<details class="box rv-fold ${cls}"${open ? html` open` : ''}><summary><b>${title}</b> <span>${g.checks.length}</span></summary>${list(g.checks)}</details>`
  : '');

export const passedView = (m) => fold('rv-passed', R.passed, groupOf(m, 'passed'));

/** His own checks as a list, only where no Approve box lists them: still to do (open), or done once it is approved. */
export const yoursView = (m, { inBox = false, done = false } = {}) => (inBox ? '' : fold('rv-yours', done ? R.groups.yoursDone : R.groups.yours, groupOf(m, 'yours'), !done));
