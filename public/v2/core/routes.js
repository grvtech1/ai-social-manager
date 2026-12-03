// Pure: no DOM (plan X13). The route table, the v1 -> v2 redirect table (plan 2.4) and the navigation (plan 2.1).
// A row is either legacy (a v1 view runs inside the v2 shell, plan 2.5) or v2 (its own module). Migrating a route is
// changing one row from legacy to v2; rolling it back is changing it back. Adding a page is adding a row (and a NAV item).
import { parseHash, formatHash } from './route-parse.js';
import { STRINGS as S } from '../strings/en.js';
import { BRIDGE_ROWS } from '../features/bridges/bridges.rows.js';

const to = (name, rest = [], params = {}) => ({ name, rest, params });

/** The tabs of the video page in v2 (plan 2.3). A v1 ?tab= survives the move only when it is one of these. */
const VIDEO_TABS = new Set(['checks', 'script', 'takes', 'details']);

// Settings: 6 sections in v2, 13 tabs in the v1 page (the tab keys of public/js/views/setup.js). A section opens at its
// first tab; the other tabs of a section stay reachable through ?tab= while the legacy page draws them. Calendar is not
// a setting any more: it is the Calendar page.
const SECTION_TAB = new Map([['accounts', 'connections'], ['brand', 'creator'], ['voice', 'production'], ['ai', 'ai'], ['rules', 'publishing'], ['system', 'operations']]);
const TAB_SECTION = new Map([
  ['connections', 'accounts'], ['phone', 'accounts'],
  ['creator', 'brand'], ['memory', 'brand'], ['theme', 'brand'],
  ['production', 'voice'],
  ['ai', 'ai'], ['secrets', 'ai'],
  ['publishing', 'rules'], ['comment-dm', 'rules'],
  ['operations', 'system'], ['advanced', 'system'], // R4-V2 F2: advanced = backup and Kaggle (src/ops/health.js links), a System thing
]);

// R4-V2 F2: every query key but `tab` rides along (the server's own links add `section`, which setup.js scrolls to).
const without = (params, key) => Object.fromEntries(Object.entries(params).filter(([k]) => k !== key));

function settingsTarget(params) {
  const tab = params.tab;
  const others = without(params, 'tab');
  if (tab === 'calendar') return to('calendar');
  const section = TAB_SECTION.get(tab);
  if (!section) return to('settings', [], others);
  return to('settings', [section], SECTION_TAB.get(section) === tab ? others : { ...others, tab });
}

// v1 hash name -> where it lives now (plan 2.4). A Map: a hash like '#/constructor' must not find an Object method.
const REDIRECTS = new Map([
  ['', () => to('today')],
  ['home', () => to('today')],
  ['overview', () => to('today')],
  ['studio', (p) => to('videos', p.rest.slice(0, 1), VIDEO_TABS.has(p.params.tab) ? { tab: p.params.tab } : {})],
  ['editor', (p) => (p.rest[0] ? to('videos', [p.rest[0], 'edit'], p.params) : to('videos'))],
  ['research', () => to('ideas')],
  ['community', () => to('inbox')],
  ['analytics', (p) => to('stats', [], p.params)],
  ['learning', () => to('stats', [], { tab: 'learning' })],
  ['publishing', () => to('settings', ['accounts'])],
  ['operations', () => to('settings', ['system'])],
  ['setup', (p) => settingsTarget(p.params)],
]);

const named = (name) => (p) => p.name === name;

/**
 * v2 routes, first match wins. `legacy(p)` says which v1 view draws the route until it is rebuilt, and with which
 * arguments (what v1 passed to render(el, rest, params)). `redirect(p)`, when set, sends a malformed address to its
 * proper one. A v2 row is { kind: 'v2', load: () => import('../features/<area>/<area>.route.js') }; the module
 * exports render(viewEl, rest, params) and may return { destroy }.
 */
export const ROUTES = Object.freeze([
  ...BRIDGE_ROWS,
  // Wave 2 (6 Nov): Today, Videos, Ideas, Inbox, Stats, Image posts and Settings are v2 pages. Each row loads its route file on first use.
  { key: 'today', nav: 'today', title: S.titles.today, match: named('today'), kind: 'v2', load: () => import('../features/today/today.route.js') },
  {
    key: 'edit', nav: 'videos', title: S.titles.edit, kind: 'legacy',
    match: (p) => p.name === 'videos' && p.rest.length > 0 && p.rest[1] === 'edit',
    legacy: (p) => ({ view: 'editor', rest: p.rest.slice(0, 1), params: p.params }),
  },
  { key: 'videos', nav: 'videos', title: S.titles.videos, match: named('videos'), kind: 'v2', load: () => import('../features/videos/videos.route.js') },
  { key: 'record', nav: 'videos', title: S.record.title, match: (p) => p.name === 'record' && p.rest.length === 1, kind: 'v2', load: () => import('../features/record/record.route.js') },
  { key: 'ideas', nav: 'ideas', title: S.titles.ideas, match: named('ideas'), kind: 'v2', load: () => import('../features/ideas/ideas.route.js') },
  { key: 'inbox', nav: 'inbox', title: S.titles.inbox, match: named('inbox'), kind: 'v2', load: () => import('../features/inbox/inbox.route.js') },
  { key: 'stats', nav: 'stats', title: S.titles.stats, match: named('stats'), kind: 'v2', load: () => import('../features/stats/stats.route.js') },
  // v6 (5 Nov): Calendar, Automations and Media are pages of their own. Until they are built they show the closest v1 page.
  { key: 'calendar', nav: 'calendar', title: S.titles.calendar, match: named('calendar'), kind: 'v2', load: () => import('../features/calendar/calendar.route.js') },
  { key: 'automations', nav: 'automations', title: S.titles.automations, match: named('automations'), kind: 'v2', load: () => import('../features/automations/automations.route.js') },
  // Media library is a sub-tab inside Videos (read-only, later): the Videos tab stays current; the Videos page stands in.
  { key: 'media', nav: 'videos', title: S.titles.media, match: named('media'), kind: 'legacy', legacy: () => ({ view: 'studio', rest: [], params: {} }) },
  { key: 'posts', nav: 'posts', title: S.titles.posts, match: named('posts'), kind: 'v2', load: () => import('../features/posts/posts.route.js') },
  // An unknown section goes to #/settings. The route file reads the section (rest[0]) and ?tab= itself; a section it does not draw yet shows the v1 page at that tab.
  {
    key: 'settings', nav: 'settings', title: S.titles.settings, match: named('settings'), kind: 'v2',
    redirect: (p) => (p.rest.length && !SECTION_TAB.has(p.rest[0]) ? to('settings') : null),
    load: () => import('../features/settings/settings.route.js'),
  },
  // Phase 1: AI-andar-se Series page (read-only). rest[0] = episode id for the detail view.
  { key: 'series', nav: 'series', title: S.titles.series, match: named('series'), kind: 'v2', load: () => import('../features/series/series.route.js') },
  // New video: standalone 3D reel engine page (#/make/3d).
  { key: 'make-3d', nav: 'videos', title: S.titles.make3d, match: (p) => p.name === 'make' && p.rest.length === 1 && p.rest[0] === '3d', kind: 'v2', load: () => import('../features/make-3d/make-3d.route.js') },
]);

/**
 * The navigation (plan 2.1 merged with the v6 design). One table feeds the top tab bar, the phone bottom bar, the More sheet and the gear.
 *   tab   : null = not a tab; otherwise the extra class that decides at which width the tab shows
 *           ('' = always, 't-cal' = from 1024 px, 't-x' = from 1280 px; narrower screens reach the rest through More)
 *   phone : 'bar' = an item of the phone bottom bar; 'more' = inside the More sheet
 *   gear  : the Settings gear at the end of the tab bar
 * Labels come from STRINGS.nav[key].
 */
// Series nav item: shown only when risoReels is on (use makeNav(risoEnabled) to include it).
const SERIES_NAV_ITEM = Object.freeze({ key: 'series', hash: '#/series', icon: 'film', tab: 't-x', phone: 'more' });

export const NAV = Object.freeze([
  { key: 'today', hash: '#/today', icon: 'today', tab: '', phone: 'bar' },
  { key: 'videos', hash: '#/videos', icon: 'film', tab: '', phone: 'bar' },
  { key: 'ideas', hash: '#/ideas', icon: 'bulb', tab: '', phone: 'bar' },
  { key: 'inbox', hash: '#/inbox', icon: 'inbox', tab: '', phone: 'bar' },
  { key: 'calendar', hash: '#/calendar', icon: 'cal', tab: 't-cal', phone: 'more' },
  { key: 'posts', hash: '#/posts', icon: 'image', tab: 't-x', phone: 'more' },
  { key: 'stats', hash: '#/stats', icon: 'chart', tab: 't-x', phone: 'more' },
  { key: 'automations', hash: '#/automations', icon: 'bolt', tab: 't-x', phone: 'more' },
  // Series is inserted here by makeNav(true); absent by default (#/series still opens the page via ROUTES)
  { key: 'settings', hash: '#/settings', icon: 'gear', tab: null, phone: 'more', gear: true },
]);

/** Returns NAV extended with the Series item when risoEnabled is true. Use this in place of NAV when you have the setting. */
export const makeNav = (risoEnabled = false) => {
  if (!risoEnabled) return NAV;
  const gearIdx = NAV.findIndex((n) => n.gear);
  return Object.freeze([...NAV.slice(0, gearIdx), SERIES_NAV_ITEM, ...NAV.slice(gearIdx)]);
};

/**
 * Where an address leads. One of
 *   { type: 'ignore' }                  not a route (a plain fragment such as the skip link)
 *   { type: 'redirect', hash }          an old or unknown address: go to `hash` instead
 *   { type: 'route', key, nav, title, path, kind, view | load, rest, params }
 * `rest` and `params` are what the page module receives: for a legacy view, what v1 gave it; for a v2 module, the parts of the v2 address.
 */
export function resolveHash(hash) {
  const p = parseHash(hash);
  if (!p) return { type: 'ignore' };
  const old = REDIRECTS.get(p.name);
  if (old) return { type: 'redirect', hash: formatHash(old(p)) };
  const row = ROUTES.find((r) => r.match(p));
  if (!row) return { type: 'redirect', hash: formatHash(to('today')) };
  const fixed = row.redirect?.(p);
  if (fixed) return { type: 'redirect', hash: formatHash(fixed) };
  const args = row.kind === 'legacy' ? row.legacy(p) : { rest: p.rest, params: p.params };
  return {
    type: 'route',
    key: row.key,
    nav: row.nav,
    title: row.title,
    path: formatHash({ name: p.name, rest: p.rest }),
    kind: row.kind,
    ...(row.kind === 'legacy' ? { view: args.view } : { load: row.load }),
    rest: args.rest,
    params: args.params,
  };
}
