// App v5 W3.2 S5: the block under the Home board. Pure: model in, markup out (core/html.js escapes every value).
// "Next" from next.model.js; the numbers are the Results page's own pieces (same functions, same default platform), shown
// read-only with no second link to Results (the top bar has one). Loading or failing numbers say so in one quiet line.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { defaultPlatform, outcomesView, ranksView } from '../results/results.view.js';

const B = STRINGS.home.block;
const T = STRINGS.results;
const names = STRINGS.post.platform;

/** The keyed sentence with the title as the link (the sentence is split at {title}, so nothing is built from markup text). */
function nextView(next) {
  if (!next) return html`<p class="hb-next">${B.nothing}</p>`;
  const [before, after = ''] = B.next[next.kind].split('{title}');
  const link = html`<a class="vl" href="#/${next.to}/${encodeURIComponent(next.id)}"${next.lang ? html` lang="${next.lang}"` : ''}>${next.title}</a>`;
  return html`<p class="hb-next">${before}${link}${after}</p>`;
}

function numbersView(numbers, now) {
  if (!numbers) return html`<p class="res-note" role="status">${T.loading}</p>`;
  if (numbers.failed) return html`<p class="res-note">${B.failed}</p>`;
  const rows = numbers.summary.posts;
  if (!rows.length) return html`<p class="res-note">${T.afterFirst}</p>`;
  const platform = defaultPlatform(rows, now);
  return html`<section class="res-week"><h2>${fmt(B.week, { platform: names[platform] })}</h2><p class="res-note">${T.soFar}</p>
<div class="res-ranks">${ranksView(rows, now, platform)}</div></section>${outcomesView(rows, now)}`;
}

/** { next: nextStep() result or null, numbers: undefined (loading) | { failed: true } | { summary }, now }. */
export function blockView({ next, numbers, now }) {
  return html`<section class="results hb" aria-labelledby="hb-next-h"><h2 class="sec" id="hb-next-h">${B.nextTitle}</h2>${nextView(next)}
<h2 class="sec">${B.numbers}</h2>${numbersView(numbers, now)}</section>`;
}
