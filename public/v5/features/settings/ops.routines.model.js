// App v5 (UI3 E1): the two routines he can start by hand on Settings > Operations, the pure side. "Write the scripts of my plan now" starts the app's own
// daily job (planning.autodraft); "Make this week's folder now" its weekly one (export.weekly_bundle). What the app reported is read into small frozen
// copies; the numbers of the question are counted by the same rules as the job's own (src/jobs/handlers.js, src/publishing/bundle.js), so the question says
// what will happen; what is said afterwards comes from the job's result, never from the press. Pure: no DOM, no network, no timers.
import { opsRoutines as R } from '../../strings/en.ops-routines.js';
import { clip, countOf, fill, isObject, isoOf, plainLine, plural } from './ops.text.model.js';
import { linksOutcome, readLinks } from './ops.links.model.js';

export { linksOutcome };
const W = R.scripts;
const F = R.week;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayOf = (v) => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
/** 'Sun 28 Dec' for a day written YYYY-MM-DD; '' for anything else. */
export const dayName = (date) => (dayOf(date) ? dayFormat.format(new Date(`${date}T12:00:00Z`)).replace(',', '') : '');
export const rangeOf = (from, to) => fill(F.range, { from: dayName(from), to: dayName(to) });
export const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The day of `now` where he posts (the time zone of the settings). */
export const todayIn = (now, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const post = (path, body) => Object.freeze({ method: 'POST', path, ...(body === undefined ? {} : { body: Object.freeze(body) }) });

// ---------- is it going already? ----------
const JOB_OF = new Map([['scripts', 'planning.autodraft'], ['week', 'export.weekly_bundle']]);
const OPEN = new Set(['queued', 'running', 'paused']);
const ENDED = new Set(['succeeded', 'failed', 'cancelled']);
export const isOpen = (phase) => OPEN.has(phase);
/**
 * True while the routine of a card waits or runs, whoever started it. It is not started a second time then: a second folder job would empty the list of links
 * again. `follow` = the job that was started here, read by itself: when it has ended, its row in the list is only older.
 */
export const isGoing = (part, jobs, follow = null) => Boolean(jobs?.rows.some((r) => r.type === JOB_OF.get(part) && isOpen(r.phase) && !(r.id === follow?.id && ENDED.has(follow.phase))));

// ---------- the scripts of the plan ----------
/** The days the job looks at: today and the days ahead that are set, or null when the settings do not say. */
export function planDays(settings, now = new Date()) {
  const ahead = countOf(settings?.production?.autoDraftDaysAhead);
  const zone = settings?.publishing?.timezone;
  if (ahead === null || typeof zone !== 'string') return null;
  const from = todayIn(now, zone);
  return Object.freeze({ from, to: addDays(from, ahead), days: ahead + 1 });
}

/** The settings, the plan of those days and the videos that wait for his recording -> what the job would do now, or null when one of them is damaged. */
export function readScripts({ settings, slots, scripted, days }) {
  const limit = countOf(settings?.production?.maxWaitingScripts);
  if (limit === null || !days || !Array.isArray(slots) || !Array.isArray(scripted)) return null;
  const topics = slots.filter((s) => isObject(s) && !s.content_id && s.topic_id && s.status === 'planned').map((s) => Object.freeze({ day: dayName(s.date), title: clip(s.title, 90) || R.noName }));
  const waiting = scripted.length;
  return Object.freeze({ days: days.days, byItself: days.days > 1, topics: Object.freeze(topics), waiting, limit, starts: Math.min(topics.length, Math.max(0, limit - waiting)) });
}

const topicsLine = (s) => plural(s.days, W.days, { topics: plural(s.topics.length, W.topics) });
const waitsLine = (s) => fill(s.waiting === 0 ? W.waits.none : W.waits[s.waiting === 1 ? 'one' : 'other'], { n: s.waiting, limit: s.limit });

/** Why nothing would start now, in the order the job itself looks: { why, text } or null when at least one script starts. */
export function scriptsBlocked(s) {
  if (s.limit === 0) return Object.freeze({ why: 'off', text: W.why.off });
  if (s.waiting >= s.limit) return Object.freeze({ why: 'enough', text: plural(s.waiting, W.why.enough, { limit: s.limit }) });
  return s.topics.length ? null : Object.freeze({ why: 'none', text: W.why.none });
}

/** "The next 3 days … have 2 topics without a video. 1 script is written now: 2 already wait …, and you allow 3." */
export const scriptsNumbers = (s) => `${topicsLine(s)} ${plural(s.starts, W.starts)}: ${waitsLine(s)}.`;
export const scriptsLine = (s) => topicsLine(s);

/** The question before the scripts: the number first, then what follows a script and what it uses. */
export function scriptsPlan(data) {
  const s = data?.scripts;
  if (!s?.starts || !data.jobs || isGoing('scripts', data.jobs)) return null; // no list of jobs = nobody knows whether it runs already
  const where = data.cloud?.cloudOn === true ? W.ask.cloud : data.cloud?.cloudOn === false ? W.ask.laptop : W.ask.either;
  return {
    part: 'scripts', title: plural(s.starts, W.ask.title), scope: scriptsNumbers(s), effect: [W.ask.sent, W.ask.after, where, W.ask.never].join(' '),
    confirmLabel: plural(s.starts, W.ask.confirm), cancelLabel: R.keep, danger: false, request: post('/api/jobs/run/planning.autodraft'), reread: Object.freeze([]),
  };
}

// ---------- the folder of the week ----------
// Why a video did not get into the folder: the app's own reasons (src/publishing/export.js, src/content/store.js), said as what he can do about it.
const LEFT_OUT = Object.freeze([
  [/only approved content|no active approval/i, F.why.noOk],
  [/cover was changed/i, F.why.cover],
  [/quality requirements/i, F.why.checks],
  [/file is missing/i, F.why.file],
  [/no longer matches|does not match|changed (on disk|while)/i, F.why.changed],
  [/ENOSPC|no space left/i, F.why.disk],
]);
const SYSTEM_ERROR = /: (?=E[A-Z]{3,}: )/; // an error of Windows has a ": " of its own, so the title ends before it
/** "A title: a reason of the app" -> { title, why }, or null for anything else. */
function leftOutOf(raw) {
  if (typeof raw !== 'string') return null;
  const cut = SYSTEM_ERROR.exec(raw)?.index ?? raw.lastIndexOf(': ');
  const title = plainLine(cut > 0 ? raw.slice(0, cut) : raw);
  return title ? Object.freeze({ title, why: LEFT_OUT.find(([re]) => re.test(raw.slice(cut + 1)))?.[1] ?? F.why.other }) : null;
}

function folderOf(row) {
  const d = isObject(row?.data) ? row.data : null;
  const start = dayOf(row?.period_start);
  const end = dayOf(row?.period_end);
  const dir = clip(d?.dir, 300);
  if (!start || !end || !dir) return null;
  const problems = (Array.isArray(d.problems) ? d.problems : []).slice(0, 20).map(leftOutOf).filter(Boolean);
  return Object.freeze({ start, end, dir, videos: countOf(d.videos), spare: countOf(d.spare) ?? 0, problems: Object.freeze(problems), made: isoOf(row.created_at) });
}

/** The settings, the folders made so far (newest first) and the videos with his OK -> what the card shows, or null when one of them is damaged. */
export function readWeek({ settings, bundles, approved }, now = new Date()) {
  const zone = settings?.publishing?.timezone;
  const saved = settings?.export;
  if (typeof zone !== 'string' || !isObject(saved) || !Array.isArray(bundles) || !Array.isArray(approved)) return null;
  const start = addDays(todayIn(now, zone), 1);
  const all = bundles.map(folderOf).filter(Boolean);
  const folders = all.filter((f, i) => all.findIndex((other) => other.dir === f.dir) === i); // made twice on one day is one folder: its newest making counts
  const auto = saved.weeklyBundle === true && Object.hasOwn(F.days, saved.weeklyBundleDay) ? Object.freeze({ day: F.days[saved.weeklyBundleDay], time: clip(saved.weeklyBundleTime, 5) }) : null;
  return Object.freeze({
    start, end: addDays(start, 6), ready: approved.filter((c) => isObject(c) && c.approvalId && !c.sample).length,
    again: folders.some((f) => f.start === start), folders: Object.freeze(folders), auto,
  });
}

export function weekPlan(data) {
  const w = data?.week;
  if (!w?.ready || !data.jobs || isGoing('week', data.jobs)) return null;
  return {
    part: 'week', title: fill(F.ask.title, { range: rangeOf(w.start, w.end) }), scope: plural(w.ready, F.ask.scope), effect: w.again ? `${F.ask.effect} ${F.ask.again}` : F.ask.effect,
    confirmLabel: F.ask.confirm, cancelLabel: R.keep, danger: false, request: post('/api/bundles/weekly'), reread: Object.freeze([]),
  };
}

/** The links of a file he chose, as they were shown, with the question that comes first, or null when there is none. */
export function linksPlan(text) {
  const read = readLinks(text);
  return read.ok && read.links
    ? { part: 'links', title: plural(read.links, F.links.ask), scope: plural(read.links, F.links.scope), effect: F.links.note, confirmLabel: plural(read.links, F.links.send), cancelLabel: R.keep, danger: false, lines: read.lines, request: post('/api/bundles/posted-urls', { csv: text }), reread: Object.freeze(['week']) } : null;
}

// ---------- what the job said ----------
const say = (tone, text, more = {}) => Object.freeze({ tone, text, ...more });
const quoted = (titles) => titles.map((t) => `“${t}”`).join(', ');

/** Words for a job that has not (well) ended, or null when it succeeded. */
function unfinished(follow, failedWords) {
  if (follow.phase === 'succeeded') return null;
  if (follow.phase === 'failed') return say('error', `${failedWords} ${follow.problem ?? ''}`.trim());
  if (follow.phase === 'cancelled') return say('info', R.cancelled);
  return say('info', follow.phase === 'queued' || follow.phase === 'paused' ? R.notYet : R.still);
}

/** After the scripts: the titles that were started, or which of the reasons stopped it. `now` = the numbers as they are read again. */
export function scriptsOutcome(follow, now = null) {
  if (!follow) return null;
  const open = unfinished(follow, W.said.failed);
  if (open) return open;
  const { started, waiting, limit } = isObject(follow.result) ? follow.result : {};
  if (!Array.isArray(started) || countOf(waiting) === null || countOf(limit) === null) return say('info', R.unclear);
  const titles = started.map((t) => clip(t, 90) || R.noName);
  if (titles.length) return say('ok', fill(W.said.started, { list: quoted(titles) }), { why: 'started' });
  const blocked = scriptsBlocked({ limit, waiting, topics: now?.topics ?? [] });
  return blocked ? say('info', blocked.text, { why: blocked.why }) : say('info', W.said.none); // topics are there and there was room: each start failed, and the log says why
}

/** After the folder: how many videos are in it. Where it lies, the days and what was left out stand with the folder itself, the first of the list. */
export function weekOutcome(follow) {
  if (!follow) return null;
  const open = unfinished(follow, F.said.failed);
  if (open) return open;
  const videos = countOf(follow.result?.videos);
  if (videos === null) return say('info', R.unclear);
  return videos ? say('ok', plural(videos, F.said.made)) : say('info', F.said.empty);
}
