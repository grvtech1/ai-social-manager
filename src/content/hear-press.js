// "Find my words" and "Write the words again": one press becomes one job (takes.transcribe) that listens to exactly the takes it named, or it is
// refused before anything is kept. The page sends what it showed (`asks`, asked-shape.js): the takes without words (`takeIds`), the ones to hear
// again (`again`), and who it said reads the words afterwards (`reader`).
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { enqueue, getJob } from '../jobs/queue.js';
import { savedTranscript } from '../media/transcript.js';
import { takeIdsShape } from './asked-shape.js';
import { boundNow, stillAbout } from './bound-takes.js';
import { assertSeen, sameFiles, takesPage } from './his-words.js';
import { isLeftOut } from './takes-heard.js';
import { takesOf, takesToHear } from './takes-job.js';
import { assertYes, keepReader } from './words-reader.js';

const CHANGED = 'Your takes changed since this page was opened. Nothing was sent.';

/** The job of this key that waits, runs or is paused, with its payload; null when there is none. */
export function activeJob(db, key) {
  const row = db.get("SELECT id, payload_json FROM jobs WHERE idempotency_key = ? AND status IN ('queued', 'running', 'paused')", key);
  return row ? { id: row.id, payload: parseJson(row.payload_json, {}) } : null;
}

/**
 * Does the app listen to takes of this video by itself now, or is that next (a file he added, a Studio recording)? One that still waits for more files
 * does not count: a press goes before it. A press behind it would be about takes and an edit that it is changing.
 */
const listensByItself = (db, id, key) => Boolean(db.get("SELECT 1 FROM jobs WHERE type = 'takes.transcribe' AND idempotency_key IS NOT ? AND json_extract(payload_json, '$.contentId') = ? AND (status = 'running' OR (status = 'queued' AND run_after <= ?))", key, id, new Date().toISOString()));

/** The takes this press names: the ones to hear again, and those without words. Every one that his page showed without words is named, and no other. */
function takesNamed(db, id, pkg, { again, takeIds }) {
  if (takeIds === undefined && !again.length) throw conflict('This page does not say which takes to listen to. Nothing was sent.', 'Open this video again, then press once more.');
  const shown = takeIdsShape.safeParse(takeIds ?? []);
  if (!shown.success) throw invalid('Name each take to listen to once');
  if (takesOf(db, id).some((t) => again.includes(t.id) && isLeftOut(t))) throw conflict('You left that take out of the video, so the app does not listen to it. Nothing was sent.', 'Take it back in first.');
  if (takeIds !== undefined && !sameFiles(shown.data, takesToHear(db, id, pkg, new Set()).map((t) => t.id))) throw conflict(CHANGED, 'Open this video again: it says which takes have no words yet.');
  return [...new Set([...again, ...shown.data])];
}

/**
 * The press speaks of the takes that it names. A take with words that is heard again by a page that does not say who reads them gets new words he
 * was told nothing about: his earlier answer about it ends. (A spelling put right keeps it.)
 */
function keepAnswer(db, id, named, reader) {
  if (reader) keepReader(db, id, reader, named);
  else keepReader(db, id, null, takesOf(db, id).filter((t) => named.includes(t.id) && savedTranscript(t)).map((t) => t.id));
}

/**
 * The job of one press, all in one step: his answer is kept only with the job that it is for. The same press again gives back its job, while that one
 * is still about what is there; another press waits until it is done (so does one while the app listens by itself), and only a "no" of it counts at once. `seen`: what the page showed; `may`: who
 * would read the words now (readerNowOf).
 */
export function pressHear(db, settings, id, { pkg, again, takeIds, reader, seen, may }) {
  const key = `takes.transcribe:${id}`;
  const about = { again: [...again].sort(), takeIds: takeIds === undefined ? null : [...takeIds].sort(), reader };
  const job = db.tx(() => {
    const now = takesPage(db, settings, id, may.reader);
    const active = activeJob(db, key);
    if (active || listensByItself(db, id, key)) {
      const { press, only = [], bound = null } = active?.payload ?? {};
      const samePage = press && [press.seen, now].some((page) => canonicalJson(page) === canonicalJson(seen));
      if (samePage && canonicalJson(press.about) === canonicalJson(about) && stillAbout(db, settings, id, bound, only)) return getJob(db, active.id);
      if (reader && reader !== 'google') keepReader(db, id, reader, takesOf(db, id).map((t) => t.id).filter((t) => again.includes(t) || takeIds?.includes(t)));
      return null;
    }
    const only = takesNamed(db, id, pkg, { again, takeIds }); // these and no other: a take added meanwhile waits for its own press
    assertSeen(now, seen);
    assertYes(reader, seen.shown, may, settings);
    keepAnswer(db, id, only, reader);
    return enqueue(db, { type: 'takes.transcribe', payload: { contentId: id, ...(again.length ? { again } : {}), only, press: { about, seen }, bound: boundNow(db, settings, id) }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 });
  });
  if (!job) throw conflict('The app is already listening to your takes. This press started nothing.', 'Wait until it is ready, then press again.');
  return job;
}
