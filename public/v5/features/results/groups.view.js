// Results, the videos in groups: each group a fold that says how many videos it holds, and lists them when opened. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { DRAW, GROUPS } from '../../strings/en.results-draw.js';
import { groupsModel } from './groups.model.js';
import { METRICS } from './draw.model.js';
import { lang, valueText } from './draw.view.js';

const names = STRINGS.post.platform;
const GUESSED = Object.freeze(['topic', 'opening']);

function groupName(dimension, key, series) {
  if (key === null) return GROUPS.unknown[dimension];
  if (dimension === 'length') return GROUPS.length[key];
  return dimension === 'series' ? series[key] ?? key : key;
}

function count(group) {
  if (group.usual !== null) return fmt(GROUPS.many, { n: group.n });
  return group.n === 1 ? GROUPS.fewOne : fmt(GROUPS.fewMany, { n: group.n });
}

function groupView(group, dimension, metric, series) {
  return html`<li><details data-fold="${dimension}:${group.key ?? ''}"><summary>
    <span class="rg-name">${groupName(dimension, group.key, series)}</span>
    <span class="rg-count${group.usual === null ? ' rg-few' : ''}">${count(group)}</span>
    ${group.usual === null ? '' : html`<strong class="rg-usual">${fmt(GROUPS.usual, { v: valueText(group.usual, metric) })}</strong>
      <svg class="rg-bar" width="100%" height="8" aria-hidden="true" focusable="false"><rect x="0" y="0" width="${group.width}%" height="8"/></svg>`}
    </summary>
    <ul class="rg-videos">${group.videos.map(v => html`<li><a href="#/post/${encodeURIComponent(v.id)}">
      <span${lang(v.title)}>${v.title}</span><b>${valueText(v.value, metric)}</b></a></li>`)}</ul></details></li>`;
}

function onlyLine([group], dimension, series) {
  const name = groupName(dimension, group.key, series);
  const words = dimension === 'length' ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  if (group.n === 1) return fmt(GROUPS.one1, { name: words });
  return fmt(group.key === null ? GROUPS.onlyUnknown[dimension] : GROUPS.only[dimension], { n: group.n, name: words });
}

function dimensionView({ id, groups }, metric, series) {
  return html`<div class="rg-block rg-${id}"><h3>${GROUPS.by[id]}</h3>
    ${groups.length === 1 ? html`<p class="rg-only">${onlyLine(groups, id, series)}</p>`
      : html`<ul class="rg-list">${groups.map(g => groupView(g, id, metric, series))}</ul>`}
    ${id === 'opening' ? html`<a class="rg-why" href="#/learned">${GROUPS.why}</a>` : ''}</div>`;
}

/** The closed line's answer: the best group of the first way of grouping that has two groups to set side by side. */
export function groupsAnswer(posts, pick, series = {}) {
  const m = groupsModel(posts, pick.platform, pick.metric);
  const lower = METRICS[m.metric].lower;
  for (const { id, groups } of m.dimensions) {
    const [first, second] = groups.filter(g => g.key !== null && g.usual !== null).toSorted((a, b) => (lower ? a.usual - b.usual : b.usual - a.usual));
    if (!second || first.usual === second.usual) continue;
    const name = groupName(id, first.key, series);
    if (id === 'length') return fmt(GROUPS.best, { name: name.toLowerCase() });
    return fmt(id === 'opening' ? GROUPS.bestOpening : GROUPS.bestNamed, { name });
  }
  return GROUPS.noBest;
}

export function groupsBody(posts, pick, series = {}) {
  const m = groupsModel(posts, pick.platform, pick.metric);
  const note = fmt(GROUPS.note, { platform: names[m.platform], metric: DRAW.metric[m.metric] });
  return html`<p class="res-note">${note}</p>
    ${m.n ? html`<div class="rg-blocks">${m.dimensions.map(d => dimensionView(d, m.metric, series))}</div>`
      : html`<p class="dw-empty">${GROUPS.none}</p>`}
    ${m.n && m.dimensions.some(d => GUESSED.includes(d.id) && d.groups.some(g => g.key !== null)) ? html`<p class="res-note">${GROUPS.guess}</p>` : ''}`;
}

export function groupsSection(posts, pick, series) {
  return html`<section class="rg" aria-labelledby="rg-title"><h2 id="rg-title">${GROUPS.title}</h2>
    <div id="rg-body">${groupsBody(posts, pick, series)}</div></section>`;
}
