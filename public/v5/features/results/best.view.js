// Results: the first sheet: the best video with its picture and its number as the headline of the page. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { lang } from './draw.view.js';

const T = STRINGS.results.top;
const names = STRINGS.post.platform;
const AHEAD = 1.15; // from here "times your usual" is said; this far under 1 it is "under"
const UNDER = 0.85;
const number = n => Math.round(n).toLocaleString('en-IN');
const day = at => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function headline({ views, platform, usual, times }) {
  const words = { views: number(views), platform: names[platform], usual: number(usual) };
  if (times === null) return fmt(T.plain, words);
  if (times >= AHEAD) return fmt(T.times, { ...words, times: times.toLocaleString('en-IN', { maximumFractionDigits: 1 }) });
  return fmt(times < UNDER ? T.under : T.about, words);
}

function missing({ kind, have, need }) {
  if (kind === 'old') return T.old;
  if (!have) return fmt(T.none, { n: need });
  return fmt(have === 1 ? T.haveOne : T.haveMany, { n: have, need: need === 1 ? T.needOne : fmt(T.needMany, { n: need }) });
}

/** `start`: nothing else on the page leads on, so this sheet holds the black button. */
export function bestView(m, { start = false } = {}) {
  if (m.kind !== 'best') {
    return html`<section class="res-best res-best-none"><div><h1 data-lead tabindex="-1">${T.noName}</h1><p>${missing(m)}</p>
      ${start ? html`<a class="btn y" href="#/home">${STRINGS.results.next.start}</a>` : ''}</div></section>`;
  }
  const href = `#/post/${encodeURIComponent(m.id)}`;
  return html`<section class="res-best">
    <a class="res-best-pic" href="${href}" tabindex="-1" aria-hidden="true" data-best-pic="${m.id}"><span${lang(m.title)}>${m.title}</span></a>
    <div><p class="res-kicker">${T.kicker}</p><h1 data-lead tabindex="-1">${headline(m)}</h1>
      <p class="res-best-name"><a class="link" href="${href}"${lang(m.title)}>${m.title}</a> <small>${day(m.publishedAt)}</small></p></div></section>`;
}
