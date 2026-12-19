// App v5 W3.2 S5: the block under the Home board, in two parts drawn into their own places (so the numbers arriving never
// redraw the Next link under his keyboard). Pure: model in, markup out (core/html.js escapes every value).
// "Next" from next.model.js; the numbers are the Results page's own pieces (same functions, same default platform), shown
// read-only with no second link to Results (the top bar has one). Loading or failing numbers say so in one quiet line.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { defaultPlatform, outcomesView, ranksView } from '../results/results.view.js';

const B = STRINGS.home.block;
const T = STRINGS.results;
const names = STRINGS.post.platform;

/** "Next": the keyed sentence with the title as the link (split at {title}, so nothing is built from markup text). */
export function nextView(next) {
  if (!next) return html`<h2 class="sec" id="hb-next-h">${B.nextTitle}</h2><p class="hb-next">${B.nothing}</p>`;
  const [before, after = ''] = B.next[next.kind].split('{title}');
  const link = html`<a class="vl" href="#/${next.to}/${encodeURIComponent(next.id)}"${next.lang ? html` lang="${next.lang}"` : ''}>${next.title}</a>`;
  return html`<h2 class="sec" id="hb-next-h">${B.nextTitle}</h2><p class="hb-next">${before}${link}${after}</p>`;
}

/** The numbers: undefined (loading) | { failed: true } | { summary }. now = when they were loaded. */
export function numbersView(numbers, now) {
  const head = html`<h2 class="sec">${B.numbers}</h2>`;
  if (!numbers) return html`${head}<p class="res-note" role="status">${T.loading}</p>`;
  if (numbers.failed) return html`${head}<p class="res-note">${B.failed}</p>`;
  const rows = numbers.summary.posts;
  if (!rows.length) return html`${head}<p class="res-note">${T.afterFirst}</p>`;
  const platform = defaultPlatform(rows, now);
  return html`${head}<section class="res-week"><h2>${fmt(B.week, { platform: names[platform] })}</h2><p class="res-note">${T.soFar}</p>
<div class="res-ranks">${ranksView(rows, now, platform)}</div></section>${outcomesView(rows, now)}`;
}
