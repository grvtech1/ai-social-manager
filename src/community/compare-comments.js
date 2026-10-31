// "AI muqabla" on a comment's reply (Community → "AI muqabla…" beside "Draft reply"): the one reply prompt
// (src/community/comments.js replyPrompt, what "Draft reply" sends) to each AI, both drafts blind, and his pick goes
// into that comment's draft_reply exactly as "Draft reply" puts it there (saveReplyDraft). Nothing is ever approved,
// queued or sent from here: the reply waits for his Approve and Send as always. A viewer's comment is private work.
import { conflict, invalid } from '../core/errors.js';
import { truncate } from '../core/util.js';
import { replyableComment, replyPrompt, replySchema, REPLY_SCHEMA_NAME, saveReplyDraft } from './comments.js';

const SUBJECT_MAX = 300;
const GONE = new Set(['sending', 'sent']);

/** A comment whose reply is still a draft (a reply that went out is never overwritten). */
function openComment(db, commentId) {
  if (!commentId) throw invalid('Kaunsa comment? (target)');
  const c = replyableComment(db, commentId);
  if (GONE.has(c.status)) throw conflict('This comment\'s reply has already been sent', 'Compare only works on a comment whose reply is still a draft.');
  return c;
}

export function commentPlanInputs({ db, target }) {
  openComment(db, target);
  return { privacyClass: 'private', extraCalls: 0 };
}

/** What the run keeps: the comment it is about, and a short copy of it for the window. */
export function commentContext({ db, target }) {
  const c = openComment(db, target);
  return { target, subject: { kind: 'comment', text: truncate(c.text, SUBJECT_MAX), author: c.author || null } };
}

export function commentCompareInputs({ db, settings, context }) {
  const c = openComment(db, context.target);
  return { ...replyPrompt(db, settings, c), schema: replySchema, schemaName: REPLY_SCHEMA_NAME, privacyClass: 'private' };
}

/** One AI's draft: the reply itself; a draft that says it needs his facts ("[check]") says so next to it. */
export function commentCandidate({ data }) {
  const checks = data.needsHumanFacts ? ['This reply has a [check] placeholder: fill in the facts yourself, then Approve'] : [];
  return {
    findings: checks.length, factProblems: null, checks,
    output: { preview: { reply: data.reply, needsHumanFacts: data.needsHumanFacts }, payload: { reply: data.reply } },
  };
}

/** His pick: into the comment's reply draft (status 'drafted'), as "Draft reply" does. Never sent. */
export function applyCommentPick({ db, run, entry }) {
  const commentId = run.context.target;
  openComment(db, commentId);
  saveReplyDraft(db, commentId, entry.output.payload.reply);
  return { ref: commentId, commentId };
}
