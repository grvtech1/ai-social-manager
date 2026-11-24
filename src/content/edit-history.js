// The command log of an editor draft (the commands_json column) as pure helpers: no database, clock or randomness.
// One entry = one command with the whole project before and after it. A BATCH (several commands applied together, such as
// the items he accepts from one AI proposal) is stored as ordinary entries that share one `batch.id`, and undo/redo move
// over the whole run in one step. Why ordinary entries and not one big one: code from before this phase reads each of
// them as a plain entry (its own decode refuses any entry whose command is not one of today's kinds, and a refused draft
// is lost work), so rolling the code back never strands an unapplied draft. Entries may also carry `by` ('owner' | 'rules' |
// 'ai') and a short plain-text `why`; older entries have neither and read as the owner's. Nothing here changes the schema.
import { diffProjects } from './edit-diff/index.js';
import { checkContextFits } from './edit-diff/context.js';
import { parseEditorCommand } from './edit-project.js';
import { AppError, invalid } from '../core/errors.js';

export const MAX_HISTORY = 60;
export const MAX_DRAFT_BYTES = 8 * 1024 * 1024;
/** The plan's most items in one AI proposal (and so in one batch). */
export const MAX_BATCH = 12;
export const MAX_WHY = 160;
export const AUTHORS = Object.freeze(['owner', 'rules', 'ai']);

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const entryBytes = (entry) => Buffer.byteLength(JSON.stringify(entry)) + 1; // + the comma between entries
const batchIdOf = (entry) => (typeof entry?.batch?.id === 'string' && entry.batch.id ? entry.batch.id : null);

/** The check decode() always made of every saved entry. A plain Error: decode turns it into the resettable conflict. */
export function checkEntries(entries) {
  for (const entry of entries) {
    if (!entry?.before?.package || !entry?.after?.package || typeof entry.at !== 'string') throw new Error('invalid history');
    parseEditorCommand(entry.command);
  }
}

/** A reason as plain one-line text of at most MAX_WHY characters: tags, angle brackets and control characters are removed. */
export function cleanWhy(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid('The reason must be plain text');
  const text = value.replace(/<\/?[a-zA-Z!][^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? [...text].slice(0, MAX_WHY).join('').trim() : null;
}

/** The same error with the failing command's place in the list: "Command 3 of 4 failed: ..." (details.commandIndex is zero-based). */
export function failedAt(index, total, error) {
  if (!(error instanceof AppError)) return error;
  return new AppError(error.code, `Command ${index + 1} of ${total} failed: ${error.message}`, {
    status: error.status, hint: error.hint, retryable: error.retryable, details: { commandIndex: index, cause: error.details },
  });
}

/** A batch request checked at the boundary: 1 to MAX_BATCH commands, each parsed by the editor schema, a known author, a clean reason. */
export function checkBatch(input) {
  const { commands, by, why } = input ?? {};
  if (!Array.isArray(commands) || commands.length < 1 || commands.length > MAX_BATCH) throw invalid(`Send between 1 and ${MAX_BATCH} editor commands`);
  if (!AUTHORS.includes(by)) throw invalid('Say who made this change: owner, rules or ai');
  const parsed = commands.map((command, i) => {
    try { return parseEditorCommand(command); } catch (error) { throw failedAt(i, commands.length, error); }
  });
  return { commands: parsed, by, why: cleanWhy(why) };
}

/** Log entries for the steps of one batch: ordinary entries with the same time, author, reason and batch id. */
export function batchEntries(steps, { by, why, at, batchId }) {
  return steps.map(({ command, before, after }) => ({ command, before, after, at, by, ...(why ? { why } : {}), batch: { id: batchId } }));
}

/** The undo steps of a log as [{ id, start, end }]: a plain entry is a step, so is each run of neighbours sharing a batch id. */
export function groupSteps(entries) {
  return entries.reduce((steps, entry, i) => {
    const id = batchIdOf(entry);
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

function stepItem(entries, { start, end }, cursor) {
  const first = entries[start];
  const kinds = entries.slice(start, end).map((entry) => entry.command.type);
  return { type: kinds[0], at: first.at, applied: end <= cursor, by: authorOf(first), why: whyOf(first), commandKinds: kinds };
}

/** The cheap list for the API, one item per step: type (its first command), at, applied, by, why, commandKinds. Never reads a snapshot. */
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
function fitContext(ctx, before) {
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
  const items = diffProjects(before, entries[step.end - 1].after, fitContext(ctx, before));
  return { index, ...stepItem(entries, step, cursor), summary: summarize(items) };
}
