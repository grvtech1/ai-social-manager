// R4-V2 P6-B3: Stats markup. Every text comes from strings/en.js (block `stats`); a title from the data is escaped by the html`` door.
// The pieces are small functions: the header, This week (lesson + best video), All videos (charts or the table), the empty and error states.
// The charts themselves are drawn by charts.js into [data-chart] boxes once the box has a real width (see drawCharts).
import { html, raw } from '../../core/dom.js';
import { attr, fmt, plural, safeLang } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { segmented } from '../../ui/segmented.js';
import { poster } from '../../ui/poster.js';
import { empty, error } from '../../ui/state.js';
import { STRINGS } from '../../strings/en.js';
import { chartBars, chartStrip, statsTable } from './charts.js';

const T = STRINGS.stats;
const MIN_WIDTH = 300;
export const VIEW_MODES = Object.freeze(['charts', 'table']);

export function headerHtml(stats) {
  return pageHeader({ strip: T.strip, title: T.title, summaryHtml: stats ? stats.summary : '' });
}

const emptyHtml = () => empty({ title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, href: '#/videos' } });

// ---------- This week ----------
function lessonCard(stats) {
  return html`<section class="st-card" aria-labelledby="st-h-lesson"><h2 class="st-eyebrow" id="st-h-lesson">${T.week.lessonTitle}</h2><p class="st-lesson">${stats.lesson.text}</p></section>`;
}

function bestBody(best) {
  const when = best.days === 0 ? T.week.today : plural(best.days, T.week.daysAgo);
  return html`<div class="st-best"><div>${poster({ video: { title: best.title, short: best.title }, size: 'lg' })}</div><div class="st-best-body"><p class="st-best-t"${attr('lang', safeLang(best.lang))}>${best.title}</p><dl class="st-kv"><div><dt>${fmt(T.week.viewsLabel, { platform: STRINGS.stats.chart[best.platform] })}</dt><dd class="num">${best.views.toLocaleString('en-IN')}</dd></div></dl><p class="st-note">${when}${best.verdict ? ` · ${best.verdict}` : ''}</p><a class="st-link" href="#/videos/${encodeURIComponent(best.id)}">${T.week.open}</a></div></div>`;
}

function bestCard(stats) {
  const { best, none } = stats.week;
  return html`<section class="st-card" aria-labelledby="st-h-best"><h2 class="st-eyebrow" id="st-h-best">${T.week.bestTitle}</h2>${best ? bestBody(best) : html`<p class="st-empty-week">${none}</p>`}<p class="st-note">${T.week.basis}</p></section>`;
}

export function weekHtml(stats) {
  if (stats.status === 'empty') return emptyHtml();
  return html`<div class="st-week">${lessonCard(stats)}${bestCard(stats)}</div>`;
}

// ---------- All videos ----------
function chartCard(id, heading, note, chart, hasData) {
  return html`<section class="st-card" aria-labelledby="${id}"><div class="st-head"><h2 class="st-h" id="${id}">${heading}</h2></div>${hasData ? html`<div class="st-chart" data-chart="${chart}"></div>` : html`<p class="st-empty-week">${T.chart.none}</p>`}<p class="st-note">${note}</p></section>`;
}

/** The charts or the table, whichever he picked. */
export function viewHtml(stats, mode) {
  if (mode === 'table') return html`<section class="st-card st-table" aria-labelledby="st-h-table"><h2 class="st-h" id="st-h-table">${fmt(T.table.heading, { n: stats.n })}</h2>${raw(statsTable(stats.rows))}</section>`;
  const C = T.chart;
  const withYoutube = stats.strip.reduce((sum, g) => sum + g.n, 0);
  return html`${chartCard('st-h-bars', fmt(C.barsHeading, { count: stats.bars.length }), C.barsNote, 'bars', stats.bars.length > 0)}${chartCard('st-h-strip', C.stripHeading, fmt(C.stripNote, { n: withYoutube }), 'strip', withYoutube > 0)}`;
}

export function videosHtml(stats, mode = 'charts') {
  if (stats.status === 'empty') return emptyHtml();
  const options = VIEW_MODES.map((value) => ({ value, label: T.show[value] }));
  return html`<div class="st-controls">${segmented({ name: 'sview', label: T.show.label, options, value: mode })}</div><div class="st-stack" id="st-view">${viewHtml(stats, mode)}</div>`;
}

/** Draws the charts into the empty [data-chart] boxes of `root`, at each box's real width. A hidden box (width 0) is left for later. */
export function drawCharts(root, stats) {
  for (const box of root.querySelectorAll('[data-chart]')) {
    const width = Math.floor(box.clientWidth);
    if (width <= 0) continue;
    const w = Math.max(MIN_WIDTH, width);
    box.innerHTML = box.getAttribute('data-chart') === 'bars' ? chartBars(stats.bars, { width: w }) : chartStrip(stats.strip, { width: w });
  }
}

export function loadFailedHtml(what) {
  return html`${headerHtml(null)}<div class="st-stack">${error({ what, retryAction: 'retry' })}</div>`;
}
