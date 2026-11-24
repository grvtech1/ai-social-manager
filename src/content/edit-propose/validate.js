// R5 P3a (plan 3, "Validation layers"): what the model answered is checked here, and only what passes is ever a command.
// validateProposal(raw, project, ctx) -> { accepted: [{ index, command, why, flags }], rejected: [{ index, reason }], reply }.
// It never throws and changes nothing it is given. Layers, per item, in this order: forbidden names (publish, approve,
// settings, files, prototype keys, size) -> the strict schema -> aliases back to real ids -> bounds against the real take
// words and cues (hook and call to action untouched, at most a quarter of the spoken time cut, captions spelling only)
// -> duplicates and contradictions -> a dry run of the editor's own `applyEditorCommand` on a clone. Index null is a
// reason about the whole answer. A reason with markup, a link or a path is refused, and every reason shown is plain text.
//
// MOVING A POINT. The editor refuses point.move (and remove, split, duplicate) on a recording whose picture and voice must
// stay in order: `assertMovableRecording(db, id, pkg)` in edit-drafts.js, which needs the database. This module is pure and
// cannot call it, so it fails closed: a point.move is accepted only when ctx.pointOrderFixed === false (policy.js
// movesAllowed); missing, true, or anything else refuses every point.move, and inputs.js / prompt.js then do not offer it.
// P3b MUST call assertMovableRecording for every accepted point.move at accept time, as commandEditorDraft does, and set
// ctx.pointOrderFixed from its answer before it validates. Nothing here replaces that check.
import { AppError } from '../../core/errors.js';
import { canonicalJson } from '../../core/util.js';
import { applyEditorCommand, parseEditorCommand, sameProject } from '../edit-project.js';
import { aliasesFor, resolveCommand } from './aliases.js';
import { shownCues, visibleTakes } from './inputs.js';
import { CHECK_AGAINST_VOICE, MAX_CUT_SHARE, MAX_ITEMS, MAX_LINES, MAX_NEST, MAX_NODES, MAX_POINTS, REASON_MAX, REPLY_MAX, movesAllowed, refusalFor } from './policy.js';
import { proposalItemSchema } from './schema.js';
import { isPlainCaption, isSpellingOnly, plainText } from './text.js';

const SHAPE_REASON = 'The answer was not in the expected shape';
const TOO_BIG = 'This suggestion is too large or too deeply nested';
const FORBIDDEN = 'Suggestions can never publish, approve, schedule, change settings or touch files, accounts or other versions';
const BAD_NAME = 'This suggestion uses a name that is not allowed';
const ESTIMATED = 'Those words have estimated timing, not measured: a cut there could land in the wrong place';
const FIXED_ORDER = 'The points of this recording stay in their recorded order: change the order with takes, not with a suggestion';
const AFTER_MOVE = 'A trim counts points by their number, and an earlier move in this answer changed the order: ask for the trim on its own';
const POLLUTION = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_NAME = /publish|approv|schedul|setting|upload|delet|secret|token|passw|api_?key|account|login|branch|identity|provider|asset|file|path|url|version|render|job|\bmain\b/i;
const EPSILON = 0.001;

const isObject = (v) => v !== null && typeof v === 'object';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const no = (index, reason) => ({ index, reason: plainText(reason, 200) });
const outcome = (accepted, rejected, reply) => ({ accepted, rejected, reply });
const reasonOf = (err) => (err instanceof AppError ? err.message : 'This change does not fit the project');

/** A reason this value must be refused for by name (prototype keys, publish/approve/settings/file names), size or depth; else null. */
function nameProblem(root) {
  const stack = [[root, 0]];
  let seen = 0;
  while (stack.length > 0) {
    const [value, depth] = stack.pop();
    if (!isObject(value)) continue;
    const keys = Object.keys(value);
    seen += keys.length + 1;
    if (depth > MAX_NEST || seen > MAX_NODES) return TOO_BIG;
    for (const key of keys) {
      if (POLLUTION.has(key)) return BAD_NAME;
      if (FORBIDDEN_NAME.test(key) || (key === 'type' && typeof value[key] === 'string' && FORBIDDEN_NAME.test(value[key]))) return FORBIDDEN;
      stack.push([value[key], depth + 1]);
    }
  }
  return null;
}

function envelopeProblem(raw) {
  if (!isObject(raw) || Array.isArray(raw) || !Array.isArray(raw.items)) return SHAPE_REASON;
  const other = Object.keys(raw).find((key) => key !== 'items' && key !== 'reply');
  if (other === undefined) return null;
  return nameProblem({ [other]: 1 }) ?? 'The answer had fields that suggestions do not use';
}

function schemaReason(error) {
  const issue = error.issues[0];
  if (issue.code === 'invalid_union') return 'That kind of change is not allowed in suggestions';
  if (issue.code === 'unrecognized_keys') return `This change has fields it cannot have: ${plainText(issue.keys.join(', '), 60)}`;
  const where = issue.path.join('.').replace(/^cmd\./, '');
  const message = issue.message.replace(/>=\s*/g, 'at least ').replace(/<=\s*/g, 'at most ').replace(/>\s*/g, 'more than ').replace(/<\s*/g, 'less than ');
  return where ? `${where}: ${message}` : message;
}

/** The facts the checks need, from the project and the context: the same takes, cues and aliases the model was shown. */
function worldOf(project, ctx) {
  const pkg = project?.package;
  if (!Array.isArray(pkg?.scenes) || pkg.scenes.length === 0) return null;
  const takes = visibleTakes(project, ctx);
  const scenes = pkg.scenes.slice(0, MAX_POINTS);
  const plan = pkg.takePlan;
  const windows = (Array.isArray(plan?.points) ? plan.points : []).filter((w) => typeof w?.sceneId === 'string' && finite(w.start) && finite(w.end) && w.end > w.start).map((w) => ({ sceneId: w.sceneId, takeId: w.takeId, start: w.start, end: w.end }));
  const lines = (Array.isArray(plan?.lines) ? plan.lines.slice(0, MAX_LINES) : []).filter((l) => typeof l?.id === 'string');
  const guarded = scenes.flatMap((s, i) => (i === 0 || s?.role === 'hook' ? [[s.id, 'the hook']] : s?.role === 'cta' ? [[s.id, 'the call to action']] : []));
  const spokenS = windows.filter((w) => typeof w.takeId === 'string').reduce((sum, w) => sum + (w.end - w.start), 0);
  return {
    aliases: aliasesFor(project, takes.map((t) => t.id)),
    takes: new Map(takes.map((t) => [t.id, t])),
    scenes, windows, cues: shownCues(ctx),
    lines: new Map(lines.map((l) => [l.id, l])),
    guarded: new Map(guarded),
    cutLimitS: MAX_CUT_SHARE * spokenS,
    durationS: finite(ctx.durationS) ? ctx.durationS : null,
    moveAllowed: movesAllowed(ctx),
    captionSource: typeof ctx.captionSource === 'string' ? ctx.captionSource : null,
  };
}

const span = (from, to) => (finite(from) && finite(to) && to > from ? to - from : 0);
const touched = (world, takeId, from, to) => world.windows.filter((w) => w.takeId === takeId && world.guarded.has(w.sceneId) && from < w.end && to > w.start).map((w) => world.guarded.get(w.sceneId))[0] ?? null;
const touches = (what) => ({ reason: `This change touches ${what}` });
const plainCheck = (command) => ({ command, context: {}, cutS: 0, flags: [] });

function lineCheck(command, world) {
  const line = world.lines.get(command.lineId);
  if (!line) return { reason: 'That script line does not exist' };
  if (command.decision !== null && world.guarded.has(line.sceneId)) return touches(world.guarded.get(line.sceneId));
  return { ...plainCheck(command), cutS: command.decision === 'drop' ? span(line.start, line.end) : 0 };
}

function excludeCheck(command, world) {
  const take = world.takes.get(command.takeId);
  const { firstWord, lastWord } = command;
  if (!take) return { reason: 'That take has no words to cut' };
  if (lastWord < firstWord) return { reason: 'The cut ends before it starts' };
  if (lastWord >= take.words.length) return { reason: `Word ${lastWord} is not in the words listed (0-${take.words.length - 1})` };
  const [from, to] = [take.words[firstWord].start, take.words[lastWord].end];
  if (!(to > from)) return { reason: 'The cut ends before it starts' };
  if (take.words.slice(firstWord, lastWord + 1).some((w) => w.est)) return { reason: ESTIMATED };
  if (to > take.limitS + EPSILON) return { reason: 'The cut is outside the take' };
  const guard = touched(world, command.takeId, from, to);
  if (guard) return touches(guard);
  return { ...plainCheck(command), context: { takeWords: take.words, takeLimit: take.limitS }, cutS: to - from };
}

function trimCheck(command, world) {
  const scene = world.scenes[command.sceneIndex];
  if (!scene) return { reason: 'That point does not exist' };
  if (world.guarded.has(scene.id)) return touches(world.guarded.get(scene.id));
  const win = world.windows.find((w) => w.sceneId === scene.id);
  const take = win ? world.takes.get(win.takeId) : null;
  if (!take) return { reason: 'This point has no take words to trim at' };
  const word = take.words[command.wordIndex];
  if (!word) return { reason: `Word ${command.wordIndex} is not in the words listed` };
  if (word.est) return { reason: ESTIMATED };
  const cutS = command.side === 'end' ? span(word.end, win.end) : span(win.start, word.start);
  if (cutS <= 0) return { reason: 'The trim would cut nothing' };
  return { ...plainCheck(command), context: { trimTakeId: win.takeId, trimWords: take.words, trimPointStart: win.start, trimPointEnd: win.end }, cutS };
}

function captionCheck(command, world) {
  if (world.cues.length === 0) return { reason: 'Render the video first, then edit captions' };
  const cue = world.cues[command.cueIndex];
  if (!cue) return { reason: `Caption ${command.cueIndex} does not exist` };
  if (command.text === cue.text.trim()) return { reason: 'Already so: the caption says this' };
  if (!isPlainCaption(command.text)) return { reason: 'Caption text must stay plain text: no markup, tags, links or hidden characters' };
  if (!isSpellingOnly(cue.text, command.text)) return { reason: 'AI changed what you said: suggestions may only fix spelling' };
  const timed = { ...command, startMs: Math.round(cue.start * 1000), endMs: Math.round(cue.end * 1000) };
  return { ...plainCheck(timed), context: { cues: world.cues, duration: world.durationS, captionSource: world.captionSource }, flags: [CHECK_AGAINST_VOICE] };
}

const CHECKS = { 'line.decision': lineCheck, 'take.exclude': excludeCheck, 'trim.atWord': trimCheck, 'caption.override': captionCheck };

/** Bounds against the real timeline, then the editor's own schema on the finished command: { command, context, cutS, flags } or { reason }. */
function prepare(command, world) {
  const checked = (Object.hasOwn(CHECKS, command.type) ? CHECKS[command.type] : plainCheck)(command, world);
  if (checked.reason) return checked;
  try {
    return { ...checked, command: parseEditorCommand(checked.command) };
  } catch (err) {
    return { reason: reasonOf(err) };
  }
}

const BY_ID = { 'point.move': (c) => [`move:${c.sceneId}`], 'line.decision': (c) => [`line:${c.lineId}`], 'scene.layout': (c) => [`layout:${c.sceneId}`], 'caption.override': (c) => [`caption:${c.cueIndex}`], 'trim.atWord': (c) => [`trim:${c.sceneIndex}:${c.side}`] };
const BY_FIELD = new Set(['pace.set', 'pauses.set', 'music.set', 'sfx.set']);

/** What a command decides, so that two that decide the same thing differently are seen: one key per id, or per control. */
function targetsOf(command) {
  if (Object.hasOwn(BY_ID, command.type)) return BY_ID[command.type](command);
  return BY_FIELD.has(command.type) ? Object.keys(command).filter((k) => k !== 'type').map((k) => `${command.type}:${k}`) : [];
}

function conflictReason(command, seen) {
  const canonical = canonicalJson(command);
  const twin = seen.find((s) => s.canonical === canonical);
  if (twin) return `Already suggested in change ${twin.index + 1}`;
  const keys = targetsOf(command);
  const clash = seen.find((s) => s.keys.some((k) => keys.includes(k)));
  return clash ? `Contradicts change ${clash.index + 1}` : null;
}

function dryRun(project, prepared) {
  try {
    const { project: next, command } = applyEditorCommand(project, prepared.command, prepared.context);
    return sameProject(project, next) ? { reason: 'Already so: this change does nothing' } : { next, command };
  } catch (err) {
    return { reason: reasonOf(err) };
  }
}

// A trim names its point by number. The number was checked against the order the model was shown, and it will land on the
// order after the earlier changes of this answer: when a move changed it, the two can differ, so the trim is refused.
const orderChanged = (project, world) => world.scenes.some((s, i) => project.package.scenes[i]?.id !== s.id);

/** One item: { reason } or { project, command, why, flags, cutS, keys, canonical }. */
function judge(item, state, world) {
  const forbidden = nameProblem(item);
  if (forbidden) return { reason: forbidden };
  const parsed = proposalItemSchema.safeParse(item);
  if (!parsed.success) return { reason: schemaReason(parsed.error) };
  const why = plainText(parsed.data.why, REASON_MAX);
  if (why === '') return { reason: 'The reason must say something in plain text' };
  if (parsed.data.cmd.type === 'point.move' && !world.moveAllowed) return { reason: FIXED_ORDER };
  const resolved = resolveCommand(parsed.data.cmd, world.aliases);
  if (resolved.reason) return resolved;
  if (resolved.command.type === 'trim.atWord' && orderChanged(state.project, world)) return { reason: AFTER_MOVE };
  const prepared = prepare(resolved.command, world);
  if (prepared.reason) return prepared;
  const conflict = conflictReason(prepared.command, state.seen);
  if (conflict) return { reason: conflict };
  if (state.cutS + prepared.cutS > world.cutLimitS + 1e-9) return { reason: 'Too much cut: suggestions may remove at most a quarter of the spoken time' };
  const ran = dryRun(state.project, prepared);
  if (ran.reason) return ran;
  return { project: ran.next, command: ran.command, why, flags: prepared.flags, cutS: prepared.cutS };
}

function step(state, item, index, world) {
  const done = judge(item, state, world);
  if (done.reason) return { ...state, rejected: [...state.rejected, no(index, done.reason)] };
  const seen = [...state.seen, { index, canonical: canonicalJson(done.command), keys: targetsOf(done.command) }];
  const accepted = [...state.accepted, { index, command: done.command, why: done.why, flags: done.flags }];
  return { accepted, rejected: state.rejected, project: done.project, seen, cutS: state.cutS + done.cutS };
}

function check(raw, project, ctx) {
  const refusal = refusalFor(ctx);
  if (refusal) return outcome([], [no(null, refusal)], '');
  const shape = envelopeProblem(raw);
  if (shape) return outcome([], [no(null, shape)], '');
  const world = worldOf(project, ctx);
  if (!world) return outcome([], [no(null, 'The project could not be read')], '');
  const looked = raw.items.slice(0, MAX_ITEMS);
  const end = looked.reduce((state, item, index) => step(state, item, index, world), { accepted: [], rejected: [], project, seen: [], cutS: 0 });
  const ignored = raw.items.length - looked.length;
  const rejected = ignored > 0 ? [...end.rejected, no(MAX_ITEMS, `${ignored} more changes were ignored: at most ${MAX_ITEMS} at a time`)] : end.rejected;
  return outcome(end.accepted, rejected, typeof raw.reply === 'string' ? plainText(raw.reply, REPLY_MAX) : '');
}

/**
 * Check what the model answered against the project. `ctx`: { createdBy, aiMode, imported, durationS, captionSource,
 * cues: [{ start, end, text }] (seconds), takes: { [takeId]: { words: [{ text, start, end }], limitS } } }.
 */
export function validateProposal(raw, project, ctx) {
  try {
    return check(raw, project, ctx);
  } catch {
    return outcome([], [no(null, 'The suggestions could not be read')], '');
  }
}
