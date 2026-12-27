// App v5: what the top bar's search shows (row 1.5). At most 8 lines out of screens, settings, automatic jobs, videos, picture posts
// and files. Pure: what was read is passed in; no DOM, no network. A line is { kind, label, sub, href, score, search? }.
import { fmt } from '../strings/en.js';
import { FIND as T, SCREEN_WORDS, JOBS, JOB_WAYS } from '../strings/en.find-all.js';
import { brief as BRIEF } from '../strings/en.brief.js';

export const MAX_LINES = 8;

const plain = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** How well a name fits the typed words: every word has to be in it. 100 the name itself, then its start, word starts, inside a word; 0 = not. */
export function rank(name, query) {
  const text = plain(name);
  const whole = plain(query);
  if (!text || !whole) return 0;
  if (text === whole) return 100;
  if (text.startsWith(whole)) return 80;
  const words = whole.split(' ');
  if (words.every((w) => ` ${text}`.includes(` ${w}`))) return 60;
  return words.every((w) => w.length > 2 && text.includes(w)) ? 40 : 0;
}

export const isKeysWord = (query) => /^(keys|shortcuts|keyboard|keyboard shortcuts)$/.test(plain(query));

const line = (kind, label, href, score, sub = '', more = {}) => Object.freeze({ kind, label, href, score, sub, ...more });
const best = (lines) => lines.filter((l) => l.score > 0).toSorted((a, b) => b.score - a.score);

/** The screens he can open without choosing a video first, from the route table. nameOf = a route name -> what it is called. */
export function screenLines(query, routes, nameOf) {
  return best(Object.keys(routes).filter((name) => !routes[name].video).map((name) => {
    const score = rank(nameOf(name), query) || (rank(SCREEN_WORDS[name] ?? '', query) ? 50 : 0);
    return line('screen', nameOf(name), `#/${name}`, score);
  }));
}

/** Today's brief opens in its own sheet (ui/brief.sheet.js), not on a screen. */
export function briefLines(query) {
  return best([line('brief', BRIEF.name, '#brief', rank(BRIEF.name, query))]);
}

// Where each automatic job is switched or started. `field` is a setting; the others are places of the Settings screen.
const JOB_PLACES = Object.freeze({
  research: ['button', '#/settings/operations?field=run'],
  scripts: ['switch', { field: 'production.autoDraftDaysAhead' }],
  imageposts: ['slip', '#/pictures?daily=1'], // the folded slip under the list (pictures.route.js opens it)
  brief: ['pause', '#/settings/safety'],
  comments: ['switch', { field: 'community.fetchComments' }],
  dm: ['switch', { field: 'community.keywordDm.enabled' }],
  numbers: ['pause', '#/settings/safety'],
  experiments: ['button', '#/settings/operations?field=run'],
  report: ['button', '#/settings/operations?field=run'],
  bundle: ['switch', { field: 'export.weeklyBundle' }],
  accounts: ['button', '#/settings/operations?field=run'],
  backup: ['button', '#/settings/operations?field=backups'],
  publish: ['pause', '#/settings/safety'],
});

/** The automatic jobs by their names. fieldHref = the Settings screen's own address of a setting (missing until it has loaded). */
export function jobLines(query, fieldHref) {
  return best(Object.entries(JOB_PLACES).map(([id, [way, to]]) => {
    const href = typeof to === 'string' ? to : fieldHref?.(to.field);
    return line('job', JOBS[id], href, href ? rank(JOBS[id], query) : 0, JOB_WAYS[way]);
  }));
}

/** found = the Settings search's own answer, best first: [{ label, place, href, waits }] (waits: the sentence for a hidden setting, or ''). */
export function settingLines(query, found = []) {
  // It also matches other words for the same thing and the help text: those count, a little less than a name. Its own order decides a tie.
  return best(found.map((e, i) => line('setting', e.label, e.href, Math.max(rank(e.label, query), 30) - i / 1000, e.waits || fmt(T.inPlace, { place: e.place }))));
}

/** videos = [{ id, title, href, note }]; a video whose row opens no screen of its own leads to My videos, filtered to its title. */
export function videoLines(query, videos = []) {
  return best(videos.map((v) => line('video', v.title || T.untitled, v.href, rank(v.title, query), v.note ?? '', {
    ...(v.href === '#/videos' ? { search: v.title } : {}), ...('coverUrl' in v ? { video: v } : {}),
  })));
}

export function pictureLines(query, posts = []) {
  return best(posts.map((p) => line('picture', p.title || T.untitled, `#/pictures/${encodeURIComponent(p.id)}`, rank(p.title, query))));
}

/** files = [{ name, group }] as the app's own file search answered: it also finds a file by the words said in it. */
export function fileLines(query, files = []) {
  return best(files.map((f) => {
    const byName = rank(f.name, query);
    const at = new URLSearchParams({ kind: f.group, ...(f.name ? { q: f.name.slice(0, 80) } : { q: String(query).trim() }) });
    return line('file', f.name || T.noName, `#/files?${at}`, byName || 20, byName ? '' : T.spoken);
  }));
}

/**
 * The lines to show: every kind that has a match keeps its best one, the other places go to the best of the rest. In the order of how
 * well they fit. Two lines of one kind that lead to the same place are one, and a setting that only repeats an automatic job's place
 * gives way to the job (the jobs themselves all stay: several are started from one card).
 */
export function pickLines(lists, max = MAX_LINES) {
  const every = lists.flat().toSorted((a, b) => b.score - a.score);
  const jobPlaces = new Set(every.filter((l) => l.kind === 'job').map((l) => l.href));
  const seen = new Set();
  const once = (l) => !seen.has(l.href) && seen.add(l.href);
  const all = every.filter((l) => l.kind === 'job' || (!(l.kind === 'setting' && jobPlaces.has(l.href)) && once(l)));
  const kinds = new Set();
  const first = all.filter((l) => !kinds.has(l.kind) && kinds.add(l.kind)).slice(0, max);
  const chosen = new Set([...first, ...all.filter((l) => !first.includes(l)).slice(0, max - first.length)]);
  return Object.freeze(all.filter((l) => chosen.has(l)));
}

/** read = what has been read so far: { videos, pictures, files, settings, fieldHref }. A part that has not arrived is just not there yet. */
export function findLines(query, read, { routes, nameOf }) {
  if (!plain(query)) return Object.freeze([]);
  const picked = pickLines([
    screenLines(query, routes, nameOf),
    briefLines(query),
    jobLines(query, read.fieldHref),
    videoLines(query, read.videos ?? []),
    pictureLines(query, read.pictures ?? []),
    fileLines(query, read.files ?? []),
    settingLines(query, read.settings ?? []),
  ]);
  // More videos carry the word than the list shows: the last line leads to all of them.
  const matched = (read.videos ?? []).filter((v) => rank(v.title, query)).length;
  if (matched <= picked.filter((l) => l.kind === 'video').length) return picked;
  const word = String(query).trim();
  return Object.freeze([...picked, line('all', fmt(T.all, { query: word, n: matched }), '#/videos?found=all', 0, '', { search: word })]);
}
