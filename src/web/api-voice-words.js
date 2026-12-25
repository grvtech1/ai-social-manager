// W0.3: the words a ZONOS voice run could not spell, and his spelling of them.
// GET  /api/voice-words/pending?contentId= — the words this video's script still lacks, the words with two readings, and whether the last run stopped on them
// POST /api/voice-words                    — { words: [{ word, dev }], contentId?, makeAgain? }: save his spellings (Hindi letters); makeAgain queues the voice again
// Security: the session and CSRF checks are the server guard's (every /api route); a small body; every word and spelling is checked
// (length, voice vocab) before anything is written, and one bad row refuses the batch with the bad letters named (400).
import { ok, readJson } from './http.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { currentVersion } from '../content/store.js';
import { latestVoiceRun, queueVoiceRun } from '../cloud/voice-runs.js';
import { saveWords } from '../voice/dictionary.js';
import { pendingWords } from '../voice/word-step.js';
import { refuseWhileApproved } from '../content/approval-step.js';

export const MAX_BATCH = 300;
const MAX_BODY = 100_000;
const ID = /^[\w-]{1,80}$/;
const ENGINE = 'zonos';

const idOf = (v) => {
  if (typeof v !== 'string' || !ID.test(v)) throw invalid('Say which video: contentId is missing or not valid');
  return v;
};

const stoppedRun = (db, contentId) => {
  const run = latestVoiceRun(db, contentId);
  return run?.status === 'failed' && run.result?.code === 'needs_words' ? run : null;
};

function rowsOf(body) {
  const list = body?.words;
  if (!Array.isArray(list) || !list.length) throw invalid('Send the words to save: words must be a list with at least one word');
  if (list.length > MAX_BATCH) throw invalid(`Too many words at once (most ${MAX_BATCH}, got ${list.length})`);
  return list.map((w) => {
    if (typeof w?.word !== 'string' || typeof w?.dev !== 'string') throw invalid('Each word needs word and dev as text');
    return { word: w.word, dev: w.dev, engine: ENGINE };
  });
}

/** The words are saved already: a voice that cannot start is told as { notStarted: plain reason }, not as a failed save. */
function tryQueue(queue) {
  try {
    return { runId: queue().runId };
  } catch (err) {
    const reason = err instanceof AppError ? [err.message, err.hint].filter(Boolean).join(' ') : 'Something unexpected stopped it. Try again from the video page.';
    return { runId: null, notStarted: reason.slice(0, 300) };
  }
}

export function registerVoiceWords(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  router.get('/api/voice-words/pending', (req, res, _params, url) => {
    const contentId = idOf((url ?? new URL(`http://localhost${req.url ?? ''}`)).searchParams.get('contentId'));
    const version = currentVersion(db, contentId);
    if (!version) throw notFound('Video');
    ok(res, { ...pendingWords(db, version.package, ENGINE), stopped: stoppedRun(db, contentId) !== null });
  });

  router.post('/api/voice-words', async (req, res) => {
    const body = await readJson(req, MAX_BODY);
    const rows = rowsOf(body);
    const contentId = body.makeAgain === true ? idOf(body.contentId) : null;
    if (contentId && req.viaPhone) throw new AppError('laptop_only', 'Make the voice again from the laptop, not from the phone', { status: 403 });
    const stopped = contentId ? stoppedRun(db, contentId) : null;
    if (contentId && !stopped) throw conflict('No voice run is waiting for words on this video', 'Make the voice from the video page.');
    if (contentId) refuseWhileApproved(db, contentId);
    const saved = saveWords(db, rows, 'owner');
    db.audit(req.viaPhone ? 'phone' : 'owner', 'voice.words', contentId, { saved });
    const version = stopped ? currentVersion(db, contentId) : null;
    const start = stopped ? tryQueue(() => queueVoiceRun(db, getSettings(), secrets, { contentId, versionId: version.id, refAssetId: stopped.ref_asset_id, engine: ENGINE })) : { runId: null };
    if (start.notStarted) db.audit(req.viaPhone ? 'phone' : 'owner', 'voice.words.not_started', contentId, { reason: start.notStarted });
    ok(res, { saved, runId: start.runId, ...(start.notStarted ? { notStarted: start.notStarted } : {}) });
  });
}
