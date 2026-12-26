// Results: "where viewers left" under one video: one line on graph paper, the moments in words, where the views came from. Pure.
import { html, raw } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { clockOf, yAt } from './where.model.js';

const R = STRINGS.results;
const T = R.where;
const number = n => n.toLocaleString('en-IN');
const pct = n => `${Math.round(n * 10) / 10}%`;
const TENTHS = Array.from({ length: 11 }, (_, i) => i * 10);

// The squares of the paper and the line are stretched to the box (their strokes keep their width); the numbered marks and the labels are
// placed in percent of the same box, so they are not stretched with it.
const squares = TENTHS.map(v => `<line x1="${v}" y1="0" x2="${v}" y2="100"/><line x1="0" y1="${v}" x2="100" y2="${v}"/>`).join('');

function graph({ line, moments, duration }) {
  const full = 100 - 100 / line.top; // the height of "100 of 100"
  const marks = [...new Set([full, (full + 100) / 2, 100])];
  const points = line.points.map(([x, y]) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`).join(' ');
  const times = duration ? [0, duration / 2, duration].map(clockOf) : [T.axisStart, T.axisHalf, T.axisEnd];
  return html`<figure class="res-graph" aria-hidden="true">
    <figcaption>${T.viewers}</figcaption>
    <svg class="res-scale" width="100%" height="220">${marks.map((y, i) => html`<text x="100%" y="${pct(y)}" dy=".35em">${[100, 50, 0][i]}</text>`)}</svg>
    <svg class="res-plot" width="100%" height="220">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%">
        <g class="res-squares">${raw(squares)}</g>
        <polyline class="res-curve" points="${points}"/>
      </svg>
      ${moments.map((m, i) => html`<g class="res-mark"><circle cx="${pct(m.x)}" cy="${pct(yAt(line, m.x))}" r="11"/>
        <text x="${pct(m.x)}" y="${pct(yAt(line, m.x))}" dy=".35em">${i + 1}</text></g>`)}
    </svg>
    <div class="res-times">${times.map(t => html`<span>${t}</span>`)}</div></figure>`;
}

function curveBlock(data) {
  const { line, moments, notes, named } = data;
  return html`${graph(data)}
    <p class="res-where-sum">${fmt(line.start > 100 ? T.summaryReplays : T.summary, { start: line.start, end: line.end })}</p>
    ${moments.length ? html`<ol class="res-moments">${moments.map(m => html`<li><p>${m.words}</p>${m.guess ? html`<small>${m.guess}</small>` : ''}</li>`)}</ol>` : ''}
    ${named ? '' : html`<p class="res-note">${T.noNames}</p>`}
    ${notes.map(note => html`<p class="res-note">${note}</p>`)}`;
}

function noLine({ why, asked, asking, problem }) {
  return html`<p class="res-where-none">${asked ? T.askedNothing : T[why]}</p>
    ${problem ? html`<p class="res-err" role="alert">${problem}</p>` : ''}
    ${why === 'noAccount' ? html`<a class="btn" href="#/settings/accounts">${T.connect}</a>`
      : html`<button type="button" class="btn" data-where-ask${asking ? html` disabled aria-busy="true"` : ''}>${asking ? T.asking : T.ask}</button>`}`;
}

const sources = traffic => html`<h4>${T.traffic}</h4>${traffic.length
  ? html`<ol class="res-sources">${traffic.map(s => html`<li><span>${s.name}</span><b>${fmt(T.trafficRow, { of100: s.of100, views: number(s.views) })}</b></li>`)}</ol>`
  : html`<p class="res-note">${T.trafficNone}</p>`}`;

/** state: { status: 'loading' | 'failed' | 'ready', line, moments, duration, notes, named, traffic, why, asked, asking } */
export function whereView(state) {
  const content = state.status === 'loading' ? html`<p class="res-note" role="status">${T.loading}</p>`
    : state.status === 'failed' ? html`<p class="res-err" role="alert">${T.failed}</p><button type="button" class="btn" data-where-retry>${R.retry}</button>`
      : html`<div class="res-where-main">${state.line ? curveBlock(state) : noLine(state)}</div><div class="res-where-side">${sources(state.traffic)}</div>`;
  return html`<div class="res-where" role="region" aria-label="${T.button}">
    <div class="res-where-head"><h3 tabindex="-1" data-where-title>${T.button}</h3><button type="button" class="btn sm" data-where-close>${T.close}</button></div>
    ${content}</div>`;
}
