// R5 P3b: what the propose job and its routes share. The job type, the limits, the switch, the plain errors, the checked
// request body, and the ONE place where a propose job is queued (one per video at a time, at most 20 an hour per video).
// This file queues the propose job type and nothing else.
import { z } from 'zod';
import { AppError, invalid } from '../../core/errors.js';
import { enqueue } from '../../jobs/queue.js';
import { getEditorDraft } from '../edit-drafts.js';
import { filesShape, markShape } from '../asked-shape.js';
import { askedNow, asksOfHisWords, assertSameReader, sameAnswers } from '../his-words.js';
import { baseFacts } from './context.js';
import { REQUEST_MAX, REQUEST_MIN, refusalFor } from './policy.js';

export const JOB_TYPE = 'content.edit_propose';
export const MAX_PER_HOUR = 20; // requests per video per hour
export const MAX_RESULT_BYTES = 64 * 1024; // a stored proposal
const HOUR_MS = 60 * 60 * 1000;

export const jobKey = (contentId) => `edit-propose:${contentId}`;

const error = (code, message, status, hint, extra = {}) => new AppError(code, message, { status, hint, ...extra });
export const notEnabled = () => error('suggest_not_enabled', 'AI suggestions are not switched on', 404, 'Nothing was changed. You can still edit by hand.');
export const refused = (reason) => error('suggest_refused', reason, 409, 'Nothing was changed. You can still edit by hand.');
export const rateLimited = () => error('suggest_rate_limited', `You have asked for suggestions ${MAX_PER_HOUR} times in the last hour for this video`, 429, 'Wait a little, or edit by hand.');
export const stale = () => error('suggest_stale', 'The video changed since this suggestion: ask again', 409, 'Nothing was changed. Press Suggest edits again.');
export const filesChanged = () => error('suggest_files_changed', 'The files of this video, or your answer about who reads them, changed since you asked', 409, 'Nothing was sent. See who reads your words, then ask again.');
export const used = () => error('suggest_used', 'This suggestion was already used or skipped', 409, 'Nothing was changed. Press Suggest edits again for new ones.');
export const unreadable = () => error('suggest_unreadable', 'This suggestion cannot be read: ask again', 409, 'Nothing was changed. Press Suggest edits again.');
export const notReady = () => error('suggest_not_ready', 'This suggestion is not ready yet', 409, 'Wait for it to finish.');
export const noKey = () => error('suggest_no_ai', 'Suggestions need the free Gemini key', 412, 'Add it in Setup → Secrets (a key with billing on is not used for free suggestions). You can still edit by hand.');
export const aiFailed = (message) => error('suggest_ai_failed', message, 502, 'Nothing was changed. Try again later, or edit by hand.', { retryable: false });
export const noLongerFits = (items) => error('suggest_no_longer_fits', 'Some of the changes you ticked no longer fit the video', 409, 'Nothing was changed. Untick them, or ask again.', { details: { items } });

/** The switch settings.aiEdit.proposals: anything but true means off. */
export function assertEnabled(settings) {
  if (settings?.aiEdit?.proposals !== true) throw notEnabled();
}

const LENGTH = `Write what to change in ${REQUEST_MIN}-${REQUEST_MAX} letters`;
const ATTEMPT = 'Try again must be a whole number from 1 to 20';
const requestText = z.string(LENGTH).transform((t) => t.replace(/\s+/g, ' ').trim()).pipe(z.string().min(REQUEST_MIN, LENGTH).max(REQUEST_MAX, LENGTH));
/** What the client may send to ask: his request, the "try again" count, the draft it shows, who it said reads the words of which files, and its mark of the takes, nothing else. */
export const proposeBody = z.object({
  request: requestText,
  attempt: z.number(ATTEMPT).int(ATTEMPT).min(1, ATTEMPT).max(20, ATTEMPT).default(1),
  reader: z.enum(['google', 'here']).optional(),
  files: filesShape.optional(),
  takes: markShape.optional(),
  baseVersionId: z.string().max(80).optional(),
  draftRev: z.number().int().min(0).optional(),
}).strict();

/** `body` checked by `schema`; a plain 422 message, never zod's own wording. */
export function parseBody(schema, body) {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw invalid(issue.code === 'unrecognized_keys' ? 'The request has fields that are not allowed' : issue.path.length === 0 ? 'The request is not in the expected shape' : issue.message);
}

/**
 * A stored proposal that fits MAX_RESULT_BYTES: the last skipped reasons go first, then the last items, and it says so
 * (truncated.proposal). The argument is not changed.
 */
export function fitResult(result, max = MAX_RESULT_BYTES) {
  const bytes = (r) => Buffer.byteLength(JSON.stringify(r));
  let fitted = result;
  while (bytes(fitted) > max && (fitted.skipped.length > 0 || fitted.items.length > 0)) {
    const cut = fitted.skipped.length > 0 ? { skipped: fitted.skipped.slice(0, -1) } : { items: fitted.items.slice(0, -1) };
    fitted = { ...fitted, ...cut, truncated: { ...fitted.truncated, proposal: true } };
  }
  return fitted;
}

/** What a press now is about: the draft as it is, and what his-words.js askedNow says of his words. proposeEdits goes on for nothing else. */
export function aboutNow(db, settings, contentId) {
  const { baseVersionId, rev: draftRev } = getEditorDraft(db, contentId);
  const { reader, files, takes } = askedNow(db, settings, contentId);
  return { baseVersionId, draftRev, reader, files, takes };
}

/** Is this what his page showed, or what his order to the chat was about (`seen`)? With words of his in the video, it must say all of it. */
function assertAsSeen(db, contentId, about, seen) {
  const his = asksOfHisWords(db, contentId, true);
  if (his && (seen.baseVersionId === undefined || seen.draftRev === undefined)) throw stale();
  if (his && !(seen.reader && seen.files && seen.takes)) throw filesChanged();
  if ((seen.baseVersionId ?? about.baseVersionId) !== about.baseVersionId || (seen.draftRev ?? about.draftRev) !== about.draftRev) throw stale();
  if ((seen.files && !sameAnswers(seen.files, about.files)) || (seen.takes ?? about.takes) !== about.takes) throw filesChanged();
}

/**
 * Queue a propose job for the video: refused when the switch is off, the version is a baked reel, the route is billed or the video is not as he
 * saw it, a running one is handed back as it is, and at most MAX_PER_HOUR requests an hour. { jobId, status, alreadyRunning }.
 * The job keeps what the press was about, which must be what he saw (`seen`: { baseVersionId, draftRev, reader, files, takes }). `told`: the page
 * named that reader and exactly those files, so this one press is a yes for them.
 */
export function requestProposal(db, settings, contentId, { request, attempt, seen = {}, told = false }) {
  assertEnabled(settings);
  const why = refusalFor(baseFacts(db, settings, contentId));
  if (why) throw refused(why);
  assertSameReader(settings, seen.reader);
  return db.tx(() => {
    const about = { ...aboutNow(db, settings, contentId), told: Boolean(told && seen.reader && seen.files) };
    assertAsSeen(db, contentId, about, seen);
    const key = jobKey(contentId);
    // By job type and video from the payload, not by the key alone: a job that lost its key (a newer job took it) still counts.
    const running = db.get("SELECT id, status FROM jobs WHERE type = ? AND json_extract(payload_json, '$.contentId') = ? AND status IN ('queued', 'running', 'paused') ORDER BY created_at, rowid LIMIT 1", JOB_TYPE, contentId);
    if (running) return { jobId: running.id, status: running.status, alreadyRunning: true };
    const since = new Date(Date.now() - HOUR_MS).toISOString();
    // Created OR started in the last hour: a job that was run again later keeps its old created_at.
    const { n } = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = ? AND json_extract(payload_json, '$.contentId') = ? AND (created_at > ? OR started_at > ?)", JOB_TYPE, contentId, since, since);
    if (n >= MAX_PER_HOUR) throw rateLimited();
    const job = enqueue(db, { type: JOB_TYPE, payload: { contentId, request, attempt, about }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 });
    return { jobId: job.id, status: job.status, alreadyRunning: false };
  });
}
