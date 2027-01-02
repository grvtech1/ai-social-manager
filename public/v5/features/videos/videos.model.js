// App v5 My videos: every video under exactly one of five tabs, with the honest words of its chip and its one next action.
// The stages are the shared status model's; only the split into tabs is this screen's own. Pure and immutable: no DOM, no network.
import { failures, makingJobs, stage as stageOf } from '../../../v2/shared/status-model.js';
import { columnOf, linkOf } from '../home/board.model.js';
import { doingOf } from '../home/side.model.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home } from '../../strings/en.home.js';
import { EDIT_WAITS } from '../../strings/en.edit-waits.js';
import { ASIDE } from '../../strings/en.aside.js';

const V = STRINGS.videos;
const PLATFORM_NAME = STRINGS.post.platform;

export const PAGE = 24; // rows at first, and what Show more adds
export const TAB_KEYS = Object.freeze(['needs', 'drafts', 'making', 'ready', 'posted']);

const TAB_OF_COLUMN = Object.freeze({ scripts: 'drafts', making: 'making', ready: 'ready', posted: 'posted' });
const POST_WORDS = Object.freeze({ check: [V.note.postCheck, V.action.postCheck], open: [V.note.postHeld, V.action.postFix] });
const PLANNED = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading']);
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const PLAN_DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); // the date as written
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

const inWords = (format, at) => (Number.isNaN(Date.parse(at)) ? '' : format.format(new Date(at)));

/** '' when one of the jobs runs now, else why they do not: 'queued' or 'paused'. */
function waitOf(jobs, workerPaused) {
  if (jobs.some((j) => j.status === 'running')) return '';
  return jobs.some((j) => j.status === 'queued') && !workerPaused ? 'queued' : 'paused';
}

/** A post only he can fix: the Post screen has the button. */
function postPlace(failure) {
  const [note, action] = POST_WORDS[failure.fix] ?? [V.note.postFailed, V.action.postFix];
  // notOut: it really did not go out (a post that only has to be looked at is not said to have failed).
  return { tab: 'needs', tone: 'bad', to: 'post', note: fmt(note, { platform: PLATFORM_NAME[failure.platform] ?? V.aPost }), action, notOut: !POST_WORDS[failure.fix] };
}

const scriptJobs = (video) => video.jobs.filter((j) => j.type === 'content.script');

const DRAFT = Object.freeze(['idea', 'record']);
// The server's words on a video whose script job gave up (src/content/script-failure.js).
const NOT_WRITTEN = 'Script not written: ';

/** What makes the video now: its own jobs, and the cloud batch it is in. A draft waits for nobody while the app works on it, whatever the work is (Home names it too). */
function makersOf(video) {
  const jobs = DRAFT.includes(stageOf(video)) && !video.planWaits ? video.jobs.filter(doingOf) : makingJobs(video);
  return [...jobs, ...(video.cloudRender ? [{ type: 'content.render', status: video.cloudRender }] : [])];
}

/** The shared stage, except where work on the video says more: a failed one whose script is written again, and one a cloud batch makes. */
function stageNow(video, makers) {
  const stage = stageOf(video);
  if (stage === 'editing' && scriptJobs(video).length) return 'writing';
  return makers.length && [...DRAFT, 'review'].includes(stage) ? 'editing' : stage;
}

function draftPlace(video, stage, workerPaused) {
  if (stage === 'writing') return { note: V.note[waitOf(scriptJobs(video), workerPaused) || stage] };
  if (video.reason?.startsWith(NOT_WRITTEN) && !scriptJobs(video).length) return { tone: 'bad', note: video.reason.replace(' Press Try again.', ''), says: true, again: true };
  if (video.state === 'rejected') return { tone: 'warn', note: V.note.rejected };
  if (video.state === 'expired') return { note: V.note.expired, action: V.action[video.versionId ? 'script' : 'idea'] };
  return {};
}

/** { tab, note, tone, to, action } of one video. */
function placeOf(video, workerPaused) {
  const jobs = makersOf(video);
  const stage = stageNow(video, jobs);
  const to = linkOf(video, columnOf(stage));
  const tap = failures(video).find((f) => f.oneTap);
  if (tap && tap.source !== 'render') return postPlace(tap);
  if (tap && stage === 'editing' && !jobs.length) return { tab: 'needs', tone: 'bad', to, note: V.note.stopped, action: V.action.stopped };
  if (stage === 'review') return { tab: 'needs', tone: 'warn', to, action: V.action.review, ...(video.editWaits ? { note: video.soundWaits ? EDIT_WAITS.chipSound : EDIT_WAITS.chip, says: true } : { note: V.note.review }) }; // says: also a quiet row shows it
  if (video.planWaits && columnOf(stage) === 'scripts' && !jobs.length) return { tab: 'needs', tone: 'warn', to: 'plan', note: V.note.planWaits, action: V.action.planWaits };
  const base = { tab: TAB_OF_COLUMN[columnOf(stage)], tone: '', to, note: V.note[stage], action: V.action[stage] ?? V.action[to] };
  if (base.tab === 'drafts') return { ...base, ...draftPlace(video, stage, workerPaused) };
  if (base.tab === 'making') {
    const wait = waitOf(jobs, workerPaused);
    return { ...base, tone: wait ? '' : 'run', note: V.note[wait] ?? home.working[doingOf(jobs.find((j) => j.status === 'running'))] };
  }
  return stage === 'ready' ? { ...base, tone: 'ok' } : base;
}

/** Where a video's row leads and what it says (the top bar's search asks here, so both open the same screen). */
export function rowFacts(video) {
  const { to, note = '' } = placeOf(video, false);
  return Object.freeze({ href: to ? `#/${to}/${encodeURIComponent(video.id)}` : '#/videos', note });
}

/** The tab a video is under: Home asks here what "needs you" means, so the two screens can only agree. */
export const tabOf = (video) => placeOf(video, false).tab;

/** The post a failure is about ('check': the one that waits for his look); undefined for a video that could not be made. */
export const failingPost = (video, failure) => video.posts.find((p) => p.platform === failure.platform && (failure.fix !== 'check' || p.manualCheck));

/** When the video last changed, or a post only he can fix did when that came later. */
const changedAt = (video) => failures(video).filter((f) => f.oneTap).map((f) => failingPost(video, f)?.updatedAt ?? '').reduce((a, b) => (a > b ? a : b), video.updatedAt);

/** The newest first, here and on Home: what stopped weeks ago must not stand above the film that came in last night. */
export const lastChangedFirst = (videos) => videos.map((v) => ({ v, at: changedAt(v) })).sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0)).map((x) => x.v);

/** The day a row shows: when it was posted ('' when no post row says), when it goes out, else when it last changed. */
function whenOf(video, tab) {
  const published = video.posts.filter((p) => p.state === 'published').map((p) => p.publishedAt).filter(Boolean);
  if (tab === 'posted') return published.reduce((a, b) => (a > b ? a : b), '');
  const planned = video.posts.filter((p) => PLANNED.has(p.state)).map((p) => p.scheduledAt).filter(Boolean);
  if (tab === 'ready' && planned.length) return planned.reduce((a, b) => (a < b ? a : b));
  return changedAt(video);
}

/** What stands on a piece, in words: its row says it before it is set aside. */
const standsOn = (a) => Object.freeze([a.planned && fmt(ASIDE.planned, { date: inWords(PLAN_DAY, a.planned) }), a.ready && ASIDE.ready, a.recording && ASIDE.recording].filter(Boolean));

function toRow(video, workerPaused) {
  const place = placeOf(video, workerPaused);
  const at = whenOf(video, place.tab);
  const platforms = place.tab === 'posted' ? Object.keys(PLATFORM_NAME).filter((k) => video.posts.some((p) => p.platform === k && p.state === 'published')) : [];
  return Object.freeze({
    ...place, id: video.id, title: video.title, lang: video.lang, coverUrl: video.coverUrl, frameUrl: video.frameUrl, gone: video.filmDeleted, at, date: inWords(DAY, at), platforms: Object.freeze(platforms),
    aside: video.aside?.canSetAside ? standsOn(video.aside) : null, // null: no "Set aside" on this row
    planned: video.aside?.planned ?? null, // the plan date as shown: "Set aside" sends it back
    again: place.again === true, // its script was not written: "Try again" on the row
    old: video.aside?.old === true,
  });
}

/** Posted: one group for each month, latest first. Any other tab: one group with no heading. */
function groupsOf(rows, tab) {
  if (tab !== 'posted') return Object.freeze([Object.freeze({ label: '', rows: Object.freeze(rows) })]);
  const months = Map.groupBy(rows, (r) => inWords(MONTH, r.at) || V.earlier);
  return Object.freeze([...months].map(([label, list]) => Object.freeze({ label, rows: Object.freeze(list) })));
}

/** The tab to show: the chosen one (while searching only when it has a match), else the first tab with a video. */
function tabToShow(tabs, chosen, searching) {
  const mine = tabs.find((t) => t.key === chosen);
  if (mine && (mine.count || !searching)) return mine.key;
  return (tabs.find((t) => t.count) ?? tabs[0]).key;
}

/**
 * Video[] -> { total, searching, tab, tabs: [{ key, label, count }], groups: [{ label, rows }], count, hidden, old, aside }. `tab` = the
 * one he chose; `search` keeps the videos whose title holds it (any case), in every tab; `shown` = how many rows of the tab are drawn.
 * old: the rows "Set aside N old ones" lists; aside: what he set aside (aside = the videos of snapshot.aside), latest first.
 */
/** The plan dates the page showed for these rows: sent with "Set aside", so an old tab cannot put away a planned video. */
export function shownPlans(page, ids) {
  const planned = new Map([...page.groups.flatMap((g) => g.rows), ...page.old].map((r) => [r.id, r.planned]));
  return Object.fromEntries(ids.filter((id) => planned.get(id)).map((id) => [id, planned.get(id)]));
}

/**
 * Where the keyboard goes once a row has left the list (id; null: many left) or come back: data-focus names, the first
 * one on the page wins. 'away' is the closed place.
 */
export function focusAfter(page, id, back = false) {
  if (back) return [`aside-${id}`, 'away'];
  const ids = page.groups.flatMap((g) => g.rows).map((r) => r.id);
  const at = ids.indexOf(id);
  const near = at < 0 ? [] : [...ids.slice(at + 1, at + 4), ...ids.slice(Math.max(0, at - 3), at).reverse()];
  return [...near.map((other) => `aside-${other}`), 'away'];
}

export function videosPage(videos = [], { tab = '', search = '', shown = PAGE, workerPaused = false, aside = [] } = {}) {
  const q = String(search ?? '').trim().toLowerCase();
  const matches = (v) => !q || v.title.toLowerCase().includes(q);
  const found = videos.filter((v) => stageOf(v) !== null && matches(v));
  const away = aside.filter(matches).toSorted((a, b) => String(b.aside.at).localeCompare(String(a.aside.at)));
  const rows = lastChangedFirst(found).map((v) => toRow(v, workerPaused));
  const tabs = Object.freeze(TAB_KEYS.map((key) => Object.freeze({ key, label: V.tab[key], count: rows.filter((r) => r.tab === key).length })));
  const open = tabToShow(tabs, tab, q !== '');
  const mine = rows.filter((r) => r.tab === open);
  const sorted = open === 'posted' ? mine.toSorted((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)) : mine; // Posted goes by the day it was posted
  return Object.freeze({
    old: Object.freeze(q ? [] : rows.filter((r) => r.old)), aside: Object.freeze(away.map((v) => Object.freeze({ id: v.id, title: v.title, lang: v.lang, href: rowFacts(v).href, date: inWords(DAY, v.updatedAt) }))),
    total: rows.length, needs: tabs.find((t) => t.key === 'needs').count, notOut: rows.filter((r) => r.notOut).length, searching: q !== '', tab: open, tabs, count: mine.length, hidden: Math.max(0, mine.length - shown), groups: groupsOf(sorted.slice(0, shown), open),
  });
}
