// Pure: the AI first pass as editor commands, and how to take it back (P1C). The pass is ONE batch by the AI: one
// `words.cut` with every filler and slip the finder names, then up to 3 Text card inserts from the director's step,
// checklist and info-card proposals (never 3D, Real screen or Paper). Pauses are only counted in the summary: the join
// shortens them already. "Undo AI edit" is a plain undo while the pass is the newest step; after his own changes it is
// an inverse batch that keeps again only the AI's cut words no later step touched and clears only the AI's inserts he
// did not change, so the result is the base plus his changes. No input is changed.
import { findCuts, findPauses } from '../edit/fillers.js';
import { cleanCardText } from './clean-text.js';
import { cleanWhy } from './edit-history.js';
import { MAX_WORD_RANGES, insideLine, isCutIn, wordCutsOf } from './edit-words.js';
import { INSERT_SECONDS } from './edit-inserts.js';
import { canonicalJson } from '../core/util.js';

export const AI_PASS_WHY = 'AI first pass';
export const MAX_AI_INSERTS = 3;
const CARD_MOVES = new Set(['step-card', 'checklist', 'info-card']);
const CARD_WHY = Object.freeze({
  'step-card': 'You start a step here, so a card shows its number.',
  checklist: 'You list several points here, so a card lists them.',
  'info-card': 'You name a tool here, so a card names it.',
});
const DEFAULT_CARD_SECONDS = 2.5;
const EPS = 1e-6;
const r1 = (x) => Math.round(x * 10) / 10;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The card's words from a director proposal, cleaned as card text (it is rule or AI output); null when nothing is left. */
function cardText(p) {
  const params = p.params ?? {};
  if (p.move === 'step-card') {
    if (!Number.isFinite(params.step)) return null;
    return cleanCardText(`Step ${params.step}${params.total ? ` of ${params.total}` : ''}${params.label ? `: ${params.label}` : ''}`);
  }
  if (p.move === 'checklist') return cleanCardText((params.items ?? []).filter((x) => typeof x === 'string').join(', '));
  const parts = [cleanCardText(params.headline), cleanCardText((params.bullets ?? []).filter((x) => typeof x === 'string').join(', '))];
  return cleanCardText(parts.filter(Boolean).join(': '));
}

/** The words a card covers: from its anchor word to the last word of the same line within its length (0.8 to 20 s). */
function cardSpan(words, lines, p) {
  const from = p.anchor?.wordIdx;
  const first = words[from];
  const line = first && lines.find((l) => insideLine(first, l));
  if (!line) return null;
  const seconds = Math.min(INSERT_SECONDS.max, Math.max(INSERT_SECONDS.min, Number(p.duration) || DEFAULT_CARD_SECONDS));
  const fits = (i) => words[i] && insideLine(words[i], line);
  let to = from;
  while (fits(to + 1) && words[to + 1].end - first.start <= seconds + EPS) to += 1;
  while (fits(to + 1) && words[to].end - first.start < INSERT_SECONDS.min - EPS) to += 1;
  const span = words.slice(from, to + 1);
  if (span.some((w) => w.est) || words[to].end - first.start < INSERT_SECONDS.min - EPS) return null;
  return { fromWord: from, toWord: to };
}

/** Up to 3 `insert.set` Text card commands; each covers at least one word that is not cut and overlaps no other. */
function insertCommands(takeId, words, lines, proposals, cuts) {
  const isCut = isCutIn(cuts);
  return (proposals ?? []).filter((p) => CARD_MOVES.has(p?.move)).reduce((out, p) => {
    if (out.length >= MAX_AI_INSERTS) return out;
    const text = cardText(p);
    const span = text && cardSpan(words, lines, p);
    if (!span) return out;
    const all = Array.from({ length: span.toWord - span.fromWord + 1 }, (_, k) => span.fromWord + k);
    if (all.every(isCut) || out.some((c) => c.fromWord <= span.toWord && c.toWord >= span.fromWord)) return out;
    return [...out, { type: 'insert.set', takeId, ...span, look: 'text', text, why: CARD_WHY[p.move] }];
  }, []);
}

/**
 * takeId and its words ([{ text, start, end, est? }]); lines: the plan's lines (only this take's kept ones are read);
 * proposals: the director's (src/moves/director/rules.js proposeInstances); rules: { long, keep } (one layout of scaledRules).
 * Returns { commands, summary: { cuts, pauses, inserts, seconds, stopped, text }, why }.
 */
export function aiFirstPass({ takeId, words, lines, proposals = [], rules }) {
  const kept = (lines ?? []).filter((l) => l.status === 'kept' && l.takeId === takeId && l.end > l.start);
  const { cuts, stopped } = findCuts(words, kept);
  const pauses = findPauses(words, kept, rules, cuts);
  const inserts = insertCommands(takeId, words, kept, proposals, cuts);
  const cutCommand = cuts.length ? [{ type: 'words.cut', takeId, ranges: cuts.map((c) => ({ firstWord: c.firstWord, lastWord: c.lastWord })), cut: true }] : [];
  const cutSeconds = cuts.reduce((s, c) => s + words[c.lastWord].end - words[c.firstWord].start, 0);
  const seconds = r1(cutSeconds + pauses.reduce((s, p) => s + p.saved, 0));
  const summary = {
    cuts: cuts.length, pauses: pauses.length, inserts: inserts.length, seconds, stopped,
    text: `${cuts.length + pauses.length} pauses and fillers (${seconds} s), ${plural(inserts.length, 'insert')}`,
  };
  const why = cleanWhy(`${AI_PASS_WHY}: ${plural(cuts.length, 'filler or slip')} cut, ${plural(inserts.length, 'text card')} added.${stopped ? ' It stopped at 20% of your words.' : ''}`);
  return { commands: [...cutCommand, ...inserts], summary, why };
}

/** Whether a log entry is the AI first pass. */
export const isAiPassEntry = (entry) => entry?.by === 'ai' && typeof entry.why === 'string' && entry.why.startsWith(AI_PASS_WHY);
const commandsOf = (entry) => (Array.isArray(entry.batch?.commands) ? entry.batch.commands : [entry.command]);
const sameJson = (a, b) => canonicalJson(a) === canonicalJson(b);

/** Contiguous index lists as ranges, in order. */
function toRanges(indices) {
  return [...indices].sort((a, b) => a - b).reduce((out, i) => {
    const last = out.at(-1);
    return last && i === last.lastWord + 1 ? [...out.slice(0, -1), { firstWord: last.firstWord, lastWord: i }] : [...out, { firstWord: i, lastWord: i }];
  }, []);
}
const indicesOf = (ranges) => ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k));

/** `words.cut cut:false` for the AI's cut words that are still cut and that no later words.cut touched. */
function keepCommands(aiCommands, later, project) {
  const takes = [...new Set(aiCommands.filter((c) => c.type === 'words.cut' && c.cut).map((c) => c.takeId))];
  return takes.flatMap((takeId) => {
    const ofTake = (c) => c.type === 'words.cut' && c.takeId === takeId;
    const touched = new Set(indicesOf(later.filter(ofTake).flatMap((c) => c.ranges)));
    const isCut = isCutIn(wordCutsOf(project.package.takePlan, takeId));
    const keep = indicesOf(aiCommands.filter((c) => ofTake(c) && c.cut).flatMap((c) => c.ranges)).filter((i) => !touched.has(i) && isCut(i));
    const ranges = toRanges(new Set(keep));
    return Array.from({ length: Math.ceil(ranges.length / MAX_WORD_RANGES) }, (_, k) => ({ type: 'words.cut', takeId, ranges: ranges.slice(k * MAX_WORD_RANGES, (k + 1) * MAX_WORD_RANGES), cut: false }));
  });
}

/** `insert.clear` for the AI's inserts that are still exactly as it made them and that no later insert command touched. */
function clearCommands(ai, later, project) {
  const before = ai.before.package.editSettings?.inserts ?? [];
  const made = (ai.after.package.editSettings?.inserts ?? []).filter((i) => i.by === 'ai' && !before.some((b) => sameJson(b, i)));
  const now = project.package.editSettings?.inserts ?? [];
  const sameSpot = (a) => (b) => a.takeId === b.takeId && a.fromWord === b.fromWord;
  return made
    .filter((i) => !later.some((c) => c.type.startsWith('insert.') && sameSpot(i)(c)))
    .filter((i) => now.some((n) => sameSpot(i)(n) && sameJson(n, i)))
    .map((i) => ({ type: 'insert.clear', takeId: i.takeId, fromWord: i.fromWord }));
}

/**
 * How "Undo AI edit" takes back the newest applied AI first pass in a draft log (entries before `cursor` are applied).
 * { mode: 'undo' } when it is the newest step; { mode: 'inverse', commands } after his own steps; { mode: 'none' } when
 * there is none (or it is already undone); { mode: 'gone' } when the log no longer starts at `base` (its oldest steps were
 * trimmed) and holds no AI pass: it is too old to undo.
 */
export function undoAiCommands(entries, cursor, project, base = null) {
  const at = entries.slice(0, cursor).findLastIndex(isAiPassEntry);
  if (at < 0) {
    const trimmed = Boolean(base) && entries.length > 0 && !sameJson(entries[0].before, base);
    return { mode: trimmed && !entries.some(isAiPassEntry) ? 'gone' : 'none' };
  }
  if (at === cursor - 1) return { mode: 'undo' };
  const later = entries.slice(at + 1, cursor).flatMap(commandsOf);
  const aiCommands = commandsOf(entries[at]);
  return { mode: 'inverse', commands: [...keepCommands(aiCommands, later, project), ...clearCommands(entries[at], later, project)] };
}
