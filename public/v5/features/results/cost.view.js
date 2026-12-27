// Results, "Time and money": how long a video took and what it cost, each with how many videos it is from. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COST } from '../../strings/en.results-draw.js';

const usd = n => `$${n.toFixed(2)}`;

function timeLines(m) {
  if (!m.videos) return [COST.noVideo];
  if (!m.timed) return [COST.noMinutes];
  const first = m.minutes === 1 ? COST.minute : fmt(COST.minutes, { m: m.minutes });
  return [first, m.videos === 1 ? COST.timedOne : fmt(COST.timed, { timed: m.timed, all: m.videos })];
}

function moneyLines(m) {
  if (m.spent === 0) return [COST.nothing];
  if (!m.videos) return [fmt(COST.spentOnly, { usd: usd(m.spent) })];
  const first = m.each === 0 ? COST.tiny : fmt(COST.each, { usd: usd(m.each) });
  return [first, m.videos === 1 ? fmt(COST.sharedOne, { usd: usd(m.spent) }) : fmt(COST.shared, { usd: usd(m.spent), n: m.videos })];
}

const part = (title, [first, ...rest]) => html`<div class="rc-part"><h3>${title}</h3><p class="rc-main">${first}</p>
  ${rest.map(line => html`<p class="res-note">${line}</p>`)}</div>`;

/** m = the model, null = the read failed, undefined = still reading. */
export function costView(m) {
  if (m === undefined) return html`<p class="res-note">${COST.loading}</p>`;
  if (m === null) {
    return html`<p class="rc-bad" role="alert">${COST.failed}</p><button type="button" class="btn" data-rc-retry>${COST.retry}</button>`;
  }
  return html`<p class="res-note">${fmt(COST.span, { n: m.days })}</p>
    <div class="rc-parts">${part(COST.time, timeLines(m))}${part(COST.money, moneyLines(m))}</div>`;
}

/** The closed line's answer, or '' when there is nothing to say yet. */
export function costAnswer(m) {
  if (m === null) return COST.aUnread;
  const time = m.videos && m.timed ? m.minutes === 1 ? COST.aMinute : fmt(COST.aMinutes, { m: m.minutes }) : '';
  const money = m.spent === 0 ? COST.aNothing : m.videos && m.each > 0 ? fmt(COST.aEach, { usd: usd(m.each) }) : fmt(COST.aSpent, { usd: usd(m.spent) });
  return [time, money].filter(Boolean).join(' · ');
}

export const costSection = () => html`<section class="rc" aria-labelledby="rc-title"><h2 id="rc-title">${COST.title}</h2>
  <div id="rc-body">${costView(undefined)}</div></section>`;
