// Results as a drawing: ink bars on paper, the usual value as a line, one video marked with the red pen. Pure.
// A bar is a link to its video. The bars are a list whose words say everything the drawing shows. No style attributes (CSP):
// the widths are SVG attributes.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { DRAW, FRESH } from '../../strings/en.results-draw.js';
import { bestModel } from './best.model.js';
import { isHinglish, PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { defaultPick, drawModel, folded, freshness, METRICS, metricsFor, MIN_CLEAR, MIN_USUAL } from './draw.model.js';

const names = STRINGS.post.platform;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
export const valueText = (n, metric) => METRICS[metric].percent ? fmt(DRAW.percent, { n: number(n) }) : number(Math.round(n)); // views are whole
export const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';
const day = at => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const pc = n => `${n}%`;
const count = (n, one, many) => n === 1 ? one : fmt(many, { n });

function ageWords(age) {
  if (age < HOUR) return FRESH.now;
  if (age < DAY) { const n = Math.floor(age / HOUR); return n === 1 ? FRESH.hour : fmt(FRESH.hours, { n }); }
  const n = Math.floor(age / DAY);
  return n === 1 ? FRESH.day : fmt(FRESH.days, { n });
}

export function freshView(byPlatform, now) {
  const rows = freshness(byPlatform, now);
  if (!rows) return html`<p class="dw-fresh">${FRESH.failed}</p>`;
  const list = rows.map(r => fmt(FRESH.one, { platform: names[r.platform],
    age: r.posts === 0 ? FRESH.nothing : r.age === null ? FRESH.none : ageWords(r.age) })).join(' · ');
  return html`<p class="dw-fresh">${fmt(FRESH.line, { list })}</p>`;
}

const ring = html`<svg class="dw-ring" viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M15 11C37 2 81 3 94 17c8 12-17 24-47 23C20 39 3 32 6 22 9 12 31 5 60 7"/></svg>`;

const usualLine = at => at === null ? '' : html`<line class="dw-usual" x1="${pc(at)}" x2="${pc(at)}" y1="0" y2="22"/>`;

// The torn edge near the end of a bar that is not drawn at its full length.
const torn = html`<svg class="dw-torn" x="100%" overflow="visible"><path d="M-18 2h6l-4 6 5 5-5 7h-6l5-7-5-5z"/></svg>`;

function barRow(row, m, lead = false) {
  return html`<li class="dw-row${row.mark ? ' is-mark' : ''}${lead ? ' is-lead' : ''}"><a href="#/post/${encodeURIComponent(row.id)}">
    <span class="dw-name"><b${lang(row.title)}>${row.title}</b><small>${day(row.publishedAt)}</small></span>
    <svg class="dw-track" width="100%" height="22" aria-hidden="true" focusable="false"><rect class="dw-ink" x="0" y="5" width="${pc(row.width)}" height="12"/>${m.cut === row.value ? torn : usualLine(m.usualAt)}${m.cut === row.value ? usualLine(m.usualAt) : ''}</svg>
    <span class="dw-value"><strong>${valueText(row.value, m.metric)}</strong>${row.mark ? ring : ''}</span>
    ${row.mark ? html`<em class="dw-hand">${DRAW.standout[m.metric]}</em>` : ''}</a></li>`;
}

// "usual 210" stands over its line; near an edge it turns inwards so it is never cut.
function axis(m) {
  if (m.usual === null) return '';
  const anchor = m.usualAt < 18 ? 'start' : m.usualAt > 82 ? 'end' : 'middle';
  return html`<div class="dw-axis" aria-hidden="true"><svg width="100%" height="22" focusable="false">
    <text x="${pc(m.usualAt)}" y="14" text-anchor="${anchor}">${fmt(DRAW.usual, { v: valueText(m.usual, m.metric) })}</text>
    <line class="dw-usual" x1="${pc(m.usualAt)}" x2="${pc(m.usualAt)}" y1="17" y2="22"/></svg></div>`;
}

/** What the drawing does not say, in words: how sure the usual value is, and which videos are not in it. */
function notes(m) {
  const lines = [];
  if (m.cut !== null) lines.push(fmt(DRAW.cut, { v: valueText(m.cut, m.metric) }));
  if (m.usual !== null) lines.push(fmt(DRAW.usualWhy, { v: valueText(m.usual, m.metric), n: m.n }));
  if (m.n && m.n < MIN_USUAL) lines.push(count(m.n, DRAW.fewOne, DRAW.fewMany));
  else if (m.n && m.n < MIN_CLEAR) lines.push(fmt(DRAW.thin, { n: m.n }));
  if (m.n >= MIN_CLEAR && !m.marked) lines.push(DRAW.flat);
  if (m.low) lines.push(count(m.low, DRAW.lowOne, DRAW.lowMany));
  if (m.unread) lines.push(count(m.unread, DRAW.unreadOne, DRAW.unreadMany));
  if (m.n && m.platform === 'facebook' && m.metric === 'watched') lines.push(DRAW.replays);
  return lines.length ? html`<ul class="dw-notes">${lines.map(line => html`<li>${line}</li>`)}</ul>` : '';
}

export function drawBody(posts, pick, open, lead = null) {
  const m = drawModel(posts, pick.platform, pick.metric);
  if (!m.n) return html`<p class="dw-empty">${fmt(DRAW.empty, { platform: names[m.platform] })}</p>${notes(m)}`;
  const { head, hidden, tail } = folded(m.rows, open);
  const long = m.rows.some(row => String(valueText(row.value, m.metric)).length >= 6);
  const named = lead?.kind === 'best' && lead.platform === m.platform && m.metric === 'views' ? lead.id : null;
  const bar = row => barRow(row, m, row.id === named);
  return html`<div class="dw-chart${long ? ' dw-long' : ''}"><p class="dw-what">${DRAW.what[m.metric]}</p>${axis(m)}
    <ol class="dw-bars">${head.map(bar)}</ol>
    ${hidden ? html`<button type="button" class="btn dw-more" data-draw-all>${fmt(DRAW.more, { n: hidden })}</button>
      <ol class="dw-bars" start="${head.length + hidden + 1}">${tail.map(bar)}</ol>` : ''}
    ${notes(m)}</div>`;
}

/** The sentence a screen reader hears after a switch. */
export function drawSaid(posts, pick) {
  const m = drawModel(posts, pick.platform, pick.metric);
  const words = { platform: names[m.platform], metric: DRAW.metric[m.metric], n: m.n };
  return fmt(m.n === 1 ? DRAW.saidOne : DRAW.saidMany, words);
}

const button = (attr, value, pressed, label, hidden) =>
  html`<button type="button" ${attr}="${value}" aria-pressed="${String(pressed)}" aria-controls="dw-body"${hidden ? html` hidden` : ''}>${label}</button>`;

export function drawSection(posts, byPlatform, now, pick = defaultPick(posts)) {
  const lead = bestModel(posts, now);
  const offered = metricsFor(pick.platform);
  return html`<section class="dw" aria-labelledby="dw-title">
    <h2 id="dw-title">${DRAW.title}</h2><div id="dw-fresh">${freshView(byPlatform, now)}</div>
    <div class="dw-switches">
      <div class="res-switch" role="group" aria-label="${DRAW.platform}">${PLATFORMS.map(p =>
        button('data-draw-platform', p, p === pick.platform, names[p]))}</div>
      <div class="res-switch" role="group" aria-label="${DRAW.number}">${Object.keys(METRICS).map(key =>
        button('data-draw-metric', key, key === pick.metric, DRAW.metric[key], !offered.includes(key)))}</div></div>
    <p class="sr" role="status" id="dw-said"></p>
    <div id="dw-body">${drawBody(posts, pick, false, lead)}</div></section>`;
}
