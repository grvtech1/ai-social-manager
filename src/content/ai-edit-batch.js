// Pure: the AI first pass as editor commands, and how to take it back (P1C). The pass is ONE batch by the AI: one
// `words.cut` with every filler and slip the finder names, then up to 3 Text cards (never 3D, Real screen or Paper) that
// read well: a "Step N: <his next words>" card where he says "step N", and a list card where he lists three things or
// more. Pauses are only counted in the summary: the join shortens them already. "Undo AI edit" is a plain undo while the
// pass is the newest step; after his own changes it is an inverse batch that keeps again only the AI's cut words no later
// step touched and clears only the AI's inserts he did not change, so the result is the base plus his changes. The pass
// and its inverse are known by a marker the server sets on their log entries (`kind`), never by their reason text.
// No input is changed.
import { findCuts, findPauses } from '../edit/fillers.js';
import { isUnheardLine } from '../edit/unheard.js';
import { cleanCardText } from './clean-text.js';
import { MAX_BATCH, cleanWhy } from './edit-history.js';
import { MAX_WORD_RANGES, insideLine, isCutIn, wordCutsOf } from './edit-words.js';
import { INSERT_SECONDS } from './edit-inserts.js';
import { MAX_WORD_INDEX } from './edit-project.js';
import { canonicalJson } from '../core/util.js';

export const AI_PASS_WHY = 'AI first pass';
export const AI_PASS_KIND = 'ai-pass';
export const AI_UNDO_KIND = 'ai-undo';
export const MAX_AI_INSERTS = 3;
const CARD_WHY = Object.freeze({
  'step-card': 'You start a step here, so a card shows it.',
  checklist: 'You list several points here, so a card lists them.',
});
const STEP_PHRASE = /^step (\d{1,2})$/i;
const STEP_TEXT_MAX = 28;
const CARD_TEXT_MAX = 120; // the editor's insert text limit
const LABEL_WORDS = 4;
const LABEL_GAP = 0.3; // s: a pause this long ends a step's label
const LIST_MIN = 3;
const LIST_ITEM_WORDS = 3;
const plain = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// hinglish-ok: words that start or end a spoken phrase without meaning on a card ("Step 2, ye settings kholo aur ...")
const LEAD_PARTICLES = new Set(['ye', 'yeh', 'ab', 'to', 'toh', 'is', 'iss', 'hai']);
const TAIL_PARTICLES = new Set(['aur', 'ki', 'ka', 'ke', 'ko', 'se', 'mein', 'par', 'hai', 'ye', 'to', 'toh', 'and', 'the', 'of', 'to']); // hinglish-ok: card label tail words
const ORDINALS = new Set(['pehla', 'pehle', 'pehli', 'first', 'doosra', 'doosri', 'dusra', 'dusri', 'second', 'teesra', 'teesri', 'third', 'chautha', 'chauthaa', 'fourth', 'paanchva', 'paanchwa', 'fifth']); // hinglish-ok: spoken list ordinals
const DEFAULT_CARD_SECONDS = 2.5;
const EPS = 1e-6;
const r1 = (x) => Math.round(x * 10) / 10;
const count = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const trimPunct = (text) => String(text ?? '').replace(/[\s,.;:!?।]+$/u, '');
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** His words after "step N" in the same line: 1 to 4, ending at a word with , . ! ? or before a pause of 0.3 s. */
function labelWords(words, line, from) {
  const out = [];
  for (let i = from; i < words.length && out.length < LABEL_WORDS && insideLine(words[i], line); i += 1) {
    out.push(words[i].text);
    if (/[,.!?।]$/u.test(String(words[i].text).trim())) break;
    if (words[i + 1] && words[i + 1].start - words[i].end >= LABEL_GAP - EPS) break;
  }
  return out;
}

/** Whether the label may start right after "step N": the N word does not end the phrase and no pause follows it. */
function labelFollows(words, line, at) {
  const nWord = words[at + 1];
  const next = words[at + 2];
  if (!nWord || !next || !insideLine(next, line)) return false;
  if (/[,.!?।]$/u.test(String(nWord.text).trim())) return false;
  return next.start - nWord.end < LABEL_GAP - EPS;
}

/**
 * "Step 2: Settings kholo": only for the spoken "step N" followed at once by his words, with a label left after the
 * particles, and at most 28 characters; a longer one is no card (never clipped).
 */
function stepText(words, line, p) {
  const n = STEP_PHRASE.exec(String(p.anchor?.phrase ?? '').trim())?.[1];
  if (!n || !labelFollows(words, line, p.anchor.wordIdx)) return null;
  let label = labelWords(words, line, p.anchor.wordIdx + 2).map(trimPunct).filter(Boolean);
  while (label.length && LEAD_PARTICLES.has(plain(label[0]))) label = label.slice(1);
  while (label.length && TAIL_PARTICLES.has(plain(label.at(-1)))) label = label.slice(0, -1);
  if (!label.length) return null;
  const text = cleanCardText(`Step ${Number(n)}: ${capital(label.join(' '))}`, Infinity);
  return text && text.length <= STEP_TEXT_MAX ? text : null;
}

/**
 * "notes, script, video": three items or more as he said them; an item that is only its ordinal is left out. Any other
 * item over 3 words, or a joined text over the card limit, is no card (never dropped quietly, never cut mid-word).
 */
function listText(p) {
  const items = (p.params?.items ?? [])
    .filter((x) => typeof x === 'string')
    .map((x) => trimPunct(cleanCardText(x, Infinity) ?? ''))
    .filter((x) => x && !ORDINALS.has(plain(x)));
  if (items.length < LIST_MIN || items.some((x) => x.split(' ').length > LIST_ITEM_WORDS)) return null;
  const text = items.join(', ');
  return text.length <= CARD_TEXT_MAX ? text : null;
}

/** The words a card covers: from its anchor word to the last word of the same line within its length (0.8 to 20 s). */
function cardSpan(words, line, from, duration) {
  const first = words[from];
  const seconds = Math.min(INSERT_SECONDS.max, Math.max(INSERT_SECONDS.min, Number(duration) || DEFAULT_CARD_SECONDS));
  const fits = (i) => i <= MAX_WORD_INDEX && words[i] && insideLine(words[i], line);
  let to = from;
  while (fits(to + 1) && words[to + 1].end - first.start <= seconds + EPS) to += 1;
  while (fits(to + 1) && words[to].end - first.start < INSERT_SECONDS.min - EPS) to += 1;
  if (words.slice(from, to + 1).some((w) => w.est) || words[to].end - first.start < INSERT_SECONDS.min - EPS) return null;
  return { fromWord: from, toWord: to };
}

/** One card from a director proposal, or null: its text, span and reason. */
function cardOf(words, lines, p) {
  const from = p?.anchor?.wordIdx;
  if (!Number.isInteger(from) || from < 0 || from > MAX_WORD_INDEX || !words[from]) return null;
  const line = lines.find((l) => insideLine(words[from], l));
  if (!line) return null;
  const text = p.move === 'step-card' ? stepText(words, line, p) : p.move === 'checklist' ? listText(p) : null;
  const span = text && cardSpan(words, line, from, p.duration);
  return span ? { ...span, text, why: CARD_WHY[p.move] } : null;
}

/** Up to 3 `insert.set` Text card commands; each covers at least one word that is not cut and overlaps no other. */
function insertCommands(takeId, words, lines, proposals, cuts) {
  const isCut = isCutIn(cuts);
  const out = [];
  for (const p of proposals ?? []) {
    if (out.length >= MAX_AI_INSERTS) break;
    const card = cardOf(words, lines, p);
    if (!card) continue;
    const span = Array.from({ length: card.toWord - card.fromWord + 1 }, (_, k) => card.fromWord + k);
    if (span.every(isCut) || out.some((c) => c.fromWord <= card.toWord && c.toWord >= card.fromWord)) continue;
    out.push({ type: 'insert.set', takeId, fromWord: card.fromWord, toWord: card.toWord, look: 'text', text: card.text, why: card.why });
  }
  return out;
}

/**
 * takeId and its words ([{ text, start, end, est? }]); lines: the plan's lines (only this take's kept ones are read, and not what
 * nobody understood, src/edit/unheard.js);
 * proposals: the director's (src/moves/director/rules.js proposeInstances); rules: { long, keep } (one layout of scaledRules).
 * Returns { commands, summary: { cuts, pauses, inserts, seconds, stopped, text }, why }. Words above the editor's index
 * cap are never named.
 */
export function aiFirstPass({ takeId, words, lines, proposals = [], rules }) {
  const kept = (lines ?? []).filter((l) => l.status === 'kept' && l.takeId === takeId && l.end > l.start && !isUnheardLine(l.text));
  const found = findCuts(words, kept);
  const cuts = found.cuts.filter((c) => c.lastWord <= MAX_WORD_INDEX);
  const pauses = findPauses(words, kept, rules, cuts);
  const inserts = insertCommands(takeId, words, kept, proposals, cuts);
  const cutCommand = cuts.length ? [{ type: 'words.cut', takeId, ranges: cuts.map((c) => ({ firstWord: c.firstWord, lastWord: c.lastWord })), cut: true }] : [];
  const cutSeconds = cuts.reduce((s, c) => s + words[c.lastWord].end - words[c.firstWord].start, 0);
  const seconds = r1(cutSeconds + pauses.reduce((s, p) => s + p.saved, 0));
  const found20 = found.stopped ? '; stopped at 20% of your words' : '';
  const summary = {
    cuts: cuts.length, pauses: pauses.length, inserts: inserts.length, seconds, stopped: found.stopped,
    text: `${count(cuts.length + pauses.length, 'pause or filler', 'pauses and fillers')} (${seconds} s), ${count(inserts.length, 'insert', 'inserts')}${found20}`,
  };
  const why = cleanWhy(`${AI_PASS_WHY}: ${count(cuts.length, 'filler or slip', 'fillers or slips')} cut, ${count(inserts.length, 'text card', 'text cards')} added.${found.stopped ? ' It stopped at 20% of your words.' : ''}`);
  return { commands: [...cutCommand, ...inserts], summary, why };
}

/** Whether a log entry is the AI first pass: only the server's marker counts (old entries without it are not). */
export const isAiPassEntry = (entry) => entry?.kind === AI_PASS_KIND;
const commandsOf = (entry) => (Array.isArray(entry.batch?.commands) ? entry.batch.commands : [entry.command]);
const sameJson = (a, b) => canonicalJson(a) === canonicalJson(b);

/**
 * The newest applied AI pass in a log (entries before `cursor` are applied): { state: 'none' } when there is none;
 * { state: 'undone', at } when an "Undo AI edit" inverse was applied after it; else { state: 'applied', at }.
 */
export function aiPassState(entries, cursor) {
  const applied = entries.slice(0, cursor);
  const at = applied.findLastIndex(isAiPassEntry);
  if (at < 0) return { state: 'none' };
  return { state: applied.slice(at + 1).some((e) => e.kind === AI_UNDO_KIND) ? 'undone' : 'applied', at };
}

/** Contiguous index lists as ranges, in order. */
function toRanges(indices) {
  const out = [];
  for (const i of [...indices].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && i === last.lastWord + 1) out[out.length - 1] = { firstWord: last.firstWord, lastWord: i };
    else out.push({ firstWord: i, lastWord: i });
  }
  return out;
}
const indicesOf = (ranges) => ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k));

/** `words.cut cut:false` for the AI's cut words that are still cut and that no later words.cut touched (merged, then 100 a command). */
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
 * How "Undo AI edit" takes back the newest applied AI first pass. { mode: 'undo' } when it is the newest step;
 * { mode: 'inverse', commands } after his own steps; { mode: 'undone' } when an inverse already took it back;
 * { mode: 'none' } when there is none (or it is already undone by a plain undo); { mode: 'gone' } when the log no longer
 * starts at `base` (its oldest steps were trimmed) and holds no AI pass, or when the inverse would not fit one batch:
 * it is too old to undo.
 */
export function undoAiCommands(entries, cursor, project, base = null) {
  const pass = aiPassState(entries, cursor);
  if (pass.state === 'undone') return { mode: 'undone' };
  if (pass.state === 'none') {
    const trimmed = Boolean(base) && entries.length > 0 && !sameJson(entries[0].before, base);
    return { mode: trimmed && !entries.some(isAiPassEntry) ? 'gone' : 'none' };
  }
  if (pass.at === cursor - 1) return { mode: 'undo' };
  const later = entries.slice(pass.at + 1, cursor).flatMap(commandsOf);
  const commands = [...keepCommands(commandsOf(entries[pass.at]), later, project), ...clearCommands(entries[pass.at], later, project)];
  return commands.length > MAX_BATCH ? { mode: 'gone' } : { mode: 'inverse', commands };
}
