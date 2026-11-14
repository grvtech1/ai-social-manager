// R4-V2 P4-B2: the Videos list pane: the search and view toolbar, the stage filter chip, and the list in one of two views.
// Newest (the default, 9 Nov fix): every video newest first, with chips (All, Needs you, Live...) that filter it. By stage: the groups
// (Needs you, App is working, Scheduled, Live). Both draw the same row: the video's picture, the title, the topic, the stage and the date.
// It only draws what videos.api.js decides; every title goes through html`` (escaped), a Hinglish one carries lang.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, safeLang, fmt, plural, button } from '../../ui/button.js';
import { tag } from '../../ui/tag.js';
import { empty } from '../../ui/state.js';
import { segmented } from '../../ui/segmented.js';
import { compactCount } from './numbers.model.js';
import { groupVideos, groupTotals, shelfPlan, visibleIds, rowMeta, rowDate, topicLine, livePlatforms, platformWords, recentVideos, recentPlan, frameLabel } from './videos.api.js';

const T = STRINGS.videos;
const N = T.numbers;
// the picture's own size (9:16): the browser keeps its box before the file arrives, so nothing moves when it does
const THUMB = Object.freeze({ w: 54, h: 96 });

/** The search field and the Newest / By stage / Schedule switch. */
export function toolbarHtml({ query = '', view = 'recent' } = {}) {
  const options = [{ value: 'recent', label: T.toolbar.newest }, { value: 'stage', label: T.toolbar.byStage }, { value: 'schedule', label: T.toolbar.schedule }];
  return html`<div class="vtools"><div class="searchfield"><label class="u-sr-only" for="vsearch">${T.toolbar.searchLabel}</label>${icon('search')}<input class="input" id="vsearch" type="search" placeholder="${T.toolbar.searchPlaceholder}" autocomplete="off" value="${query}"></div>${segmented({ name: 'vview', label: T.toolbar.viewLabel, options, value: view })}</div>`;
}

/** "Showing Review · 3" with a way back to all; nothing without a stage. */
export function filterChipHtml({ stage = null, n = 0 } = {}) {
  if (!stage) return html``;
  return html`<p class="filterchip"><span>${fmt(T.filter.showing, { stage: frameLabel(stage), n })}</span><a class="btn btn-quiet btn-sm" href="#/videos">${T.filter.showAll}</a></p>`;
}

/** The video's picture (the cover of its latest render), or a calm placeholder when it has none yet. */
function thumbHtml(video) {
  if (!video.coverUrl) return html`<span class="vthumb vthumb-none" aria-hidden="true">${icon('film')}</span>`;
  return html`<span class="vthumb"><img src="${video.coverUrl}" alt="${video.title}" width="${THUMB.w}" height="${THUMB.h}" loading="lazy" decoding="async"></span>`;
}

// One chip per live platform; with the numbers loaded, the chip also carries that platform's views ("YT 1.3K"), the spoken line the full count.
function platformsHtml(video, views) {
  const keys = livePlatforms(video);
  if (!keys.length) return '';
  const mine = views?.[video.id] ?? {};
  const said = keys.filter((k) => Number.isFinite(mine[k])).map((k) => fmt(mine[k] === 1 ? N.viewsLine.one : N.viewsLine.other, { platform: T.platforms[k] ?? k, n: mine[k].toLocaleString('en-IN') }));
  const chip = (k) => html`<span class="vplat" aria-hidden="true">${T.platformShort[k] ?? k}${Number.isFinite(mine[k]) ? html` <span class="vplat-n">${compactCount(mine[k])}</span>` : ''}</span>`;
  return html`<span class="vplats"><span class="u-sr-only">${fmt(T.row.on, { platforms: platformWords(keys) })}${said.length ? `. ${said.join(', ')}` : ''}</span>${keys.map(chip)}</span>`;
}

function rowHtml(video, selectedId, opts) {
  const meta = rowMeta(video, opts);
  const date = rowDate(video, opts);
  const topic = topicLine(video);
  const current = video.id === selectedId ? 'true' : null;
  return html`<a class="vrow" data-jk="${video.id}" href="#/videos/${encodeURIComponent(video.id)}"${attr('aria-current', current)}>${thumbHtml(video)}<span class="vrow-body"><span class="row-t"${attr('lang', safeLang(video.lang))}>${video.title}</span>${topic ? html`<span class="row-topic">${topic}</span>` : ''}<span class="row-s">${meta.stage ? tag({ stage: meta.stage }) : ''}${date ? html`<span>${date}</span>` : ''}${platformsHtml(video, opts.views)}</span></span></a>`;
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
const firstVideo = () => done(empty({ title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, href: '#/ideas', variant: 'primary' } }));
const clearSearch = (query) => empty({ title: fmt(T.noMatch, { q: String(query).trim() }), body: '', action: { label: T.clearSearch, action: 'clear-search', size: 'sm' } });

/**
 * The By stage view. Returns { html, total, ids }: `total` is the number of videos the groups hold (what a search announces) and
 * `ids` the rows on screen in order (what J and K walk). Ideas are in none of the groups: they are in Ideas.
 */
export function renderList({ videos, selectedId = null, query = '', stage = null, phone = false, showAllLive = false, showAllRecord = false, live = null, now = Date.now(), tz, views = null } = {}) {
  const searching = String(query).trim() !== '';
  const groups = groupVideos(videos, { query, stage });
  const total = sum(groupTotals(groups));
  if (total === 0 && !searching && !stage) return firstVideo();
  if (total === 0) {
    return done(searching ? clearSearch(query) : empty({ title: fmt(T.filter.none, { stage: frameLabel(stage) }), body: '', action: { label: T.filter.showAll, href: '#/videos', size: 'sm' } }));
  }
  const plan = shelfPlan(groups, { phone, showAllLive, showAllRecord, filtered: searching || Boolean(stage) });
  return done(html`${plan.map((g) => groupHtml(g, selectedId, { now, tz, views }, live))}`, total, visibleIds(plan));
}

const CHIPS = Object.freeze(['needs', 'working', 'scheduled', 'live']);
/**
 * The chips over the Newest list (drawn in #vfilter, outside the rows, so the rows' aria-current stays the one chosen video): All, Needs
 * you (always: it is what he must act on), then the other sets that hold a video. The numbers are the snapshot's.
 */
export function chipsHtml(counts, { show = null, stage = null } = {}) {
  const chip = (key, n, href) => html`<a class="vchip" href="${href}"${attr('aria-current', (key === 'all' ? !show && !stage : show === key) ? 'true' : null)}>${key === 'needs' ? html`<span class="dotk" aria-hidden="true"></span>` : ''}${T.chips[key]} <span class="mono">${n}</span></a>`;
  const rest = CHIPS.filter((k) => k === 'needs' || counts[k] > 0).map((k) => chip(k, counts[k], `#/videos?show=${k}`));
  return html`<nav class="vchips" aria-label="${T.chips.label}">${chip('all', counts.all, '#/videos')}${rest}</nav>`;
}

function moreRecent(hidden) {
  if (!hidden) return '';
  return html`<p class="more-row"><span>${plural(hidden, T.more.older)}</span>${button({ variant: 'quiet', size: 'sm', label: T.more.showThem, action: 'all-recent' })}</p>`;
}

/**
 * The Newest view (the default): every listed video newest first (videos.api.js recentVideos). The phone shows the 15 newest and a wide
 * screen 40, then "Show N older"; a search, a chip or a strip frame shows every match. Returns { html, total, ids }.
 */
export function renderRecent({ videos, selectedId = null, query = '', stage = null, show = null, phone = false, showAll = false, now = Date.now(), tz, views = null } = {}) {
  const searching = String(query).trim() !== '';
  const list = recentVideos(videos, { query, stage, show });
  if (list.length === 0 && !searching && !stage && !show) return firstVideo();
  if (list.length === 0) {
    const none = stage ? fmt(T.filter.none, { stage: frameLabel(stage) }) : fmt(T.chips.none, { chip: T.chips[show] ?? '' });
    return done(searching ? clearSearch(query) : empty({ title: none, body: '', action: { label: T.filter.showAll, href: '#/videos', size: 'sm' } }));
  }
  const plan = recentPlan(list, { phone, showAll, filtered: searching || Boolean(stage) || Boolean(show) });
  const opts = { now, tz, views };
  return done(html`<div class="vlist">${plan.rows.map((v) => rowHtml(v, selectedId, opts))}${moreRecent(plan.hidden)}</div>`, list.length, plan.rows.map((v) => v.id));
}
