// The command log of an editor draft (the commands_json column) as pure helpers: no database, clock or randomness.
// One entry = one command with the whole project before and after it. A BATCH (several commands applied together, such as
// the items he accepts from one AI proposal) is ONE entry too: `command` is its first command, `before` the first command's
// before, `after` the last command's after, plus `batch: { id, commands, kinds }` (the plan's shape, R5 2.4). So a batch
// costs one of the 60 slots and two snapshots, and undo/redo move one entry. Code from before this phase reads such an
// entry as a plain one (its decode checks only command, before, after and at and ignores other keys), so rolling the code
// back never strands an unapplied draft: its undo and redo go to the project before and after the whole batch. Entries may
// also carry `by` ('owner' | 'rules' | 'ai') and a short plain-text `why`; older entries have neither and read as the
// owner's. Nothing here changes the schema.
import { diffProjects } from './edit-diff/index.js';
import { openingItem } from './edit-diff/other.js';
import { checkContextFits } from './edit-diff/context.js';
import { parseEditorCommand } from './edit-project.js';
import { namesAfter } from './opening.js';
import { AppError, invalid } from '../core/errors.js';

export const MAX_HISTORY = 60;
export const MAX_DRAFT_BYTES = 8 * 1024 * 1024;
/** The plan's most items in one AI proposal (and so in one batch). */
export const MAX_BATCH = 12;
/** Captions he changes together: one word he spells right, in every sentence that holds it (package-schema.js: a video keeps 200 of them). */
export const MAX_CAPTIONS = 200;
const mostOf = (commands, by) => (by === 'owner' && Array.isArray(commands) && commands.every((c) => c?.type === 'caption.line') && commands.length ? MAX_CAPTIONS : MAX_BATCH);
export const MAX_WHY = 160;
export const AUTHORS = Object.freeze(['owner', 'rules', 'ai']);

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const entryBytes = (entry) => Buffer.byteLength(JSON.stringify(entry)) + 1; // + the comma between entries
// A draft from an earlier build of this phase stored a batch as N plain entries that share `batch.id` and have no
// `batch.commands`. None exist in production (nothing called commandsEditorDraft yet): this tolerant read keeps such a run
// one undo step, and is the only reason the log is still read as steps.
const legacyBatchId = (entry) => (typeof entry?.batch?.id === 'string' && entry.batch.id && !Array.isArray(entry.batch.commands) ? entry.batch.id : null);

/** The check decode() always made of every saved entry. A plain Error: decode turns it into the resettable conflict. */
export function checkEntries(entries) {
  for (const entry of entries) {
    if (!entry?.before?.package || !entry?.after?.package || typeof entry.at !== 'string') throw new Error('invalid history');
    parseEditorCommand(entry.command);
  }
}

// Characters with no width or that turn the text around: bidi marks and overrides, zero-width spaces and joiners, the BOM.
const INVISIBLE = /[\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

/** A reason as plain one-line text of at most MAX_WHY characters: tags, angle brackets, control and invisible characters are removed; null when nothing is left. */
export function cleanWhy(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid('The reason must be plain text');
  const text = value.replace(INVISIBLE, '').replace(/<\/?[a-zA-Z!][^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? [...text].slice(0, MAX_WHY).join('').trim() : null;
}

/** The same error with the failing command's place in the list: "Command 3 of 4 failed: ..." (details.commandIndex is zero-based). */
export function failedAt(index, total, error) {
  if (!(error instanceof AppError)) return error;
  return new AppError(error.code, `Command ${index + 1} of ${total} failed: ${error.message}`, {
    status: error.status, hint: error.hint, retryable: error.retryable, details: { commandIndex: index, cause: error.details },
  });
}

// These two commands carry a file check made by the server (prepareEditorCommand), which a batch cannot hold.
const SINGLE_ONLY = new Set(['scene.clip', 'asset.relink']);

/** A batch request checked at the boundary: 1 to MAX_BATCH commands (his captions: MAX_CAPTIONS), each parsed by the editor schema, a known author, a clean reason. */
export function checkBatch(input) {
  const { commands, by, why } = input ?? {};
  const most = mostOf(commands, by);
  if (!Array.isArray(commands) || commands.length < 1 || commands.length > most) throw invalid(`Send between 1 and ${most} editor commands`);
  if (!AUTHORS.includes(by)) throw invalid('Say who made this change: owner, rules or ai');
  const parsed = commands.map((command, i) => {
    try {
      const checked = parseEditorCommand(command);
      if (SINGLE_ONLY.has(checked.type)) throw invalid('A change that needs its file checked (trim a clip or relink a file) cannot be part of a batch. Send it on its own.');
      return checked;
    } catch (error) { throw failedAt(i, commands.length, error); }
  });
  return { commands: parsed, by, why: cleanWhy(why) };
}

/** Markers only the server sets on a batch entry (never from a request): the AI first pass and its "Undo AI edit" inverse. */
export const BATCH_KINDS = Object.freeze(['ai-pass', 'ai-undo', 'cleanup', 'cleanup-undo', 'line-cut', 'line-cut-undo', 'roll']);

/** The ONE log entry of a batch whose effective steps are [{ command, before, after }]: the first command with the first before and the last after. */
export function batchEntry(steps, { by, why, at, batchId, kind = null }) {
  const commands = steps.map((step) => step.command);
  return { command: commands[0], before: steps[0].before, after: steps.at(-1).after, at, by, ...(why ? { why } : {}), ...(kind ? { kind } : {}), batch: { id: batchId, commands, kinds: commands.map((c) => c.type) } };
}

/** The undo steps of a log as [{ id, start, end }]: every entry is a step (a batch is one entry); only a legacy run sharing a batch id is one. */
export function groupSteps(entries) {
  return entries.reduce((steps, entry, i) => {
    const id = legacyBatchId(entry);
    const last = steps.at(-1);
    return id && last?.id === id ? [...steps.slice(0, -1), { ...last, end: i + 1 }] : [...steps, { id, start: i, end: i + 1 }];
  }, []);
}

/** Where undo (-1) or redo (+1) goes from `cursor`: { cursor, project } over a whole step, or null at either end. */
export function moveCursor(entries, cursor, direction) {
  const steps = groupSteps(entries);
  if (direction < 0) {
    const step = steps.find((s) => cursor > s.start && cursor <= s.end); // the step holding entry cursor - 1
    return step ? { cursor: step.start, project: entries[step.start].before } : null;
  }
  const step = steps.find((s) => cursor >= s.start && cursor < s.end); // the step holding entry cursor
  return step ? { cursor: step.end, project: entries[step.end - 1].after } : null;
}

/** Drops the oldest whole steps until the weights fit `limit`; the newest step always stays, even when it alone is too heavy. */
function trimOldest(entries, weigh, limit) {
  const weights = entries.map(weigh);
  const dropped = groupSteps(entries).slice(0, -1).reduce(
    (acc, step) => (acc.total > limit ? { total: acc.total - sum(weights.slice(step.start, step.end)), end: step.end } : acc),
    { total: sum(weights), end: 0 },
  );
  return dropped.end ? entries.slice(dropped.end) : entries;
}

/** The log after a new step: the redo branch (everything after the cursor) is gone, the oldest whole steps beyond MAX_HISTORY entries are gone. */
export function appendEntries(entries, cursor, added) {
  return trimOldest([...entries.slice(0, cursor), ...added], () => 1, MAX_HISTORY);
}

/** The log with the oldest whole steps dropped until the draft (project + log) fits MAX_DRAFT_BYTES; never the newest step. */
export function fitBytes(entries, projectBytes) {
  return trimOldest(entries, entryBytes, MAX_DRAFT_BYTES - projectBytes - 1); // 1 = the log's brackets
}

const authorOf = (entry) => (AUTHORS.includes(entry.by) ? entry.by : 'owner');
const whyOf = (entry) => (typeof entry.why === 'string' ? cleanWhy(entry.why) : null);

/** The kinds of a step's commands: the batch's stored kinds, else the types of its entries (a plain entry, or a legacy run). */
function kindsOf(entries, { start, end }) {
  const stored = entries[start].batch?.kinds;
  return Array.isArray(stored) && stored.length && stored.every((kind) => typeof kind === 'string') ? stored.slice(0, MAX_BATCH) : entries.slice(start, end).map((entry) => entry.command.type);
}

// Where a step acted, from its commands alone (of the snapshots only the one before another opening is read, for the names), so the list of changes can name the sentence.
const MAX_SPOTS = 60;
const inTake = (takeId, word) => (typeof takeId === 'string' && Number.isInteger(word) ? [{ takeId, word }] : []);
/** Another opening gives the sentences new names: one named before it is not the one with that name after it. */
const renames = (entry) => entry.command?.type === 'opening.use' && entry.command.kind !== 'straight';
/**
 * The spot with the name its sentence has in the draft now. `at`: the step's place in the log. A step he took back that came after an opening he took
 * back too has none: its name is not one of the draft's.
 */
function spotNow(spot, entries, at, cursor) {
  if (!spot.lineId) return [spot];
  if (at >= cursor) return entries.slice(cursor, at).some(renames) ? [] : [spot];
  return [{ lineId: entries.slice(at, cursor).filter(renames).reduce((id, { command, before }) => namesAfter(before.package, command.lineId)(id), spot.lineId) }];
}
function spotsOfCommand(command) {
  if (typeof command?.lineId === 'string') return [{ lineId: command.lineId }];
  if (Array.isArray(command?.lineIds)) return command.lineIds.filter((id) => typeof id === 'string').map((lineId) => ({ lineId }));
  if (command?.type === 'words.cut' && Array.isArray(command.ranges)) return command.ranges.flatMap((range) => inTake(command.takeId, range?.firstWord));
  return inTake(command?.takeId, command?.firstWord ?? command?.fromWord);
}
/** It puts something back instead of taking it out, so the list does not call it a cut. */
const putsBack = (command) => (command?.type === 'words.cut' && command.cut === false)
  || ((command?.type === 'line.decision' || command?.type === 'lines.decision') && command.decision === null)
  || (command?.type === 'speed.range' && command.speed === null);

function placeOfStep(entries, { start, end }, cursor) {
  const commands = entries.slice(start, end).flatMap((entry) => (Array.isArray(entry.batch?.commands) && entry.batch.commands.length ? entry.batch.commands : [entry.command]));
  const spots = [...new Map(commands.flatMap(spotsOfCommand).flatMap((spot) => spotNow(spot, entries, start, cursor)).map((spot) => [JSON.stringify(spot), spot])).values()].slice(0, MAX_SPOTS);
  return { ...(spots.length ? { spots } : {}), ...(commands.every(putsBack) ? { back: true } : {}) };
}

function stepItem(entries, step, cursor) {
  const first = entries[step.start];
  const kind = BATCH_KINDS.includes(first.kind) ? { kind: first.kind } : {};
  return { type: first.command.type, at: first.at, applied: step.end <= cursor, by: authorOf(first), why: whyOf(first), commandKinds: kindsOf(entries, step), ...kind,
    ...(['cleanup','line-cut','line-cut-undo'].includes(first.kind) && first.summary ? { summary: first.summary } : {}), ...placeOfStep(entries, step, cursor) };
}

/** The cheap list for the API, one item per step: type (its first command), at, applied, by, why, commandKinds, and where (spots, back: placeOfStep). */
export function historyItems(entries, cursor) {
  return groupSteps(entries).map((step) => stepItem(entries, step, cursor));
}

function summarize(items) {
  return { total: items.length, kinds: items.reduce((kinds, item) => ({ ...kinds, [item.kind]: (kinds[item.kind] ?? 0) + 1 }), {}), items };
}

/**
 * The diff context as far as it fits this step's `before`. The context is the render of the draft's BASE version, but a
 * later step's `before` may have lost points since (point.remove): then the render's points and length are left out and
 * the diff shows the take clock only. The history never refuses a step for that.
 */
export function fitContext(ctx, before) {
  try {
    checkContextFits(ctx, before.package.scenes);
    return ctx;
  } catch {
    const { scenes, duration, ...rest } = ctx;
    return rest;
  }
}

/** One step with its P1 diff (first before -> last after), or null when there is no such step. `ctx` is the diff context. */
export function stepDetail(entries, index, cursor, ctx) {
  const step = Number.isInteger(index) ? groupSteps(entries)[index] : undefined;
  if (!step) return null;
  const before = entries[step.start].before;
  const { after } = entries[step.end - 1];
  const items = renames(entries[step.start]) ? [openingItem(before.package, after.package)] : diffProjects(before, after, fitContext(ctx, before));
  return { index, ...stepItem(entries, step, cursor), summary: summarize(items) };
}
