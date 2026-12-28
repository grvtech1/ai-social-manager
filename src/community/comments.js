// Community: fetch comments (authorised APIs only), triage, draft replies for approval,
// turn questions into topics, and prepare corrections when published facts go stale.
import { z } from 'zod';
import { YOUTUBE_SCOPES, youtubeAccessToken, youtubeComments, youtubeReply } from '../publishing/youtube.js';
import { instagramComments, instagramReply, instagramToken } from '../publishing/instagram.js';
import { getAccount } from '../publishing/oauth.js';
import { classifyComment } from './classify.js';
import { aiConfigured, structuredCall, untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { AppError, IntegrationError, MissingRequirementError, PausedError, conflict, invalid, notFound } from '../core/errors.js';
import { enqueue, getJob } from '../jobs/queue.js';
import { getOps } from '../core/settings.js';
import { newId, nowIso, parseJson, stripControl, truncate } from '../core/util.js';

export { classifyComment };

function insertComment(db, c) {
  const exists = c.remoteId ? db.get('SELECT id FROM comments WHERE platform = ? AND remote_comment_id = ?', c.platform, c.remoteId) : null;
  if (exists) return false;
  const category = classifyComment(c.text);
  db.run(
    `INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('cmt'), c.platform, c.postId ?? null, c.remoteId ?? null, truncate(stripControl(c.author ?? ''), 80), truncate(stripControl(c.text), 2000), c.publishedAt ?? null, nowIso(), category,
    ['spam', 'sensitive'].includes(category) ? 'flagged' : 'new', c.source
  );
  return true;
}

export async function fetchComments({ db, secrets, settings, log = () => {} }) {
  if (!settings.community.fetchComments) return { skipped: 'comment fetching is off (Setup → Advanced)' };
  const posts = db.all("SELECT * FROM posts WHERE state = 'published' AND remote_id IS NOT NULL AND published_at >= ?", new Date(Date.now() - 30 * 86400_000).toISOString());
  let added = 0;
  let failed = 0; // videos whose comments could not be read: "no new comments" must not hide that
  for (const post of posts) {
    if (getAccount(db, post.platform).status !== 'connected') continue;
    try {
      let items;
      if (post.platform === 'youtube') items = await youtubeComments({ accessToken: await youtubeAccessToken({ db, secrets }), videoId: post.remote_id });
      else if (post.platform === 'instagram' && /^\d+$/.test(post.remote_id)) {
        const t = await instagramToken({ db, secrets });
        items = await instagramComments({ token: t.access_token, version: settings.publishing.instagram.graphVersion, mediaId: post.remote_id });
      } else continue;
      for (const c of items) if (insertComment(db, { ...c, platform: post.platform, postId: post.id, source: 'api' })) added += 1;
    } catch (err) {
      failed += 1;
      log(`comments for ${post.platform} ${post.remote_id}: ${err.message}`, null, 'warn');
    }
  }
  return { added, failed };
}

const IMPORT_MAX = 500;
// "name: words". A name is one word, an @handle, or up to four words that each begin like a name, so that
// "Which is better: A or B?" stays one comment.
const NAMED_LINE = /^(@[^\s:]{1,39}|[^\s:?!]{1,40}|[\p{Lu}\p{Lo}][^\s:?!]{0,30}(?: [\p{Lu}\p{Lo}\p{N}][^\s:?!]{0,30}){1,3}):\s+(.+)$/u;

/** Paste comments when the API is not connected: one per line, optional "author: text". */
export function importComments(db, { platform, postId = null, text }) {
  if (!['youtube', 'instagram'].includes(platform)) throw invalid('Choose a platform');
  const all = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lines = all.slice(0, IMPORT_MAX);
  let added = 0;
  for (const line of lines) {
    const m = line.match(NAMED_LINE);
    if (insertComment(db, { platform, postId, author: m ? m[1] : null, text: m ? m[2] : line, source: 'manual_import', remoteId: `manual:${newId('m')}` })) added += 1;
  }
  return { added, left: all.length - lines.length };
}

export const TEMPLATES = {
  question: 'Good question! Short answer: [your answer]. I may turn this into a full video — thanks for asking.',
  correction: 'Thanks for flagging this — I\'m checking the source now and will post a correction if it\'s wrong.',
  praise: 'Thank you! Glad it was useful.',
  other: 'Thanks for watching!',
};

/** A reply is cut at this length when it is saved (updateComment); the page refuses a longer one instead. */
export const REPLY_MAX = 500;
export const replySchema = z.object({ reply: z.string().min(2).max(REPLY_MAX), needsHumanFacts: z.boolean() });
export const REPLY_SCHEMA_NAME = 'reply.v1';
// The permission each platform needs to post a reply (reading YouTube comments needs none of these).
const REPLY_SCOPE = Object.freeze({ youtube: YOUTUBE_SCOPES.comments, instagram: 'instagram_business_manage_comments' });

const platformName = (platform) => (platform === 'youtube' ? 'YouTube' : 'Instagram');
const checkFirstText = (platform) => `The last try to reply on ${platformName(platform)} may already have gone out before it failed. Open the comment on ${platformName(platform)} and check. If your reply is there, mark it as sent. If it is not there, send again and confirm.`;

/**
 * A reply that is sent, or sending (it may be on the platform already), is not edited, drafted or approved again: that is how a second public
 * reply happens. The one way out of "sending" is the check: mark it sent, or send again and confirm (queueReplySend).
 */
function assertNotSendingOrSent(c) {
  if (c.status === 'sent') throw conflict('This reply was already sent.');
  if (c.status === 'sending') throw conflict(checkFirstText(c.platform));
}

/** A comment a reply may be drafted for (not a flagged one, not one already sent). Shared by "Draft reply" and its AI muqabla. */
export function replyableComment(db, commentId) {
  const c = db.get('SELECT * FROM comments WHERE id = ?', commentId);
  if (!c) throw notFound('Comment');
  assertNotSendingOrSent(c);
  if (['spam', 'sensitive'].includes(c.category)) throw conflict('Flagged comments are not auto-drafted', 'Review it yourself; hide or ignore spam in the platform app.');
  return c;
}

/** The one reply prompt (the normal "Draft reply" and its AI muqabla send exactly this). */
export function replyPrompt(db, settings, c) {
  const post = c.post_id ? db.get('SELECT v.package_json FROM posts p JOIN content_versions v ON v.id = p.version_id WHERE p.id = ?', c.post_id) : null;
  const pkg = parseJson(post?.package_json, null);
  return {
    system: [`You draft short, kind, accurate replies for "${settings.brand.name}". Tone: ${settings.brand.tone}.`, UNTRUSTED_RULE, 'Only state facts present in the video summary. If the answer needs facts you do not have, write a placeholder like [check] and set needsHumanFacts. Never argue, never promise, no links, no hashtags.'].join('\n'),
    user: [pkg ? untrusted('video', { kind: 'published video summary' }, `TITLE: ${pkg.topic.title}\nTAKEAWAY: ${pkg.topic.takeaway}\nCLAIMS: ${pkg.claims.map((x) => x.text).join(' | ')}`) : 'VIDEO: unknown', untrusted('comment', { category: c.category }, c.text)].join('\n\n'),
  };
}

/** A reply draft into the comment, waiting for his approval (never sent from here). A send that began while the draft was written is not reopened. */
export function saveReplyDraft(db, commentId, reply) {
  if (sendWaiting(db, commentId)) return; // a reply on its way keeps its words
  db.run("UPDATE comments SET draft_reply = ?, status = 'drafted' WHERE id = ? AND status NOT IN ('sending', 'sent')", reply, commentId);
}

export async function draftReply({ db, secrets, settings, commentId, jobId = null }) {
  const c = replyableComment(db, commentId);
  let reply = TEMPLATES[c.category] ?? TEMPLATES.other;
  let method = 'template';
  let needsHumanFacts = true;
  if (aiConfigured(settings) && !getOps(db).paused.paidGeneration) {
    const res = await structuredCall({
      db, secrets, settings, task: 'comments', schemaName: REPLY_SCHEMA_NAME, schema: replySchema, effort: 'low', jobId,
      ...replyPrompt(db, settings, c),
    });
    reply = res.data.reply;
    needsHumanFacts = res.data.needsHumanFacts === true;
    method = `ai:${res.provider}`;
  }
  saveReplyDraft(db, commentId, reply);
  // The standard text is a frame with gaps, never a finished answer; an AI says itself when it was not sure.
  return { reply, method, needsHumanFacts };
}

export function updateComment(db, id, { status, draft_reply: draft }, { actor = 'user' } = {}) {
  const c = db.get('SELECT * FROM comments WHERE id = ?', id);
  if (!c) throw notFound('Comment');
  if (status && !['new', 'drafted', 'approved', 'ignored', 'flagged', 'sent'].includes(status)) throw invalid('Unknown status');
  // "Sent" is set by the send itself; he may also mark a reply sent after finding it on the platform (a send that may have gone out).
  // That is the only change a sending reply accepts; a sent one accepts none.
  const markedSent = status === 'sent' && ['approved', 'sending'].includes(c.status);
  if (!(markedSent && c.status === 'sending')) assertNotSendingOrSent(c);
  if (!(markedSent && c.status === 'sending') && sendWaiting(db, id)) throw conflict('This reply is waiting to be sent. Stop it with "Do not send" first, then change it.');
  if (status === 'sent' && !markedSent) throw conflict('Only an approved reply can be marked as sent');
  // An approved reply may be marked sent only when the app itself has reason to think it went out (a try that may have posted). Otherwise a stray press
  // would close a reply that was never sent, and a reply he never made would be shown as answered.
  if (markedSent && c.status === 'approved' && !needsCheck(c, sendAttempts(db, id).last)) throw conflict('This reply cannot be marked as sent: nothing shows that it went out. Send it first, or reply in the platform app.');
  if (status === 'approved' && !(draft ?? c.draft_reply)) throw invalid('Write a reply before approving it');
  return db.tx(() => {
    db.run('UPDATE comments SET status = COALESCE(?, status), draft_reply = COALESCE(?, draft_reply) WHERE id = ?', status ?? null, draft === undefined ? null : truncate(String(draft), REPLY_MAX), id);
    if (markedSent) db.audit(actor, 'comment.send_confirmed', id, { via: 'marked_sent', platform: c.platform });
    return db.get('SELECT * FROM comments WHERE id = ?', id);
  });
}

/**
 * Whether a failed send may have posted the reply. 'not_delivered' only when the failure proves nothing was posted: no
 * connection was made, or the platform answered and refused. A timeout, a dropped connection, a server error, a rate-limit
 * answer (Instagram also uses it for "a temporary problem") or Meta's "unknown error" may have gone through: 'ambiguous'.
 */
export function replyDelivery(err) {
  if (err?.details?.notSent === true || err instanceof MissingRequirementError) return 'not_delivered';
  const refused = err instanceof IntegrationError && err.status >= 400 && err.status < 500 && ![408, 429].includes(err.status) && ![1, 2].includes(err.details?.graphCode);
  return refused ? 'not_delivered' : 'ambiguous';
}

/**
 * The job keeps what its send means (result_json survives fail()), so a later send can tell a safe retry from a doubtful one. 'ambiguous' is written
 * BEFORE the request leaves (an app that dies mid-send never gets to write anything, and a record from an earlier run must not outlive it);
 * a failure then replaces it with what it proves, and success with the result. A new claim clears it (queue.js claimNext).
 */
const markReplyDelivery = (db, jobId, delivery) => { if (jobId) db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ delivery }), jobId); };

/** Send an approved reply (job handler, non-idempotent: guarded by status). `jobId`: the job to record what the send means on. */
export async function sendReply({ db, secrets, settings, commentId, jobId = null }) {
  const attempt = { posting: false }; // set once the reply request may have left this PC
  try {
    return await postApprovedReply({ db, secrets, settings, commentId, jobId }, attempt);
  } catch (err) {
    markReplyDelivery(db, jobId, attempt.posting ? replyDelivery(err) : 'not_delivered');
    throw err;
  }
}

async function postApprovedReply({ db, secrets, settings, commentId, jobId }, attempt) {
  const c = db.get('SELECT * FROM comments WHERE id = ?', commentId);
  if (!c) throw notFound('Comment');
  if (c.status !== 'approved') throw conflict('Only approved replies are sent');
  if (c.source !== 'api' || !c.remote_comment_id) throw conflict('This comment was imported manually; reply in the platform app');
  // A reply is public, like a post: the emergency stop and the publishing pause hold it until they are lifted.
  const ops = getOps(db);
  if (ops.emergencyStop) throw new PausedError('Emergency stop is ON — no reply is sent', 'Turn it off in Operations; the reply goes out then.');
  if (ops.paused.publishing) throw new PausedError('Publishing is paused — no reply is sent', 'Resume publishing in Operations; the reply goes out then.');
  // The account must have been connected with permission to reply (asked for only while "Draft replies" is on).
  const name = c.platform === 'youtube' ? 'YouTube' : 'Instagram';
  if (!getAccount(db, c.platform).scopes.includes(REPLY_SCOPE[c.platform])) {
    throw new MissingRequirementError(`${name} account does not have permission to reply to comments`, `Turn on "Draft replies" in Setup → Advanced, then reconnect ${name} on the Publishing page.`);
  }
  const claimed = Number(db.run("UPDATE comments SET status = 'sending' WHERE id = ? AND status = 'approved'", commentId).changes ?? 0);
  if (!claimed) return { skipped: true };
  try {
    let remote;
    if (c.platform === 'youtube') {
      const accessToken = await youtubeAccessToken({ db, secrets });
      markReplyDelivery(db, jobId, 'ambiguous');
      attempt.posting = true;
      remote = await youtubeReply({ accessToken, parentId: c.remote_comment_id, text: c.draft_reply });
    } else {
      const t = await instagramToken({ db, secrets });
      markReplyDelivery(db, jobId, 'ambiguous');
      attempt.posting = true;
      remote = await instagramReply({ token: t.access_token, version: settings.publishing.instagram.graphVersion, commentId: c.remote_comment_id, text: c.draft_reply });
    }
    db.run("UPDATE comments SET status = 'sent', reply_remote_id = ? WHERE id = ?", remote ?? null, commentId);
    return { sent: true };
  } catch (err) {
    // Back to approved, unless he has marked it sent meanwhile (found the reply on the platform): that stays.
    db.run("UPDATE comments SET status = 'approved' WHERE id = ? AND status = 'sending'", commentId);
    throw err;
  }
}

// confirmNotPosted: true | false, or the id of the send job he checked (the page got it from the refusal or from the list). queueReplySend decides which is valid.
const SEND_JOB_ID = /^job_[0-9a-z]{8,40}$/;
const sendRequestSchema = z.object({ confirmNotPosted: z.union([z.boolean(), z.string().regex(SEND_JOB_ID)]).optional() }).strict();
const changedText = (platform) => `Something changed since you last looked at this reply. ${checkFirstText(platform)}`;
/** The 409 of a send that needs the check. `lastJobId` (null when no send job exists) is the try he is asked to check: the page sends it back to confirm. */
const checkRefusal = (message, lastJobId) => new AppError('conflict', message, { status: 409, details: { lastJobId } });
const ACTIVE_JOB = ['queued', 'running', 'paused'];
const replyKey = (commentId, attempt) => (attempt === 1 ? `reply:${commentId}` : `reply:${commentId}:${attempt}`);

/**
 * POST /send: queue a send for an approved comment, never a second public reply. The check and the enqueue share one transaction, so
 * two presses at once make one job. A queued, running or paused send answers with its own job; a sent comment is refused. After a
 * failed send a NEW job (its own key per attempt) is allowed only when that failure proved nothing was posted. A failure that may have
 * gone out (or one with no record) is refused until he has checked the platform and sends again with { confirmNotPosted: <id of that try> }: the refusal
 * (409) carries details.lastJobId, and a confirm is accepted only when it names the newest try. A page that is out of date (another page already
 * started a newer try that may have gone out) is refused again with the fresh id, so it can never start a second public reply from an old check.
 * With no send job to name (a reply left "sending" with no job) a plain { confirmNotPosted: true } is the confirm.
 */
export function queueReplySend(db, commentId, body = {}, { actor = 'user' } = {}) {
  const parsed = sendRequestSchema.safeParse(body);
  if (!parsed.success) throw invalid('That send request was not understood');
  return db.tx(() => {
    const c = db.get('SELECT status, platform FROM comments WHERE id = ?', commentId);
    if (!c) throw notFound('Comment');
    const { last, next } = sendAttempts(db, commentId);
    if (last && ACTIVE_JOB.includes(last.status)) return getJob(db, last.id);
    if (c.status === 'sent') throw conflict('This reply was already sent.');
    if (!['approved', 'sending'].includes(c.status)) throw invalid('Approve the reply first');
    if (last?.status === 'succeeded') return getJob(db, last.id);
    if (needsCheck(c, last)) {
      const lastJobId = last?.id ?? null;
      const confirm = parsed.data.confirmNotPosted;
      if (!confirm) throw checkRefusal(checkFirstText(c.platform), lastJobId);
      if (confirm !== (lastJobId ?? true)) throw checkRefusal(typeof confirm === 'string' ? changedText(c.platform) : checkFirstText(c.platform), lastJobId);
      db.audit(actor, 'comment.send_confirmed', commentId, { via: 'confirmNotPosted', platform: c.platform }); // his decision: he checked and the reply is not there
    }
    if (c.status === 'sending') db.run("UPDATE comments SET status = 'approved' WHERE id = ? AND status = 'sending'", commentId);
    return enqueue(db, { type: 'community.send_reply', payload: { commentId }, idempotencyKey: replyKey(commentId, next), maxAttempts: 1 });
  });
}

/** A send job for this comment that has not finished: queued, paused or running. */
function sendWaiting(db, commentId) {
  const { last } = sendAttempts(db, commentId);
  return Boolean(last && ACTIVE_JOB.includes(last.status));
}

/** The newest earlier send job of a comment (null when none) and the number the next attempt would have. */
function sendAttempts(db, commentId) {
  let last = null;
  let next = 1;
  for (let row; (row = db.get('SELECT id, status, attempts, result_json FROM jobs WHERE idempotency_key = ?', replyKey(commentId, next))); next += 1) last = row;
  return { last, next };
}

/**
 * Whether a new send would need the platform checked first: the app was interrupted mid-send (the comment is still "sending"), or the last send failed in a
 * way that may have gone out, or has no record (an older job). A send in progress, a finished one, or one that provably posted nothing does not.
 */
function needsCheck(c, last) {
  if (last && ACTIVE_JOB.includes(last.status)) return false;
  if (c.status === 'sending') return true;
  return Boolean(last) && last.status !== 'succeeded' && last.attempts > 0 && parseJson(last.result_json, null)?.delivery !== 'not_delivered';
}

/**
 * GET /api/comments: the rows as stored, each with needsCheck (the inbox asks him to check the platform before sending again) and lastSendJobId, the try
 * that check is about (null when the row needs no check, or when no send job exists): the page sends it back to confirm that it is the try he checked.
 * `waiting` (?waiting=1, the v5 Comments screen): only what is still open, so answered ones never push an old question out of the 200; each row also
 * says whether its reply is queued (sendJob) and how long a reply may be (replyLimit).
 */
export function listComments(db, status = null, { waiting = false } = {}) {
  let rows;
  // Flagged ones last: spam must never push an older real question out of the 200.
  if (waiting) rows = db.all(`SELECT * FROM comments WHERE ${OPEN_SQL} ORDER BY (status = 'flagged' OR COALESCE(category, '') IN ('spam', 'sensitive')), fetched_at DESC LIMIT 200`);
  else rows = status ? db.all('SELECT * FROM comments WHERE status = ? ORDER BY fetched_at DESC LIMIT 200', status) : db.all("SELECT * FROM comments WHERE status != 'ignored' ORDER BY fetched_at DESC LIMIT 200");
  return rows.map((c) => {
    const checkable = ['approved', 'sending'].includes(c.status) && c.source === 'api' && Boolean(c.remote_comment_id);
    const { last } = checkable ? sendAttempts(db, c.id) : { last: null };
    const flagged = checkable && needsCheck(c, last);
    const row = { ...c, needsCheck: flagged, lastSendJobId: flagged ? (last?.id ?? null) : null };
    if (!waiting) return row;
    const active = last && ACTIVE_JOB.includes(last.status) ? last : null;
    return { ...row, sendJob: active?.status ?? null, sendJobId: active?.id ?? null, replyLimit: REPLY_MAX, standardDraft: Object.values(TEMPLATES).includes(c.draft_reply) };
  });
}

// What is still his to answer: new, drafted, flagged, and a reply the app has not finished sending (only a fetched comment can be sent).
const OPEN_SQL = "(status IN ('new', 'drafted', 'flagged') OR (status IN ('approved', 'sending') AND source = 'api' AND remote_comment_id IS NOT NULL))";

/** GET /api/comments/waiting, the line on Home: how many wait for an answer (not the flagged, not the queued), how many say something is wrong, the last look. */
export function countWaiting(db) {
  const rows = db.all(`SELECT category, status, COUNT(*) AS n FROM comments WHERE ${OPEN_SQL} AND id NOT IN (
      SELECT json_extract(payload_json, '$.commentId') FROM jobs WHERE type = 'community.send_reply' AND status IN ('queued', 'running', 'paused')
      AND json_extract(payload_json, '$.commentId') IS NOT NULL) GROUP BY category, status`);
  const asking = rows.filter((r) => r.status !== 'flagged' && !['spam', 'sensitive'].includes(r.category));
  const total = (list) => list.reduce((sum, r) => sum + r.n, 0);
  // ORDER BY updated_at keeps this on the (type, status, updated_at) index; MAX(finished_at) walked every finished job.
  const looked = db.get("SELECT finished_at AS at FROM jobs WHERE type = 'community.fetch' AND status = 'succeeded' ORDER BY updated_at DESC LIMIT 1");
  return { waiting: total(asking), wrong: total(asking.filter((r) => r.category === 'correction')), lastLookedAt: looked?.at ?? null };
}

export function topicFromComment(db, settings, commentId) {
  const c = db.get('SELECT * FROM comments WHERE id = ?', commentId);
  if (!c) throw notFound('Comment');
  const id = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, label, origin, demand_json, created_at, updated_at)
     VALUES (?, ?, 'tutorial', 'ai-in-30', ?, ?, 'evergreen', 'candidate', 'audience_requested', 'audience_question', ?, ?, ?)`,
    id, truncate(c.text.replace(/\s+/g, ' '), 120), settings.audience.segments.join(', '), truncate(c.text, 200), JSON.stringify({ audienceQuestions: 1, commentId }), nowIso(), nowIso()
  );
  db.run("UPDATE comments SET status = CASE WHEN status = 'new' THEN 'drafted' ELSE status END WHERE id = ?", commentId);
  return db.get('SELECT * FROM topics WHERE id = ?', id);
}

/** A published fact turned out wrong: find affected posts and draft platform-appropriate fixes. */
export function createCorrection(db, { evidenceId = null, claimText = null, reason }) {
  if (!reason || (!evidenceId && !claimText)) throw invalid('Give the evidence or claim and why it is wrong');
  const versions = db.all('SELECT v.id, v.content_id, v.package_json FROM content_versions v');
  const affected = [];
  for (const v of versions) {
    const pkg = parseJson(v.package_json, null);
    if (!pkg) continue;
    const hit = pkg.claims.filter((cl) => (evidenceId && pkg.sources.some((s) => s.evidenceId === evidenceId && cl.sourceIds.includes(s.id))) || (claimText && cl.text.toLowerCase().includes(String(claimText).toLowerCase())));
    if (!hit.length) continue;
    const posts = db.all("SELECT id, platform, remote_url, state FROM posts WHERE version_id = ? AND state IN ('published', 'uploaded_private')", v.id);
    affected.push({ contentId: v.content_id, versionId: v.id, title: pkg.topic.title, claims: hit.map((h) => h.text), posts });
  }
  const live = affected.filter((a) => a.posts.length);
  const subject = claimText ?? (evidenceId ? db.get('SELECT title FROM evidence WHERE id = ?', evidenceId)?.title : '');
  const draft = {
    pinnedComment: `Correction: ${truncate(subject, 120)} — ${truncate(reason, 200)}. Thanks to everyone who flagged it.`,
    youtubeDescriptionNote: `CORRECTION (${new Date().toISOString().slice(0, 10)}): ${truncate(reason, 300)}`,
    instagramCaptionNote: `Correction: ${truncate(reason, 300)} (edit the caption in the Instagram app — the API cannot edit captions)`,
    followUpTopic: `Correction: ${truncate(subject, 80)}`,
    unpublishAdvice: live.length ? 'If the error could mislead viewers, consider making the video private until corrected.' : null,
  };
  const id = newId('corr');
  db.run('INSERT INTO corrections (id, evidence_id, claim_text, reason, affected_json, draft_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, evidenceId, truncate(subject ?? '', 300), truncate(reason, 600), JSON.stringify(affected), JSON.stringify(draft), 'review_required', nowIso());
  if (evidenceId) db.run("UPDATE evidence SET status = 'disputed', check_note = ? WHERE id = ?", `Correction opened: ${truncate(reason, 160)}`, evidenceId);
  return { id, affected, draft };
}
