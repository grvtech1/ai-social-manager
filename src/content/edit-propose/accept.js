// R5 P3b (plan 2.4): using, skipping and reading a stored proposal. A proposal is never trusted: accepting re-reads it from
// the job, checks that it still belongs to this version and draft revision, checks the ticked items again with the P3a
// validators against the CURRENT draft and database (the same context a new request gets), and only then applies them as ONE
// batch through the editor's own atomic command log, as the AI author. The editor re-checks every command itself too
// (including assertMovableRecording for a point.move). Nothing here saves a version, applies the draft or queues a job.
import { z } from 'zod';
import { invalid, notFound } from '../../core/errors.js';
import { canonicalJson, parseJson, sha256 } from '../../core/util.js';
import { getJob } from '../../jobs/queue.js';
import { diffProjects } from '../edit-diff/index.js';
import { commandsEditorDraft, getEditorDraft } from '../edit-drafts.js';
import { historyContext } from '../edit-history-context.js';
import { fitContext } from '../edit-history.js';
import { proposalContext } from './context.js';
import { shownCues } from './inputs.js';
import { JOB_TYPE, assertEnabled, noLongerFits, notReady, parseBody, refused, stale, unreadable, used } from './job.js';
import { DIFF_MAX_RESULT_BYTES, MAX_ITEMS, REASON_MAX, REPLY_MAX, REQUEST_MAX, refusalFor } from './policy.js';
import { plainStrings, plainText } from './text.js';
import { projectAfter, validateProposal, wordsOut } from './validate.js';

const PICK = 'Choose the changes to use from this suggestion';
const proposalId = z.string(PICK).min(1, PICK).max(60, PICK);
/** What the client sends to use a proposal: its id and the numbers of the ticked items, nothing else. */
export const acceptBody = z.object({
  proposalId,
  pick: z.array(z.number(PICK).int(PICK).min(0, PICK).max(MAX_ITEMS - 1, PICK), PICK).min(1, PICK).max(MAX_ITEMS, PICK).refine((a) => new Set(a).size === a.length, 'Each change can be ticked once'),
}).strict();
/** What the client sends to skip a proposal. */
export const skipBody = z.object({ proposalId }).strict();

/** said: the fingerprint of the words a word cut takes out. The cut names them by number, and "Transcribe again" may give those numbers to other words. */
const storedItem = z.object({ index: z.number().int().min(0).max(MAX_ITEMS - 1), command: z.unknown(), ask: z.unknown(), why: z.string().max(REASON_MAX), flags: z.array(z.string().max(40)).max(4), said: z.string().length(64).optional() }).strict();
const skippedItem = z.object({ index: z.number().int().min(0).max(MAX_ITEMS).nullable(), reason: z.string().max(300), kind: z.string().max(40).nullable().optional(), target: z.string().max(20).nullable().optional() }).strict();
/** The stored proposal (a job's result), checked again every time it is read: it is only ever a claim. */
const storedProposal = z.object({
  baseVersionId: z.string().min(1).max(80),
  draftRev: z.number().int().min(0),
  request: z.string().max(REQUEST_MAX),
  items: z.array(storedItem).max(MAX_ITEMS),
  skipped: z.array(skippedItem).max(MAX_ITEMS + 1),
  reply: z.string().max(REPLY_MAX),
  by: z.string().max(120),
  model: z.string().max(120),
  truncated: z.record(z.string(), z.boolean()),
}).strict();

/** The finished propose job `id` of this video and its stored proposal. Not found, not ready or unreadable: a plain 404 or 409. */
function readProposal(db, contentId, id) {
  const job = getJob(db, id);
  if (!job || job.type !== JOB_TYPE || job.payload?.contentId !== contentId) throw notFound('That suggestion');
  if (job.status !== 'succeeded') throw notReady();
  const parsed = storedProposal.safeParse(job.result);
  if (!parsed.success) throw unreadable();
  return parsed.data;
}

/** Do the words that a stored word cut names by number still read as they did? */
const sameWords = ({ said, command }, takes) => said === undefined || said === sha256(wordsOut(takes[command.takeId]?.words ?? [], command.ranges[0]));

/** 'accepted', 'skipped' or null: what the creator did with the proposal (the audit log keeps it; no table of its own). */
function usedAs(db, contentId, id) {
  const row = db.get("SELECT action FROM audit_log WHERE target = ? AND action IN ('editor.proposal.accept', 'editor.proposal.skip') AND json_extract(details_json, '$.proposalId') = ? ORDER BY id DESC LIMIT 1", contentId, id);
  if (!row) return null;
  return row.action === 'editor.proposal.accept' ? 'accepted' : 'skipped';
}

/** The ticked items in the proposal's order; a number that is not an item of this proposal is a 422. */
function chosen(stored, pick) {
  const picked = stored.items.filter((it) => pick.includes(it.index)).sort((a, b) => a.index - b.index);
  if (picked.length !== pick.length) throw invalid('Choose changes that are in this suggestion');
  return picked;
}

/**
 * The ticked items checked again against the CURRENT draft and database. Returns their commands in the order to apply them, or throws: the billed route,
 * "no longer fits" with each reason and its item number, or "changed" when what comes out is not what was stored.
 */
function recheck(db, settings, contentId, draft, picked) {
  const ctx = proposalContext(db, settings, contentId, draft.project);
  const why = refusalFor(ctx);
  if (why) throw refused(why);
  const verdict = validateProposal({ items: picked.map((p) => ({ cmd: p.ask, why: p.why })), reply: '' }, draft.project, ctx);
  if (verdict.rejected.length > 0) throw noLongerFits(verdict.rejected.map((r) => ({ index: picked[r.index]?.index ?? null, reason: r.reason })));
  const same = verdict.accepted.length === picked.length && verdict.accepted.every((a) => canonicalJson(a.command) === canonicalJson(picked[a.index].command) && sameWords(picked[a.index], ctx.takes));
  if (!same) throw stale();
  return verdict.accepted.map((a) => a.command);
}

/**
 * Use the ticked items of proposal `proposalId` as ONE batch in the draft (one history step, one Undo), written by the AI with
 * the items' reasons. All or nothing, atomic with the checks. Returns the new draft plus { proposal: { id, picked } }.
 */
export function acceptProposal({ db, settings, contentId, proposalId: id, pick }) {
  assertEnabled(settings);
  const body = parseBody(acceptBody, { proposalId: id, pick });
  return db.tx(() => {
    const stored = readProposal(db, contentId, body.proposalId);
    if (usedAs(db, contentId, body.proposalId)) throw used();
    const draft = getEditorDraft(db, contentId);
    if (draft.stale || stored.baseVersionId !== draft.baseVersionId || stored.draftRev !== draft.rev) throw stale();
    const picked = chosen(stored, body.pick);
    const commands = recheck(db, settings, contentId, draft, picked);
    const next = commandsEditorDraft(db, contentId, { commands, by: 'ai', why: picked.map((p) => p.why).join('; '), expectedRev: draft.rev });
    db.audit('owner', 'editor.proposal.accept', contentId, { proposalId: body.proposalId, picked: picked.map((p) => p.index), rev: next.rev });
    return { ...next, proposal: { id: body.proposalId, picked: picked.map((p) => p.index) } };
  });
}

/** "Skip all": the proposal is marked as skipped (an audit row), the draft is not touched. */
export function skipProposal({ db, settings, contentId, proposalId: id }) {
  assertEnabled(settings);
  const body = parseBody(skipBody, { proposalId: id });
  return db.tx(() => {
    readProposal(db, contentId, body.proposalId);
    if (usedAs(db, contentId, body.proposalId)) throw used();
    db.audit('owner', 'editor.proposal.skip', contentId, { proposalId: body.proposalId });
    return { proposal: { id: body.proposalId, state: 'skipped' } };
  });
}

/** { state, draft, ctx }: 'accepted' / 'skipped' when used, 'stale' when the draft, the version or the words it cuts moved on, else 'ready' (with the draft and the context that were read). */
function stateOf(db, settings, contentId, id, stored) {
  const done = usedAs(db, contentId, id);
  if (done) return { state: done };
  try {
    const draft = getEditorDraft(db, contentId);
    if (draft.stale || stored.baseVersionId !== draft.baseVersionId || stored.draftRev !== draft.rev) return { state: 'stale' };
    const ctx = proposalContext(db, settings, contentId, draft.project);
    return stored.items.every((item) => sameWords(item, ctx.takes)) ? { state: 'ready', draft, ctx } : { state: 'stale' };
  } catch {
    return { state: 'stale' };
  }
}

/** The P1 diff of ONE stored item alone on the draft (its change applied to the draft's project), as plain text; null when it cannot be made. */
function itemDiff(item, draft, ctx, diffCtx) {
  try {
    const after = projectAfter(item.ask, item.why, draft.project, ctx);
    return after ? plainStrings(diffProjects(draft.project, after, fitContext(diffCtx, draft.project))) : null;
  } catch {
    return null;
  }
}

/**
 * One diff (or null) per stored item of a READY proposal under the size bound, made at read time and never stored. The context is
 * the one a new request gets and the one the history detail uses; any failure gives no diffs, never an error.
 */
function itemDiffs(db, contentId, stored, { draft, ctx }, resultBytes) {
  if (resultBytes > DIFF_MAX_RESULT_BYTES) return [];
  try {
    // The history context has no caption cues, so a caption change would have no old wording: the cues the checks ran on are added.
    const cues = shownCues(ctx).map(({ start, end, text }) => ({ start, end, text: text.slice(0, 400) }));
    const diffCtx = { ...historyContext(db, contentId, draft.baseVersionId), cues };
    return stored.items.slice(0, MAX_ITEMS).map((item) => itemDiff(item, draft, ctx, diffCtx));
  } catch {
    return [];
  }
}

/**
 * The latest proposal of the video for the screen: { status: 'none' }, or { id, status, request, at } plus `error` for a failed
 * job, or `state` ('ready' | 'stale' | 'accepted' | 'skipped') and `proposal` { baseVersionId, draftRev, items: [{ index, kind,
 * why, flags, command, diff? }], skipped, reply, by, model, truncated } for a finished one. `diff` is the P1 diff items of that
 * one change alone, only for a ready proposal, left out of an item whose diff cannot be made. Read-only.
 */
export function proposalView(db, contentId, settings = {}) {
  const job = db.get("SELECT * FROM jobs WHERE type = ? AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", JOB_TYPE, contentId);
  if (!job) return { status: 'none' };
  // The request is shown as plain text (markup, links, paths and keys removed); the stored one stays as it was typed.
  const head = { id: job.id, status: job.status, request: plainText(String(parseJson(job.payload_json, {}).request ?? ''), REQUEST_MAX), at: job.finished_at ?? job.created_at };
  if (job.status !== 'succeeded') return job.last_error ? { ...head, error: job.last_error } : head;
  const parsed = storedProposal.safeParse(parseJson(job.result_json, null));
  if (!parsed.success) return { ...head, status: 'failed', error: unreadable().message };
  const { items, ...rest } = parsed.data;
  const { state, ...read } = stateOf(db, settings, contentId, job.id, parsed.data);
  const diffs = state === 'ready' ? itemDiffs(db, contentId, parsed.data, read, Buffer.byteLength(job.result_json ?? '')) : [];
  return { ...head, state, proposal: { ...rest, items: items.map(({ index, command, why, flags }, i) => ({ index, kind: command?.type ?? null, why, flags, command, ...(diffs[i] ? { diff: diffs[i] } : {}) })) } };
}
