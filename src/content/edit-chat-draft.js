// R5 P4 (decision D2): the AI Edit chat with settings.aiEdit.proposals ON. A request the RULES understand ("point 3 full screen", "point 2
// face only", his pace, pauses and lines) goes straight into the editor draft as ONE batch by 'rules': it shows in the draft's history,
// one Undo takes it back, and no version, render or join job is made. A request the rules cannot read becomes a PROPOSAL (the P3b job,
// through its own request function): nothing changes until he ticks items in the editor. A baked reel is refused for both, the billed
// route only for the proposal, each with the P3 reason; a live video (approved, scheduled, published) is refused as before. This file
// never saves a version, applies the draft or queues anything but that propose job (edit-chat-rewire-static.test.js).
import { recordDecision } from '../analytics/edit-learning.js';
import { AppError, conflict } from '../core/errors.js';
import { truncate } from '../core/util.js';
import { evidenceByIds } from '../research/evidence.js';
import { pointContexts, ruleChoice } from '../scripting/storyboard.js';
import { layoutStep, takesCommands } from './edit-chat-commands.js';
import { opValue, parseTakesRequest, takesReply } from './edit-chat-takes.js';
import { commandsEditorDraft, draftAsIs, getEditorDraft } from './edit-drafts.js';
import { baseFacts } from './edit-propose/context.js';
import { refused, requestProposal } from './edit-propose/job.js';
import { refusalFor } from './edit-propose/policy.js';
import { editablePackage } from './presenter-actions.js';
import { pauseScalesOf } from './story-plan.js';

const DRAFTED = 'added to your draft. You can undo it in the editor under Changes.';
const WHERE = 'Suggestions will appear in the editor under Changes.';
const NOTHING = 'Nothing was changed.';

/** The pace and pauses the video has now (the plan's own, else the app's), as parseTakesRequest reads them. */
const takesNow = (pkg, settings) => ({ speed: pkg.takePlan?.speed ?? settings.aiEdit?.speed ?? 1, pauseScale: pkg.takePlan?.pauseScale ?? settings.aiEdit?.pauseScale ?? 1, pauseScales: pauseScalesOf(pkg.takePlan, settings) });
/** The editor's refusal without its "Command 1 of 1 failed: " prefix (a chat request is one or two commands, never a list he wrote). */
const plainReason = (error) => error.message.replace(/^Command \d+ of \d+ failed: /, '');
const record = (db, contentId, request, by, extra) => recordDecision(db, contentId, 'chat', { text: truncate(request, 200), by, ...extra });

/**
 * The commands as ONE batch by the rules, written against the revision of `draft` (the one the chat read): a draft that moved on
 * meanwhile is a conflict and nothing is applied. Returns the new draft; its `rev` is the old one when the commands changed nothing.
 */
export function applyToDraft({ db, contentId, draft, commands, why }) {
  return commandsEditorDraft(db, contentId, { commands, by: 'rules', why, expectedRev: draft.rev });
}

/** "redo": the rules' own choice for the point. Only a choice that is his face can be drafted; a new page or card is made in the storyboard. */
function redoStep(db, pkg, scene, n) {
  const byId = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
  const { kind } = ruleChoice(pointContexts(pkg, byId).find((c) => c.scene.id === scene.id), { pkg, evidenceById: byId });
  if (kind === 'face') return layoutStep({ op: 'face', sceneId: scene.id }, scene, n);
  return { error: `point ${n}: the rules would choose a ${kind} for it. A new picture for a point is made in AI Edit → Storyboard, not in the draft.` };
}

/** What a step or a refused batch comes to: the reply the chat gives and the job stores. */
const said = (by, reply, extra = {}) => ({ by, reply, changed: [], errors: [], ...extra });

/** Put `commands` in the draft: { next } (the new draft) or { error } when the editor refuses them in its own plain words; a conflict is thrown. */
function drafted(ctx, commands, why) {
  try {
    return { next: applyToDraft({ db: ctx.db, contentId: ctx.contentId, draft: ctx.draft, commands, why }) };
  } catch (error) {
    if (error instanceof AppError && error.code === 'validation_failed') return { error: plainReason(error) };
    throw error;
  }
}

/** A layout request (show / face / redo) on one point: drafted, or said why not. parseRequest gives exactly one op. */
function layoutToDraft(ctx, op) {
  const { db, contentId, request, draft } = ctx;
  const pkg = draft.project.package;
  const index = pkg.scenes.findIndex((s) => s.id === op.sceneId);
  const step = op.op === 'redo' ? redoStep(db, pkg, pkg.scenes[index], index + 1) : layoutStep(op, pkg.scenes[index], index + 1);
  const made = step.command ? drafted(ctx, [step.command], step.why) : step;
  const error = made.error ?? null;
  const done = Boolean(made.next);
  record(db, contentId, request, 'rules', { ops: [op.op], changed: done ? 1 : 0, errors: error ? 1 : 0 });
  if (done) return said('rules', `${step.why}: ${DRAFTED}`, { changed: [index + 1], draftRev: made.next.rev });
  if (error) return said('rules', NOTHING, { errors: [error] });
  return said('rules', step.same);
}

/** A takes request (pace, pauses, lines): drafted, or asked back / refused in the old words. */
function takesToDraft(ctx, takes) {
  const { db, settings, contentId, request, draft } = ctx;
  if (!takes.ops) {
    record(db, contentId, request, 'rules', { ops: [], changed: 0, errors: 0, ...(takes.ask ? { asked: true } : {}) });
    return said('rules', takes.ask ?? takes.refuse);
  }
  const commands = takesCommands(takes.ops, draft.project.package.takePlan, settings);
  const made = commands.length ? drafted(ctx, commands, takesReply(takes.ops)) : {}; // "1x" at 1x asks for nothing
  record(db, contentId, request, 'rules', { ops: takes.ops.map(opValue), changed: made.next ? 1 : 0, errors: made.error ? 1 : 0 });
  if (made.next) return said('rules', `${takesReply(takes.ops)}: ${DRAFTED}`, { draftRev: made.next.rev });
  return said('rules', NOTHING, { errors: made.error ? [made.error] : [] });
}

/** A request the rules cannot read: the P3b propose job (a running one is handed back). Nothing is changed. */
function proposalInstead({ db, settings, contentId, request, asked }) {
  const { versionId: baseVersionId, ...seen } = asked ?? {};
  const queued = requestProposal(db, settings, contentId, { request, attempt: 1, seen: { ...seen, baseVersionId } });
  if (!queued.alreadyRunning) record(db, contentId, request, 'ai', { ops: [], changed: 0, errors: 0, proposed: true });
  const reply = queued.alreadyRunning ? `Suggestions are already being prepared. ${WHERE}` : `Preparing suggestions. ${WHERE} Nothing changes until you tick the ones you want.`;
  return said('ai', reply, { proposal: queued });
}

/**
 * Job 'content.edit_chat' with the switch on. `asked`: what his order was about when he sent it (askedNow, and the number of the draft). `parseRequest` is edit-chat.js's own rules reader (passed in, so the two files do not
 * import each other). Returns { by, reply, changed: [point numbers], errors, draftRev?, proposal? }. Throws plain errors: a live video,
 * a baked reel (P3 reason), the billed route for a proposal (P3 reason), a draft older than the saved version, a draft that moved
 * on since he sent his order, also for a step the rules make, an unreadable draft.
 */
export function chatToDraft({ db, settings, contentId, request, asked = null, parseRequest }) {
  editablePackage(db, contentId, { draft: true }); // a live video is refused, as the chat always did
  // The rules cost no AI: here only what the version is (a baked reel) is checked; the billed route is refused by requestProposal.
  const { aiMode: _billed, ...origin } = baseFacts(db, settings, contentId);
  const why = refusalFor(origin);
  if (why) throw refused(why);
  const before = draftAsIs(db, contentId)?.rev ?? 0; // as his page showed it: reading it for a step may give it a new number (a version from another page)
  if (asked && asked.draftRev !== undefined && asked.draftRev !== before) throw conflict('Your edit changed while this waited. Nothing was changed.', 'Look at it as it is now, then ask once more.');
  const draft = getEditorDraft(db, contentId);
  if (draft.stale) throw conflict('A newer saved version is available', 'Reset the draft to the newest version, then ask again.');
  const ctx = { db, settings, contentId, request, asked: asked && { ...asked, draftRev: draft.rev }, draft };
  const pkg = draft.project.package;
  const takes = parseTakesRequest(request, pkg, takesNow(pkg, settings));
  if (takes) return takesToDraft(ctx, takes);
  const ops = parseRequest(request, pkg);
  return ops ? layoutToDraft(ctx, ops[0]) : proposalInstead(ctx);
}
