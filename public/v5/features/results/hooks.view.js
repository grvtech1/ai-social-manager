// Hook results: what happened to posts, grouped by topic and length, one row per way the hook was chosen.
// It shows numbers side by side. It never orders them, subtracts them or says which hook is good.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import {
  HOOK_WINDOWS, MIN_SAMPLE, biggestWhenTooFew, defaultHookPick, hasHookResults, hasTrial, hookGroups, hookPlatforms, savesRate, savesTogether,
} from './hooks.model.js';

const T = STRINGS.results.hooks;
const names = STRINGS.post.platform;
const NUMBER_ROWS = Object.freeze(['views', 'reach', 'saved', 'shares', 'follows']);
const MAX_AGE_GAP_HOURS = 1;
/** The chip kind on screen (data-hook) and the pick key it changes. */
export const HOOK_KEYS = Object.freeze({ platform: 'platform', window: 'age', kind: 'kind' });
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const hours = n => fmt(T.hours, { n: n.toLocaleString('en-IN', { maximumFractionDigits: 1 }) });
const soFar = n => (n === 1 ? T.soFarOne : fmt(T.soFarMany, { n }));

function chip(hook, value, label, pressed) {
  return html`<button type="button" aria-pressed="${String(pressed)}" aria-controls="res-hooks-body" data-hook="${hook}" data-value="${value}">${label}</button>`;
}

/** Readings taken more than an hour from the age asked for say when they were taken. */
function readAt(cell, windowHours) {
  const off = (cell.ages ?? []).filter(age => Math.abs(age - windowHours) > MAX_AGE_GAP_HOURS);
  return off.length ? fmt(T.readAt, { ages: off.map(hours).join(', ') }) : '';
}

/** The rate cell when it holds a rate to say (above 0, from at least one post), else null. */
const rateOf = cells => {
  const rate = cells.savedPer1000;
  return rate && !rate.reason && rate.nRead > 0 && savesRate(rate.value) ? rate : null;
};
/** One post has both numbers and is the only post with saves: its rate may end the Saves sentence. */
const rateInSavesLine = (cells, rate) => cells.saved?.nRead === 1 && rate.nRead === 1;

/** One number line. All read: the number. Some read: the number and how many. None read: "No number yet". */
function numberLine(group, cells, metric) {
  const cell = cells[metric];
  const label = T.labels[metric];
  const say = value => fmt(T.line, { label, value });
  if (!cell.nRead) {
    // Only Facebook reach has a refusal sentence. Any other refusal is plain "No number yet".
    const refused = cell.reason === 'unavailable' && group.platform === 'facebook' && metric === 'reach';
    return say(refused ? T.refusedReach : STRINGS.results.reasons.no_number);
  }
  const partial = cell.nRead < cell.n ? fmt(T.readFor, { nRead: cell.nRead, n: cell.n }) : '';
  const rate = metric === 'saved' ? rateOf(cells) : null;
  return say(number(cell.value) + partial + readAt(cell, group.windowHours)) + (rate && rateInSavesLine(cells, rate) ? `, ${savesRate(rate.value)}` : '');
}

/** The rate as its own line when more than one post is behind the Saves number or the rate. */
function rateLine(cells) {
  const rate = rateOf(cells);
  return rate && !rateInSavesLine(cells, rate) ? savesTogether(rate.value, rate.nRead) : null;
}

function armRow(group, row) {
  const lines = NUMBER_ROWS.filter(metric => row.cells?.[metric]).flatMap(metric => [
    numberLine(group, row.cells, metric), ...(metric === 'saved' ? [rateLine(row.cells)] : []),
  ]).filter(Boolean);
  return html`<li class="res-hook-row"><h4>${T.arms[row.arm] ?? T.arms.none}</h4>
    <p class="res-note">${fmt(T.postCount, { n: row.posts })}</p>
    ${row.flag === 'payoff_deleted' ? html`<p class="res-note">${T.removed}</p>` : ''}
    <ul>${lines.map(line => html`<li>${line}</li>`)}</ul>
    ${row.posts < MIN_SAMPLE ? html`<p class="res-note">${T.notEnough}</p>` : ''}</li>`;
}

function groupView(group) {
  const topic = T.topics[group.topic];
  const band = T.bands[group.band] ?? T.bands.unknown;
  return html`<section class="res-hook-group"><h3>${fmt(T.heading, { topic, band })}
      ${group.posts < MIN_SAMPLE ? html`<small>${soFar(group.posts)}</small>` : ''}</h3>
    ${group.trial ? html`<p class="res-note">${T.trialNames[group.trial] ?? T.kinds.trial}</p>` : ''}
    <ul class="res-hook-rows">${group.rows.map(row => armRow(group, row))}</ul></section>`;
}

function topLine(groups, pick) {
  const group = biggestWhenTooFew(groups);
  if (!group) return '';
  return html`<p class="res-note res-hook-top">${fmt(T.topLine, {
    topic: T.topics[group.topic],
    platform: names[pick.platform], when: T.whenIn[pick.age], soFar: soFar(group.posts),
  })}</p>`;
}

/** The part that changes with the chips: normal or trial chips, the top line and the groups. Redrawn on every click. */
export function hookBodyView(outcomes, pick) {
  const groups = hookGroups(outcomes, pick);
  return html`${hasTrial(outcomes, pick.platform) ? html`<div class="res-switch" role="group" aria-label="${T.kindLabel}">
      ${['normal', 'trial'].map(kind => chip('kind', kind, T.kinds[kind], pick.kind === kind))}</div>` : ''}
    ${topLine(groups, pick)}
    ${groups.length ? groups.map(groupView) : html`<p class="res-note">${T.empty}</p>`}`;
}

const countLine = (n, one, many) => (n > 0 ? html`<p class="res-note">${n === 1 ? one : fmt(many, { n })}</p>` : '');
/** What is in no row, and why: made outside the app, audience not known, on both sides. */
const leftOutLines = (outcomes) => html`${countLine(outcomes.leftOut, T.leftOutOne, T.leftOutMany)}${countLine(outcomes.unknownAudience, T.unknownOne, T.unknownMany)}${countLine(outcomes.bothArms, T.bothOne, T.bothMany)}`;

/** The Hook results section, drawn after the four-week outcomes; nothing when the summary has no `outcomes` to show. */
export function hookResultsView(outcomes, pick = defaultHookPick(outcomes)) {
  if (!hasHookResults(outcomes)) return html``;
  const found = hookPlatforms(outcomes);
  return html`<section class="res-hooks"><h2>${T.title}</h2>
    ${found.length ? html`<div class="res-hook-chips">
      <div class="res-switch" role="group" aria-label="${STRINGS.results.platform}">${PLATFORMS.filter(p => found.includes(p))
        .map(p => chip('platform', p, names[p], p === pick.platform))}</div>
      <div class="res-switch" role="group" aria-label="${T.whenLabel}">${HOOK_WINDOWS
        .map(w => chip('window', w, T.when[w], w === pick.age))}</div></div>
    <div id="res-hooks-body" class="res-hook-body" aria-live="polite">${hookBodyView(outcomes, pick)}</div>
    <p class="res-note">${T.key}</p>` : ''}
    ${leftOutLines(outcomes)}
    ${outcomes.imagePosts > 0 ? html`<p class="res-note">${T.images}</p>` : ''}
    ${found.length ? html`<p class="res-note res-foot">${T.footer}</p>` : ''}</section>`;
}
