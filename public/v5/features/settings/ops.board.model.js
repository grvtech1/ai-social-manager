// App v5: Settings > Backups and repairs, the part "What the app is doing". The list of jobs (ops.read.model.js) is laid out as he asks for it: first what did
// not finish and waits for his decision, then what runs, then what waits, then what is over (folded into one line). Newest first in each. Pure: no DOM,
// no network, no timers; the time of now is given.
import { operations as S } from '../../strings/en.operations.js';
import { canRetry, canCancel } from './ops.read.model.js';
import { fill, plural, sinceText, whenText } from './ops.text.model.js';

const DECIDE_DAYS = 7; // older failures are only history
const DECIDE_MAX = 5; // more than this is not a list of decisions any more: the rest stands with the finished work
const DAY_MS = 86_400_000;
const B = S.board;

const timeOf = (iso) => (iso ? Date.parse(iso) : 0);
const newest = (key) => (a, b) => timeOf(b[key]) - timeOf(a[key]);
/** The same work for the same thing: a later try stands for the one before it. */
const sameWork = (a, b) => a.type === b.type && (a.contentId ?? a.target ?? '') === (b.contentId ?? b.target ?? '');
const replaced = (row, rows) => rows.some((o) => o !== row && sameWork(o, row) && timeOf(o.made) > timeOf(row.made) && o.phase !== 'cancelled');
/** Something can be done about it here, or on the page of its video. */
const hasWayOn = (row) => canRetry(row) || canCancel(row) || Boolean(row.contentId);

/** { failed, running, waiting, done }: every job stands in exactly one of them. */
export function boardOf(rows = [], now = Date.now()) {
  const failed = rows.filter((r) => r.phase === 'failed' && now - timeOf(r.changed) < DECIDE_DAYS * DAY_MS && hasWayOn(r) && !replaced(r, rows)).sort(newest('changed')).slice(0, DECIDE_MAX);
  const running = rows.filter((r) => r.phase === 'running').sort(newest('started'));
  const waiting = rows.filter((r) => r.phase === 'queued' || r.phase === 'paused').sort(newest('made'));
  const taken = new Set([...failed, ...running, ...waiting]);
  return Object.freeze({ failed, running, waiting, done: rows.filter((r) => !taken.has(r)).sort(newest('changed')) });
}

/** "1 did not finish. 2 run now. 3 wait." or that nothing goes on. */
export function boardLine(board) {
  const said = ['failed', 'running', 'waiting'].filter((k) => board[k].length).map((k) => plural(board[k].length, B.line[k]));
  return said.length ? said.join(' ') : B.nothing;
}

/** Since when a job is what it is, in words: "Running since 6:20 pm", "Starts at 7:10 pm", "Did not finish, 26 Dec, 6:30 pm". */
export function sinceOf(row, { now, timeZone }) {
  const when = (iso) => sinceText(iso, timeZone, now);
  const say = (words, iso) => (when(iso) ? fill(words, { when: when(iso) }) : '');
  if (row.phase === 'running') return say(B.since.running, row.started ?? row.changed) || S.jobs.phase.running;
  if (row.phase === 'queued' && timeOf(row.runAfter) > now) return say(B.since.starts, row.runAfter);
  if (row.phase === 'queued') return say(B.since.waits, row.made ?? row.changed) || S.jobs.phase.queued;
  if (row.phase === 'paused') return say(B.since.paused, row.changed) || S.jobs.phase.paused;
  return say(B.since[row.phase] ?? B.since.unknown, row.changed) || (S.jobs.phase[row.phase] ?? S.jobs.phase.unknown);
}

/** "Tried 2 of 3 times." once a job has been tried more than once, or has not worked out; '' otherwise. */
export function triesLine(row) {
  const { done, max } = row.tries;
  return done !== null && max !== null && done > 0 && max > 1 && (done > 1 || row.phase === 'failed' || row.problem) ? fill(B.tries, { a: done, b: max }) : '';
}

/** When a job that also runs by itself ran last, from the list of jobs; '' when the list was not read. */
export function lastRun(type, rows, timeZone) {
  if (!rows) return '';
  const last = rows.filter((r) => r.type === type).sort(newest('changed'))[0];
  if (!last) return B.last.none;
  if (last.phase === 'running' || last.phase === 'queued') return B.last[last.phase];
  const when = whenText(last.changed, timeZone) || S.unknown;
  return fill(B.last[last.phase] ?? B.last.other, { when });
}
