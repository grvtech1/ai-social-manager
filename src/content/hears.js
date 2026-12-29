// While files of his are heard (again), the edit the app made is made again with them when that is done. A video started before would be without them, and
// the app would then leave the edit as it is: so the finished video waits (making.js, make-video.js), and Check and Home say for what (content-list.js).
import { getOps, getSettings } from '../core/settings.js';
import { parseJson } from '../core/util.js';
import { LINES_ENGINE } from './story-plan.js';
import { fromAll, isAppsEdit } from './apps-edit.js';
import { hearProgress } from './hear-progress.js';
import { isBeingMade } from './making.js';
import { waitsForFirstEdit } from './recording-package.js';
import { isRecordingOrigin } from './recording-origin.js';
import { currentVersion } from './store.js';
import { isHeard, isLeftOut } from './takes-heard.js';
import { takesOf } from './takes-job.js';

const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const ACTIVE = "('queued', 'running', 'paused')";

/** The files a job listens to: the ones he named, and those without words (`only`: just these). */
function heardBy(db, contentId, { again = [], only = null }) {
  const files = takesOf(db, contentId).filter((t) => (!only || only.includes(t.id)) && (again.includes(t.id) || (!isHeard(t) && !isLeftOut(t))));
  return { names: files.map((t) => t.original_name), again: files.every((t) => again.includes(t.id) || t.meta.notHeard) };
}

/** The sentence for him: what the app listens to, that his edit gets it, and about how long that takes when it is known. own: the edit is his work, so it stays. */
function lineFor(db, job, { names, again }, own = false) {
  const it = names.length === 1 ? 'it' : 'them';
  const [files, more] = [LIST.format(names), again ? ' again' : ''];
  if (job.status === 'paused' || getOps(db).paused.worker === true) return `Background work is paused. The app listens to ${files}${more} when you switch it back on in Settings, under Stop and pause.`;
  const progress = job.status === 'running' ? hearProgress(db, job.id) : null;
  if (progress?.step === 'edit' && !own) return `The app makes your edit again now, with ${files}.`;
  const does = job.status === 'running' ? `The app is listening to ${files}${more}.` : `The app listens to ${files}${more} next.`;
  return own ? `${does} Your own edit stays as it is.` : `${does} Your edit gets ${it} when that is done${progress?.minutes ? `, about ${progress.minutes} min` : ''}.`;
}

/** The sentence, or null: nothing is heard for this edit, or it is his own work, which a hearing never changes. job = the active takes.transcribe, its payload parsed. */
export function hearsFor(db, settings, contentId, version, job) {
  const pkg = version?.package;
  if (!job || !isRecordingOrigin(pkg) || waitsForFirstEdit(pkg) || (settings.aiEdit?.engine ?? LINES_ENGINE) !== LINES_ENGINE) return null;
  if (!isAppsEdit(db, contentId, version, fromAll(db, contentId, settings))) return null;
  const files = heardBy(db, contentId, job.payload);
  if (files.names.length) return lineFor(db, job, files);
  // every file has its words, but the job still looks for speech it missed, or makes the edit from them
  return job.status === 'running' && hearProgress(db, job.id) ? 'The app makes your edit again now.' : null;
}

/** While a hearing runs beside his own edit: the sentence, or null. Nothing waits for it. */
export function hearsBeside(db, settings, contentId, version, job) {
  const pkg = version?.package;
  if (!job || !isRecordingOrigin(pkg) || waitsForFirstEdit(pkg) || isAppsEdit(db, contentId, version, fromAll(db, contentId, settings))) return null;
  const files = heardBy(db, contentId, job.payload);
  return files.names.length ? lineFor(db, job, files, true) : null;
}

/** The same for the list: Map content id -> { hears, beside } (one of the two sentences, the other null); none for a video that is being made (it is made without the file). One query while nothing is heard. */
export function hearings(db, contentIds) {
  const wanted = new Set(contentIds);
  const jobs = db.all(`SELECT id, status, payload_json FROM jobs WHERE type = 'takes.transcribe' AND status IN ${ACTIVE} ORDER BY status = 'running'`)
    .map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) })).filter((j) => wanted.has(j.payload.contentId)); // what runs comes last, so it wins
  const settings = jobs.length ? getSettings(db) : null;
  const linesOf = (j, id = j.payload.contentId, version = currentVersion(db, id)) => (version && isBeingMade(db, id, version) ? {} : { hears: hearsFor(db, settings, id, version, j), beside: hearsBeside(db, settings, id, version, j) });
  return new Map(jobs.map((j) => [j.payload.contentId, linesOf(j)]).filter(([, l]) => l.hears || l.beside));
}
