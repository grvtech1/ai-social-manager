// R4-V2 P4-B2: the Videos list pane: the search and view toolbar, the stage filter chip and the groups (Needs you, App is working,
// Scheduled, Live). It only draws what videos.api.js decides; every title goes through html`` (escaped), a Hinglish one carries lang.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, safeLang, fmt, plural, button } from '../../ui/button.js';
import { poster } from '../../ui/poster.js';
import { tag } from '../../ui/tag.js';
import { empty } from '../../ui/state.js';
import { segmented } from '../../ui/segmented.js';
import { groupVideos, groupTotals, shelfPlan, visibleIds, rowMeta, frameLabel } from './videos.api.js';

const T = STRINGS.videos;

/** The search field and the By stage / Schedule switch. */
export function toolbarHtml({ query = '', view = 'stage' } = {}) {
  const options = [{ value: 'stage', label: T.toolbar.byStage }, { value: 'schedule', label: T.toolbar.schedule }];
  return html`<div class="vtools"><div class="searchfield"><label class="u-sr-only" for="vsearch">${T.toolbar.searchLabel}</label>${icon('search')}<input class="input" id="vsearch" type="search" placeholder="${T.toolbar.searchPlaceholder}" autocomplete="off" value="${query}"></div>${segmented({ name: 'vview', label: T.toolbar.viewLabel, options, value: view })}</div>`;
}

/** "Showing Review · 3" with a way back to all; nothing without a stage. */
export function filterChipHtml({ stage = null, n = 0 } = {}) {
  if (!stage) return html``;
  return html`<p class="filterchip"><span>${fmt(T.filter.showing, { stage: frameLabel(stage), n })}</span><a class="btn btn-quiet btn-sm" href="#/videos">${T.filter.showAll}</a></p>`;
}

function rowHtml(video, selectedId, opts) {
  const meta = rowMeta(video, opts);
  const current = video.id === selectedId ? 'true' : null;
  return html`<a class="vrow" data-jk="${video.id}" href="#/videos/${encodeURIComponent(video.id)}"${attr('aria-current', current)}>${poster({ video: { title: video.title, short: video.title }, size: 'sm' })}<span class="vrow-body"><span class="row-t"${attr('lang', safeLang(video.lang))}>${video.title}</span><span class="row-s">${meta.stage ? tag({ stage: meta.stage }) : ''}${meta.text ? html`<span>${meta.text}</span>` : ''}</span></span></a>`;
}

function moreRow(group) {
  if (!group.hidden) return '';
  const live = group.hiddenKind === 'live';
  const text = plural(group.hidden, live ? T.more.live : T.more.record);
  const label = live ? fmt(T.more.showAllLive, { total: group.total }) : T.more.showThem;
  return html`<p class="more-row"><span>${text}</span>${button({ variant: 'quiet', size: 'sm', label, action: live ? 'all-live' : 'all-record' })}</p>`;
}

function groupHtml(group, selectedId, opts, live) {
  const name = T.groups[group.key];
  const dot = group.key === 'needs' ? html`<span class="dotk" aria-hidden="true"></span>` : '';
  const strip = group.key === 'live' ? live : null; // the strip's number, and where the live videos that need a tap are listed
  const hint = strip?.needsYou > 0 ? html`<p class="vnote">${plural(strip.needsYou, T.more.liveNeedYou)}</p>` : '';
  return html`<section class="vgroup" aria-label="${name}"><h2 class="vgroup-h mono"><span>${dot}${name}</span><span>${strip ? strip.count : group.total}</span></h2>${hint}<div class="vlist">${group.rows.map((v) => rowHtml(v, selectedId, opts))}${moreRow(group)}</div></section>`;
}

const sum = (totals) => Object.values(totals).reduce((a, b) => a + b, 0);
const done = (markup, total = 0, ids = []) => ({ html: markup, total, ids });

/**
 * The body of the list. Returns { html, total, ids }: `total` is the number of videos the groups hold (what a search announces) and
 * `ids` the rows on screen in order (what J and K walk). Ideas are in none of the groups: they are in Ideas.
 */
export function renderList({ videos, selectedId = null, query = '', stage = null, phone = false, showAllLive = false, showAllRecord = false, live = null, now = Date.now(), tz } = {}) {
  const searching = String(query).trim() !== '';
  const groups = groupVideos(videos, { query, stage });
  const total = sum(groupTotals(groups));
  if (total === 0 && !searching && !stage) return done(empty({ title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, href: '#/ideas', variant: 'primary' } }));
  if (total === 0) {
    const title = searching ? fmt(T.noMatch, { q: String(query).trim() }) : fmt(T.filter.none, { stage: frameLabel(stage) });
    return done(empty({ title, body: '', action: searching ? { label: T.clearSearch, action: 'clear-search', size: 'sm' } : { label: T.filter.showAll, href: '#/videos', size: 'sm' } }));
  }
  const plan = shelfPlan(groups, { phone, showAllLive, showAllRecord, filtered: searching || Boolean(stage) });
  return done(html`${plan.map((g) => groupHtml(g, selectedId, { now, tz }, live))}`, total, visibleIds(plan));
}
