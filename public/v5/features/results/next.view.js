// Results, "What to do next": the conclusion first, then how sure it is, then the numbers behind it.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish } from '../../../v2/features/stats/best-of.js';

const T = STRINGS.results.next;
const R = STRINGS.results;
const names = STRINGS.post.platform;
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const videos = n => n === 1 ? R.video : fmt(R.videos, { n });
const whole = (n, by) => number(by === 'opening' ? n : Math.round(n)); // views are whole, a share keeps one place
const valueText = (n, by) => by === 'opening' ? fmt(R.percent, { n: number(n) }) : whole(n, by);

function headline({ kind, by, groups }) {
  return typeof T[kind] === 'string' ? T[kind] : fmt(T[kind][by], { a: groups[0].label });
}

function reason({ kind, by, platform, n, groups: [a, b] }) {
  const where = { platform: names[platform] };
  if (kind === 'waiting') return n === 0 ? T.waitingNone : n === 1 ? T.waitingOne : fmt(T.waitingMany, { n });
  if (kind === 'low') return fmt(T.lowWhy, where);
  if (kind === 'few') return T.fewWhy;
  const pair = { ...where, a: a.label, b: b.label, am: whole(a.median, by), bm: whole(b.median, by) };
  return fmt(kind === 'close' ? T.closeWhy : by === 'topic' ? T.topicWhy : T.openingWhy, pair);
}

/** How sure the answer is; what is missing when there is none. */
function sure({ kind, by, groups, need, platform, differs }) {
  if (kind === 'hint') {
    const first = fmt(T.sureHint, { an: videos(groups[0].n), bn: videos(groups[1].n) });
    return [first, ...differs.map(d => fmt(T.differs, { platform: names[d.platform], label: d.label }))].join(' ');
  }
  if (kind !== 'few') return '';
  const list = need.map(n => fmt(T.needOne, n)).join(', ');
  return [list ? fmt(T.need, { platform: names[platform], list }) : '',
    groups.length === 1 ? fmt(T.needOther[by], { label: groups[0].label }) : ''].filter(Boolean).join(' ');
}

const title = v => html`<span${isHinglish(v.title) ? html` lang="hi-Latn"` : ''}>${v.title}</span>`;

function kindRow(group, by, most, first) {
  const width = most > 0 ? Math.round(group.median / most * 100) : 0;
  return html`<li class="res-kind${first ? ' first' : ''}">
    <span class="res-kind-name">${group.label}</span>
    <span class="res-value"><strong>${valueText(group.median, by)}</strong><small>${videos(group.n)}</small></span>
    <svg class="res-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="${width}" height="8"/></svg>
    ${group.q1 === null ? '' : html`<small class="res-range">${fmt(T.range, { q1: valueText(group.q1, by), q3: valueText(group.q3, by) })}</small>`}
    <details class="res-which"><summary>${T.which}<span class="sr"> ${group.label}</span></summary>
      <ul>${group.videos.map(v => html`<li>${title(v)}<b>${valueText(v.value, by)}</b></li>`)}</ul></details></li>`;
}

const counted = (n, one, many) => n ? n === 1 ? one : fmt(many, { n }) : '';

function evidence({ kind, by, platform, groups, unknown, unread, trials }) {
  if (kind === 'waiting') return '';
  const most = Math.max(...groups.map(g => g.median));
  const notes = [
    by === 'topic' ? counted(unknown, T.leftOutOne, T.leftOutMany) : '',
    by === 'topic' ? counted(unread, T.unreadOne, T.unreadMany) : counted(unread, T.thinOne, T.thinMany),
    counted(trials, T.trialsOne, T.trialsMany), T.limits];
  return html`<details class="res-proof"><summary>${T.proof}</summary>${groups.length ? html`<h3>${fmt(T.evidence[by], { platform: names[platform] })}</h3>
    <ul class="res-kinds">${groups.map((g, i) => kindRow(g, by, most, i === 0))}</ul>` : ''}
    <p class="res-note">${notes.filter(Boolean).join(' ')}</p></details>`;
}

/** The answer block at the top of Results. `data-lead` takes the focus after a retry. */
export function nextView(next) {
  const guess = next.groups.length ? T.guess[next.by] : ''; // beside every answer that names a kind
  const how = [sure(next), guess].filter(Boolean).join(' ');
  const kicker = next.platform ? fmt(T.kickerOn, { platform: names[next.platform] }) : T.kicker;
  return html`<section class="res-next ${next.kind}" aria-labelledby="res-next-title">
    <p class="res-kicker">${kicker}</p>
    <h2 id="res-next-title" data-lead tabindex="-1">${headline(next)}</h2>
    <p class="res-why">${reason(next)}</p>
    ${how ? html`<p class="res-sure">${how}</p>` : ''}
    <a class="btn y" href="#/home">${T.start}</a>
    ${evidence(next)}</section>`;
}
