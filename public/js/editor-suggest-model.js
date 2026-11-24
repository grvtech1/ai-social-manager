// R5 P5a: the model behind the Suggest edits panel. Pure: it turns what the server sends (GET /proposal, error answers) into
// plain view-models, so the views only draw them. No DOM, no network; nothing it is given is changed.
import { EDITOR_SUGGEST as S } from './strings.js';
import { commandSummary, diffSummary, own } from './editor-diff-lines.js';

export { commandSummary, diffSummary, formatClock, formatDelta, formatRange } from './editor-diff-lines.js';

export const SUGGEST_LIMITS = Object.freeze({ ASK_MIN: 3, ASK_MAX: 400, POLL_MS: 2000, SLOW_MS: 15000 });
// A job is watched for 5 minutes at most; after 30 s it is read every 5 s instead of every 2 s.
export const POLL_LIMITS = Object.freeze({ CAP_MS: 300000, BACKOFF_AFTER_MS: 30000, SLOW_POLL_MS: 5000 });

/** The wait before the next read of a job that has been watched for `elapsedMs`. */
export const pollDelay = (elapsedMs, { pollMs = SUGGEST_LIMITS.POLL_MS, backoffAfterMs = POLL_LIMITS.BACKOFF_AFTER_MS, slowPollMs = POLL_LIMITS.SLOW_POLL_MS } = {}) => (elapsedMs >= backoffAfterMs ? slowPollMs : pollMs);
const WHY_MAX = 200;
const TEXT_MAX = 300;
const VOICE_FLAG = 'check against voice';
const RUNNING = new Set(['queued', 'running', 'paused']);
const OVER = new Set(['stale', 'accepted', 'skipped']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fill = (template, n) => template.replace('{n}', () => String(n));
const cut = (value, max) => String(value ?? '').slice(0, max);

/** The request box text: trimmed, 3 to 400 characters. */
export function checkRequest(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text.length < SUGGEST_LIMITS.ASK_MIN) return { ok: false, message: S.requestShort };
  if (text.length > SUGGEST_LIMITS.ASK_MAX) return { ok: false, message: S.requestLong };
  return { ok: true, text };
}

// What the person can do after each error: ask again, wait, retry the same, untick, or nothing.
const NEXT = {
  suggest_stale: 'ask', suggest_used: 'ask', suggest_unreadable: 'ask', suggest_not_ready: 'wait', suggest_no_longer_fits: 'untick',
  suggest_ai_failed: 'retry', suggest_rate_limited: 'none', suggest_no_ai: 'none', suggest_refused: 'none', suggest_not_enabled: 'none',
};
// These two carry a sentence of their own that names the reason (the server's, plain text).
const SERVER_SENTENCE = new Set(['suggest_refused', 'laptop_only']);

function misfits(details) {
  const items = Array.isArray(details?.items) ? details.items : [];
  return items.filter((i) => isObj(i) && typeof i.reason === 'string' && i.reason.trim())
    .map((i) => ({ index: Number.isInteger(i.index) && i.index >= 0 ? i.index : null, reason: cut(i.reason, TEXT_MAX) }));
}

/** An error from the API as { text, next, items }: plain English by code, the server's own words only where they name the reason. */
export function errorMessage(err) {
  const code = typeof err?.code === 'string' ? err.code : '';
  // only the API's own errors (they carry a status or a code) have words worth showing; a network error's text is the browser's
  const fromApi = typeof err?.status === 'number' || code !== '';
  const server = fromApi && typeof err?.message === 'string' ? err.message.trim().slice(0, TEXT_MAX) : '';
  const own = code.startsWith('suggest_') ? S.errors[code] : undefined;
  const text = SERVER_SENTENCE.has(code) ? server || own || S.errors.fallback : own ?? (server || S.errors.fallback);
  return { text, next: NEXT[code] ?? 'retry', items: code === 'suggest_no_longer_fits' ? misfits(err?.details) : [] };
}

const flagsOf = (item, command, diffs) => {
  const asked = Array.isArray(item.flags) && item.flags.includes(VOICE_FLAG);
  return asked || command?.type === 'caption.override' || diffs.some((d) => d.checkAgainstVoice) ? [S.checkVoice] : [];
};

function cardOf(item) {
  const command = isObj(item.command) ? item.command : null;
  const diffs = (Array.isArray(item.diff) ? item.diff : []).map(diffSummary);
  const lead = diffs[0];
  const kind = lead?.kind ?? (typeof item.kind === 'string' ? item.kind : command?.type);
  return {
    index: item.index,
    kindLabel: own(S.kinds, kind) ?? S.kinds.other,
    title: lead ? lead.title : commandSummary(command),
    // a caption wording edit with no diff cannot show the old words: say so, never leave it looking complete
    lines: diffs.length || command?.type !== 'caption.override' ? diffs.flatMap((d) => d.lines) : [S.captionNoOld],
    words: lead?.words ?? [],
    moreWords: lead?.moreWords ?? 0,
    oldRange: diffs.find((d) => d.oldRange)?.oldRange ?? null,
    estimated: diffs.some((d) => d.estimated),
    flags: flagsOf(item, command, diffs),
    why: cut(item.why, WHY_MAX),
  };
}

function summaryOf(shown, skipped) {
  const head = shown === 0 ? S.summary.none : shown === 1 ? S.summary.one : fill(S.summary.many, shown);
  return skipped ? head + fill(S.summary.skipped, skipped) : head;
}

const skippedOf = (list) => (Array.isArray(list) ? list : []).filter((s) => isObj(s) && typeof s.reason === 'string' && s.reason.trim())
  .map((s) => ({ label: own(S.kinds, s.kind) ?? '', reason: cut(s.reason, TEXT_MAX) }));

const empty = (phase, view) => ({ phase, request: cut(view?.request, 400), detail: '', cards: [], skipped: [], notes: [], reply: '', summary: '' });

function readyModel(view, phase) {
  const proposal = view.proposal;
  const cards = (Array.isArray(proposal.items) ? proposal.items : []).filter((i) => isObj(i) && Number.isInteger(i.index) && i.index >= 0)
    .sort((a, b) => a.index - b.index).map(cardOf);
  const skipped = skippedOf(proposal.skipped);
  return {
    ...empty(phase, view), cards, skipped,
    notes: isObj(proposal.truncated) && Object.values(proposal.truncated).some((v) => v === true) ? [S.truncatedNote] : [],
    reply: cards.length === 0 ? cut(proposal.reply, TEXT_MAX) : '',
    summary: summaryOf(cards.length, skipped.length),
  };
}

/** The latest proposal of a video (the GET /proposal answer) as { phase, request, cards, skipped, notes, reply, summary, detail }. */
export function suggestionModel(view) {
  if (!isObj(view) || typeof view.status !== 'string' || view.status === 'none') return empty('none', view);
  if (RUNNING.has(view.status)) return empty('asking', view);
  if (view.status !== 'succeeded' || !isObj(view.proposal)) return { ...empty('failed', view), detail: cut(view.error, TEXT_MAX) };
  const phase = view.state === 'ready' ? 'ready' : OVER.has(view.state) ? view.state : 'stale';
  return phase === 'ready' ? readyModel(view, phase) : empty(phase, view);
}
