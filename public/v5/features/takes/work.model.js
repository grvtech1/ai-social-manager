// The work running on a video's takes, from GET /api/content/:id/takes `jobs` and GET /api/jobs (which has the ids). Only a
// job that waits can be stopped: the app cannot stop one that has started. Pure.
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { aiReader } from '../../core/send-truth.model.js';
import { goesLines, startsLater } from '../edit/edit.upload.model.js';

const KINDS = Object.freeze(['from_recording', 'transcribe', 'plan', 'join', 'face']);
const ACTIVE = new Set(['queued', 'running', 'paused']);
const HEARS = new Set(['from_recording', 'transcribe']);
const TIME = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

/** This video's takes jobs that are waiting or running, running first. */
export function activeJobs(answer, jobs, contentId) {
  const listed = (jobs ?? [])
    .filter((j) => String(j.type).startsWith('takes.') && ACTIVE.has(j.status) && (contentId === null || j.payload?.contentId === contentId))
    .map((j) => ({ kind: j.type.slice(6), status: j.status, id: j.id, payload: j.payload ?? {} }));
  // A kind the list does not have (it could not be read) still counts, from the takes answer itself.
  const known = KINDS.filter((kind) => ACTIVE.has(answer.jobs?.[kind]?.status) && !listed.some((j) => j.kind === kind))
    .map((kind) => ({ kind, status: answer.jobs[kind].status, id: answer.jobs[kind].id ?? null, payload: {} }));
  return [...listed, ...known].sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'));
}

/** The job that is listening to this take now (or will): null when none. */
export const hearingOf = (active, take) => active.find((j) => {
  if (!HEARS.has(j.kind)) return false;
  if (Array.isArray(j.payload.only)) return j.payload.only.includes(take.id);
  return !take.transcript || Boolean(j.payload.again?.includes(take.id));
}) ?? null;

const goes = ({ kaggle, reader }) => goesLines({ kaggle, reader: aiReader(reader) });
/** Said before he presses: where the sound goes, who reads the words, and how to change that. */
export const whereText = (answer) => goes(answer).join(' ');
/** The same about work that is asked already: nothing about changing it. */
const whereNow = (answer) => goes(answer).filter((line) => line !== TRUTH.fresh.change).join(' ');

/** The one line about what is running: { text, note, where, stop: job id | null, start: he may start it now, running } or null. */
export function workLine(answer, active) {
  const job = active[0];
  if (!job) return null;
  const startsAt = answer.jobs?.transcribe?.startsAt;
  const what = TAKES.work[job.kind] ?? TAKES.work.transcribe;
  const where = HEARS.has(job.kind) ? whereNow(answer) : TAKES.onLaptop;
  if (job.status === 'running') return { text: fmt(TAKES.workNow, { what }), note: TAKES.workNoStop, where, stop: null, running: true };
  // These two cannot be asked for again from this screen, so a waiting one is not stopped here either.
  if (job.kind === 'from_recording' || job.payload.editorVersionId) return { text: fmt(TAKES.workWaits, { what }), note: TAKES.workKeeps, where, stop: null, running: false };
  const auto = job.kind === 'transcribe' && startsAt;
  return { text: auto ? fmt(TAKES.workAuto, { time: TIME.format(new Date(startsAt)) }) : fmt(TAKES.workWaits, { what }), note: '', where, stop: job.id, start: Boolean(auto) && startsLater(answer.jobs.transcribe), running: false };
}

export const failedLines = (answer, active) => KINDS
  .filter((kind) => answer.jobs?.[kind]?.status === 'failed' && !active.some((j) => j.kind === kind))
  .map((kind) => fmt(TAKES.workFailed, { what: TAKES.work[kind], why: answer.jobs[kind].error ?? '' }));
