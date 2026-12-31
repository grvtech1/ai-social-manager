// The lists of checks, on Check and on the Post screen. Pure: the review model in, markup out (core/html.js escapes every value).
// What is wrong stands first on a paper of its own; what holds is folded into one line that gives the number. css/check-post.css.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { VERDICT } from '../../strings/en.verdict.js';
import { playsView } from './jump.view.js';

const R = STRINGS.review;
const PROBLEM_KEYS = Object.freeze(['fix', 'okNeeded', 'care', 'warn']);

/** What he can press at a line: the place in the video, and the screen where it is put right. */
const waysOf = (c) => (c.to || c.plays?.length ? html`<span class="rv-ways">${playsView(c)}${c.to ? html`<a class="btn sm" href="${c.to.href}">${c.to.label}</a>` : ''}</span>` : '');
const checkItem = (c) => html`<li data-check="${c.id}" tabindex="-1">${c.why || c.to || c.plays?.length ? html`<span class="rv-what"><span${c.why ? html` class="rv-title"` : ''}>${c.name}</span>${c.why ? html`<span class="rv-reason">${c.why}</span>` : ''}</span>${waysOf(c)}` : c.name}</li>`;
const list = (checks) => html`<ul class="rv-list">${checks.map(checkItem)}</ul>`;
const groupOf = (m, key) => m.groups.find((g) => g.key === key);

/** The warnings his last approved videos had too: one closed line, the list under it. */
function smallView(m) {
  const g = groupOf(m, 'small');
  if (!g) return '';
  const forms = VERDICT.small;
  return html`<details class="box rv-fold rv-small"><summary><b>${fmt(g.checks.length === 1 ? forms.one : forms.many, { n: g.checks.length })}</b></summary>${list(g.checks)}</details>`;
}

/**
 * The faults and the warnings, each with its reason, its places and its way out; under them the small notes, folded.
 * Nothing wrong: no paper at all, or only the answer. verdict: on Check, the answer in one line above them (on Post the
 * question there is another one).
 */
export function problemsView(m, { verdict = false } = {}) {
  if (m.problem === 'noChecks') return html`<section class="box rv-checks"><p class="empty">${R.noChecks}</p></section>`;
  const groups = m.groups.filter((g) => PROBLEM_KEYS.includes(g.key));
  const answer = verdict && m.verdict ? html`<h2 class="rv-verdict">${m.verdict.say}</h2>${m.verdict.ready ? html`<p class="rv-ready">${m.verdict.same ? VERDICT.readySame : VERDICT.readySay}</p>` : ''}` : '';
  if (!groups.length) return html`${answer ? html`<section class="box rv-checks" aria-label="${R.checksTitle}">${answer}</section>` : ''}${smallView(m)}`;
  // Only things worth a look: the answer above has said so and how many.
  const said = answer && groups.length === 1 && groups[0].key === 'warn';
  return html`<section class="box rv-checks rv-problems" aria-label="${R.checksTitle}">${answer}${groups.map((g) => html`${said ? '' : html`<h3 class="sh rv-${g.key}">${R.groups[g.key]} <span>${g.checks.length}</span></h3>`}${list(g.checks)}`)}</section>${smallView(m)}`;
}

/** One folded line: its name and the number, the list under it. */
const fold = (cls, title, g, open = false) => (g
  ? html`<details class="box rv-fold ${cls}"${open ? html` open` : ''}><summary><b>${title}</b> <span>${g.checks.length}</span></summary>${list(g.checks)}</details>`
  : '');

/** What the app could not measure: nothing is wrong, so it is no warning and no box. */
export const quietView = (m) => (m.quiet ? html`<p class="rv-quiet"><b>${VERDICT.quiet}</b> ${m.quiet}</p>` : '');

export const passedView = (m) => fold('rv-passed', R.passed, groupOf(m, 'passed'));

/** His own checks as a list, only where no Approve box lists them: still to do (open), or done once it is approved. */
export const yoursView = (m, { inBox = false, done = false } = {}) => (inBox ? '' : fold('rv-yours', done ? R.groups.yoursDone : R.groups.yours, groupOf(m, 'yours'), !done));
