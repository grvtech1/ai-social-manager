// A job that finds the words of some takes asks an AI about all of them afterwards, and that takes minutes. What it may ask about is fixed first: the takes
// there are, each with its words, its "do not use" marks and the number of his answer about it (his-words.js), the edit, and the settings that say who
// reads. A press of his is about what his page showed, so it is fixed when he presses and kept in the job (`bound`). A job the app queues by itself (a
// file he added, a Studio recording) has no page behind it: it is about the takes as they are when it starts. After that the job's own new words are the
// one thing that may change (`wrote`): anything else, and no AI is asked. Pure bookkeeping: the yes itself is asked at the one door of the AI calls, for
// every take and before every request, as ever.
import { conflict } from '../core/errors.js';
import { parseJson, sha256 } from '../core/util.js';
import { policyMark, readerNow } from './his-words.js';

const TAKE = 'take_video';
const mark = (value) => sha256(JSON.stringify(value));
const wordsMark = ({ transcript, transcriptAligned }) => (transcript ? mark([transcript.words, transcriptAligned ?? null]) : null);
const stateOf = (meta) => ({ words: wordsMark(meta), marks: mark(meta.exclude ?? []), rev: meta.toldRev ?? 0 });

const takesNow = (db, contentId) => Object.fromEntries(db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ? ORDER BY id', contentId, TAKE)
  .map((row) => [row.id, stateOf(parseJson(row.meta_json, {}))]));
const versionNow = (db, contentId) => db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId)?.id ?? null;

/** What a job is about: { versionId, policy, takes: { [id]: { words, marks, rev } } }, marks only, no word of his. */
export const boundNow = (db, settings, contentId) => ({ versionId: versionNow(db, contentId), policy: policyMark(settings), takes: takesNow(db, contentId) });

/**
 * Did a hearing before this one find words and leave the edit to it (recording-route.js afterTranscribeChain: a file was still to be heard), with no
 * version made since then? Those words wait for this job, also when it finds none itself.
 */
export function leftToThis(db, contentId) {
  const made = db.get('SELECT v.created_at AS at FROM content_items i JOIN content_versions v ON v.id = i.current_version_id WHERE i.id = ?', contentId)?.at ?? '';
  return db.all("SELECT result_json FROM jobs WHERE type = 'takes.transcribe' AND status = 'succeeded' AND finished_at > ? AND json_extract(payload_json, '$.contentId') = ?", made, contentId)
    .map((row) => parseJson(row.result_json, null)).some((done) => done?.next === 'takes.transcribe' && (done.transcribed > 0 || done.heardMore > 0));
}

/** The takes of `a` and `b` with words in one of them; each must be the same in both. */
const sameTakes = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((id) => a[id]?.words || b[id]?.words)
  .every((id) => a[id] && b[id] && a[id].words === b[id].words && a[id].marks === b[id].marks && a[id].rev === b[id].rev);

/**
 * Keeps a running job to what it is about (`bound`; null: an older app queued his press, and nobody knows what that was about: then no AI outside this
 * PC is asked). check() throws once something else changed; holds(): the same as a yes or no; wrote(takeId, { transcript, transcriptAligned }): the job
 * itself wrote these words of a take.
 */
export function followTakes({ db, contentId, bound, settingsNow }) {
  const begun = bound ?? boundNow(db, settingsNow(), contentId);
  let { takes } = begun;
  const holds = () => (Boolean(bound) || readerNow(settingsNow()) === 'here') && versionNow(db, contentId) === begun.versionId && policyMark(settingsNow()) === begun.policy && sameTakes(takes, takesNow(db, contentId));
  return Object.freeze({
    holds,
    check() { if (!holds()) throw conflict(bound ? 'Your takes, your edit or who reads the words changed since this was asked for' : 'The app does not know which takes this was about'); },
    wrote(takeId, written) { if (takes[takeId]) takes = { ...takes, [takeId]: { ...takes[takeId], words: wordsMark(written) } }; },
  });
}

/** Is a job that was queued about `bound` still about what is there? `changing`: the takes whose words it finds itself, so those may be new. */
export function stillAbout(db, settings, contentId, bound, changing) {
  const now = boundNow(db, settings, contentId);
  const rest = (takes) => Object.fromEntries(Object.entries(takes).map(([id, t]) => [id, changing.includes(id) ? { ...t, words: 'its own' } : t]));
  return Boolean(bound) && bound.versionId === now.versionId && bound.policy === now.policy && sameTakes(rest(bound.takes), rest(now.takes));
}
