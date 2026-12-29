// App v5 P1C (PR C4): the Edit screen's document. Pure and immutable: the draft package and the take's words in, frozen
// lines, words, pause chips and inserts out, and the command of a look (insert.*); what a press on words sends: cut.model.js.
// The rules mirror the server's (src/content/edit-words.js, edit-inserts.js, src/edit/fillers.js findPauses); the server
// checks every command again, so these only decide what to send and what to show.
import { STRINGS, fmt } from '../../strings/en.js';
import { FIRST } from '../../strings/en.first.js';
import { isRecordingOrigin } from '../../core/recording-origin.js';
import { effectsOfDoc, effectsOnLine, elsewhereOfDoc, shownText } from './fx.model.js';

const E = STRINGS.edit;
const EPS = 0.001; // edit-words.js insideLine
const SAME_TIME = 1e-3; // edit-words.js fitsWords
const INSERT_MIN = 0.8; // edit-inserts.js INSERT_SECONDS
const INSERT_MAX = 20;
const CARD_LETTERS = 120; // edit-project.js insert.set
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

const insideLine = (w, l) => w.start >= l.start - EPS && w.end <= l.end + EPS;
const fits = (words, a, b, from, to) => Boolean(words[a] && words[b]) && Math.abs(words[a].start - from) <= SAME_TIME && Math.abs(words[b].end - to) <= SAME_TIME;

/** The take most kept lines are on (the recording-first video has one), else the first take. */
export function mainTakeId(pkg, takes = []) {
  const counts = (pkg?.takePlan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId).reduce((m, l) => ({ ...m, [l.takeId]: (m[l.takeId] ?? 0) + 1 }), {});
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  return takes.some((t) => t.id === best) ? best : takes[0]?.id ?? null;
}

/** The plan's kept and dropped lines of this take, sorted by start. */
const takeLines = (plan, takeId) => (plan?.lines ?? [])
  .filter((l) => l.takeId === takeId && (l.status === 'kept' || l.status === 'dropped') && l.end > l.start)
  .sort((a, b) => a.start - b.start);

/** Speech nobody understood (`unheard` in the transcript, src/edit/unheard.js), as the screen says it. */
const missedText = (w) => { const n = Math.max(1, Math.round(w.end - w.start)); return n === 1 ? FIRST.missedOne : fmt(FIRST.missed, { n }); };
/** Its line is 'kept', 'open' (out, and still asked about) or 'out'. */
const missedOf = (l, plan) => (l.kind === 'kept' ? 'kept' : (plan?.marks ?? []).some((m) => m.lineId === l.id && m.ask === 'unheard' && !m.cut) ? 'open' : 'out');

/** Lines with their word indices; words in no line are grouped into "retake, not used" lines between them, speech nobody understood apart. */
function groupLines(words, lines) {
  const out = words.reduce((acc, w, i) => {
    const inVideo = lines.findIndex((l) => l.status === 'kept' && insideLine(w, l)); // before one that is out: a sentence may play another one's telling
    const li = inVideo < 0 ? lines.findIndex((l) => insideLine(w, l)) : inVideo;
    const key = li >= 0 ? `line:${li}` : w.unheard ? `missed:${i}` : 'retake';
    const last = acc.at(-1);
    if (last && last.key === key) return [...acc.slice(0, -1), { ...last, words: [...last.words, i] }];
    const l = li < 0 ? null : lines[li];
    return [...acc, { key, id: l?.id ?? null, kind: li < 0 ? 'retake' : l.status, words: [i] }];
  }, []);
  return out.map(({ key: _key, ...l }, k) => ({ k, ...l }));
}

function pausesOf(words, rules) {
  return words.slice(0, -1).flatMap((w, i) => {
    if (!w.kept || !words[i + 1].kept) return [];
    const gap = words[i + 1].start - w.end;
    return gap >= rules.long - 1e-6 ? [{ afterWord: i, seconds: r2(gap), saved: r2(gap - rules.keep) }] : [];
  });
}

const cutRangesOf = (plan, takeId) => (plan?.wordCuts ?? []).find((x) => x.takeId === takeId)?.ranges ?? [];
// Phase 1: parts of this take at their own speed (src/content/edit-speed.js).
const speedRangesOf = (plan, takeId) => (plan?.speedRanges ?? []).filter((r) => r.takeId === takeId);

/**
 * What a sentence's caption shows on each heard word that is not cut: Map(word number -> text). A word of the caption stands on the heard word it begins on; '' where none begins.
 * row: { text, at? } of captionLines (src/content/caption-lines.js); without times its words stand one for one.
 */
function shownOn(row, spoken) {
  const texts = row.text.split(/\s+/).filter(Boolean);
  const on = texts.map((_, j) => (row.at ? Math.max(0, spoken.findLastIndex((w) => w.start <= row.at[j][0] + EPS)) : Math.min(j, spoken.length - 1)));
  return new Map(spoken.map((w, n) => [w.i, texts.filter((_, j) => on[j] === n).join(' ')]));
}

/** The two lists over his words, each entry with the numbers of its words here; one whose words are not on the page is left out. */
const lookOn = (heardWords, saidIn) => Object.fromEntries(['changed', 'checks'].map((name) => [name, (heardWords?.[name] ?? []).flatMap((x) => {
  const said = saidIn(x.lineId);
  return said[x.to] === undefined ? [] : [{ ...x, fromWord: said[x.from], toWord: said[x.to] }];
}).sort((a, b) => a.fromWord - b.fromWord)]));

/** The heard words he or the app spelled another way: Map(word number -> text). Each comes with what was heard, so that it can stand on no other word. */
const spelledOn = (captionLines, raw, saidIn) => new Map((captionLines?.lines ?? []).filter((row) => row.spelled).flatMap((row) => {
  const said = saidIn(row.id);
  return row.spelled.filter(([n, heard]) => raw[said[n]]?.text === heard).map(([n, , text]) => [said[n], text]);
}));

/** The words an insert stands over, as ranges: more than one when they are apart in the video (roll.plan.model.js). */
const wordsOver = (x) => x.apart?.runs ?? [{ firstWord: x.fromWord, lastWord: x.toWord }];

/**
 * { pkg, take: { id, words: [{ text, start, end }] } | null, rules: { long, keep }, captionLines? } -> the frozen document:
 * { takeId, words: [{ i, text, shown (what his caption says on it, where that is something else), spelled? (the word as it is spelled right), ask? (he should listen to it), start, end, cut, kept, line, insert, speed (its part's own speed, or null), part (which speed range it is in, or null), unheard? }], lines: [{ k, id, kind: 'kept'|'dropped'|'retake', words, missed? }],
 *   pauses: [{ afterWord, seconds, saved }], inserts: [{ n, ...insert, allCut }], cutRanges, counts: { all, cuts, inserts }, stale, rules,
 *   look: { changed, checks } of `heardWords` (src/content/heard-checks.js), each with its words in this document: fromWord, toWord }.
 */
export function buildDoc({ pkg, take, rules, captionLines = null, heardWords = null }) {
  const plan = pkg?.takePlan ?? null;
  const takeId = take?.id ?? null;
  const raw = Array.isArray(take?.words) ? take.words : [];
  const lines = takeLines(plan, takeId);
  const cutRanges = cutRangesOf(plan, takeId);
  const insertsRaw = (pkg?.editSettings?.inserts ?? []).filter((x) => x.takeId === takeId);
  const speedRanges = speedRangesOf(plan, takeId);
  const partOf = (i) => speedRanges.findIndex((r) => i >= r.firstWord && i <= r.lastWord);
  const insertOf = (i) => insertsRaw.findIndex((x) => wordsOver(x).some((r) => i >= r.firstWord && i <= r.lastWord)) + 1;
  const grouped = groupLines(raw, lines);
  const lineOf = new Map(grouped.flatMap((l) => l.words.map((i) => [i, l])));
  const isCut = (i) => cutRanges.some((r) => i >= r.firstWord && i <= r.lastWord);
  const shown = new Map((captionLines?.lines ?? []).filter((row) => row.text && !row.hide).flatMap((row) => {
    const line = grouped.find((l) => l.kind === 'kept' && l.id === row.id);
    return [...shownOn(row, (line?.words ?? []).filter((i) => !isCut(i)).map((i) => ({ i, start: Number(raw[i].start) })))];
  }));
  const saidIn = (id) => (grouped.find((l) => l.kind === 'kept' && l.id === id)?.words ?? []).filter((i) => !isCut(i) && !raw[i].est);
  const spelled = spelledOn(captionLines, raw, saidIn);
  const look = lookOn(heardWords, saidIn);
  const asks = new Set(look.checks.flatMap((c) => raw.slice(c.fromWord, c.toWord + 1).map((_, i) => c.fromWord + i)));
  // Everything that depends on the cuts (cut, kept, pause chips, all-cut inserts, the counts) is set by withCuts, here and for a predicted cut alike.
  const words = raw.map((w, i) => {
    const l = lineOf.get(i);
    const text = w.unheard ? missedText(w) : String(w.text ?? '');
    return { i, text, ...(w.unheard ? { unheard: true } : {}), ...((shown.get(i) ?? text) === text ? {} : { shown: shown.get(i) }), ...(spelled.has(i) ? { spelled: spelled.get(i) } : {}), ...(asks.has(i) ? { ask: true } : {}), start: Number(w.start), end: Number(w.end), cut: false, est: w.est === true /* time not measured: the server refuses to cut it */, kept: false, line: l?.k ?? -1, insert: insertOf(i), speed: speedRanges[partOf(i)]?.speed ?? null, part: partOf(i) < 0 ? null : partOf(i) };
  });
  const stale = [...cutRanges, ...speedRanges].map((r) => [r.firstWord, r.lastWord, r.from, r.to]).concat(insertsRaw.map((x) => [x.fromWord, x.toWord, x.from, x.to]))
    .some(([a, b, f, t]) => !fits(raw, a, b, f, t));
  const base = {
    takeId, words, stale, rules, look,
    lines: grouped.map((l) => ({ ...l, ...(l.words.every((i) => raw[i].unheard) ? { missed: missedOf(l, plan) } : {}), hasCut: false, inserts: [...new Set(l.words.map((i) => words[i].insert).filter(Boolean))] })),
    pauses: [], cutRanges: [], counts: { all: 0, cuts: 0, inserts: 0 },
    inserts: insertsRaw.map((x, k) => ({ n: k + 1, ...x, allCut: false })),
    effects: effectsOfDoc(pkg, takeId, raw.length),
    elsewhere: elsewhereOfDoc(pkg, takeId),
    recording: isRecordingOrigin(pkg), // made from his recording: no script holds a sentence in its point
    others: (plan?.lines ?? []).some((l) => l.status === 'kept' && l.takeId !== takeId), // the video has sentences on another recording too
    shared: raw.flatMap((w, i) => (lines.filter((l) => insideLine(w, l)).length > 1 ? [i] : [])), // words inside two sentences: when one goes they stand in the other
  };
  return withCuts(base, cutRanges);
}

/**
 * The document with these cut ranges ([{ firstWord, lastWord }], sorted, not touching): its words' cut and kept, the pause chips, the all-cut inserts, each
 * line's hasCut and the counts are worked out again, the rest is kept. A word or line that did not change is the same object. The one place these are decided.
 */
export function withCuts(doc, cutRanges) {
  const isCut = (i) => cutRanges.some((r) => i >= r.firstWord && i <= r.lastWord);
  const words = doc.words.map((w) => {
    const cut = isCut(w.i);
    const kept = doc.lines[w.line]?.kind === 'kept' && !cut && !w.est;
    return cut === w.cut && kept === w.kept ? w : { ...w, cut, kept };
  });
  const pauses = pausesOf(words, doc.rules);
  const inserts = doc.inserts.map((x) => {
    const span = wordsOver(x).flatMap((r) => words.slice(r.firstWord, r.lastWord + 1));
    const allCut = span.length > 0 && span.every((w) => w.cut);
    return allCut === x.allCut ? x : { ...x, allCut };
  });
  const lines = doc.lines.map((l) => {
    const hasCut = l.words.some((i) => words[i].cut) || l.words.some((i) => pauses.some((p) => p.afterWord === i));
    return hasCut === l.hasCut ? l : { ...l, hasCut };
  });
  const cuts = cutRanges.length + pauses.length;
  const held = doc.effects.length + doc.elsewhere.length; // effects the draft holds, on this recording or another
  return deepFreeze({
    ...doc, words, lines, pauses, inserts,
    cutRanges: cutRanges.map((r) => ({ firstWord: r.firstWord, lastWord: r.lastWord })),
    counts: { all: cuts + inserts.length + held, cuts, inserts: inserts.length, ...(held ? { effects: held } : {}) },
  });
}

/** The lines a tab shows: 'cuts' = lines with a cut or pause and left-out text; 'inserts' = lines with an insert; else all. */
export function visibleLines(doc, tab) {
  if (tab === 'cuts') return doc.lines.filter((l) => l.hasCut || l.kind !== 'kept');
  if (tab === 'inserts') return doc.lines.filter((l) => l.inserts.length > 0);
  if (tab === 'effects') return doc.lines.filter((l) => effectsOnLine(doc, l).length > 0);
  return doc.lines;
}

/** { cuts, left, seconds, inserts }: the AI pass summary's numbers (src/content/ai-edit-batch.js), read from the document, and the sentences left out whole (with their seconds). */
export function summaryOf(doc) {
  const out = doc.lines.filter((l) => l.kind === 'dropped' && l.words.length && l.missed !== 'open');
  const inOut = (i) => doc.lines[doc.words[i].line]?.kind === 'dropped'; // a cut inside a left-out sentence is already in its seconds
  const cutSeconds = doc.cutRanges.filter((r) => !inOut(r.firstWord)).reduce((s, r) => s + doc.words[r.lastWord].end - doc.words[r.firstWord].start, 0);
  const leftSeconds = out.reduce((s, l) => s + doc.words[l.words.at(-1)].end - doc.words[l.words[0]].start, 0);
  return { cuts: doc.counts.cuts, left: out.length, seconds: r1(cutSeconds + leftSeconds + doc.pauses.reduce((s, p) => s + p.saved, 0)), inserts: doc.counts.inserts };
}

/** Whether a draft history step is the AI first pass, still applied (the server marks it kind 'ai-pass'; older steps have no kind). */
export const isAiPassEntry = (h) => Boolean(h?.applied) && h.kind === 'ai-pass';

export const toRanges = (indices) => indices.reduce((out, i) => {
  const last = out.at(-1);
  return last && i === last.lastWord + 1 ? [...out.slice(0, -1), { firstWord: last.firstWord, lastWord: i }] : [...out, { firstWord: i, lastWord: i }];
}, []);
/** The kept lines whose every word would be cut if `extra` were cut too. */
export const wholeLinesCut = (doc, extra) => doc.lines.filter((l) => l.kind === 'kept' && l.words.some((i) => extra.has(i)) && l.words.every((i) => doc.words[i].cut || extra.has(i)));

/** What a text card says that has no text yet: the words under it as he corrected them, whole words. Other looks take none. */
function cardText(look, words) {
  const said = look === 'text' ? words.filter((w) => !w.cut).map(shownText).filter(Boolean).join(' ') : '';
  const text = said.length > CARD_LETTERS ? said.slice(0, CARD_LETTERS + 1).replace(/\s+\S*$/, '') : said;
  return text ? { text } : {};
}

/**
 * A look button in the insert panel. sel = { insert: n } (a chosen insert) or { line: k } (a sentence with none).
 * look = 'text' | '3d' | 'screen' | 'paper' | 'none'. Returns { command } | { error } | null (nothing to send).
 */
export function lookCommand(doc, sel, look) {
  const ins = sel?.insert ? doc.inserts.find((x) => x.n === sel.insert) : null;
  if (ins) {
    if (look === 'none') return { command: { type: 'insert.clear', takeId: ins.takeId, fromWord: ins.fromWord } };
    if (look === ins.look) return null;
    return { command: { type: 'insert.set', takeId: ins.takeId, fromWord: ins.fromWord, toWord: ins.toWord, look, ...(ins.text ? { text: ins.text } : cardText(look, doc.words.slice(ins.fromWord, ins.toWord + 1))) } };
  }
  const line = Number.isInteger(sel?.line) ? doc.lines[sel.line] : null;
  if (!line || line.kind !== 'kept' || look === 'none') return null;
  const kept = line.words.filter((i) => doc.words[i].kept);
  if (!kept.length) return null;
  const first = doc.words[kept[0]];
  const fitting = kept.filter((i) => doc.words[i].end - first.start <= INSERT_MAX + 1e-6);
  const last = doc.words[fitting.at(-1)];
  if (last.end - first.start < INSERT_MIN - 1e-6) return { error: E.tooShort };
  return { command: { type: 'insert.set', takeId: doc.takeId, fromWord: first.i, toWord: last.i, look, ...cardText(look, fitting.map((i) => doc.words[i])) } };
}
