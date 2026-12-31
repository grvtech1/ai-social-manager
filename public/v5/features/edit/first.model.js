// The first edit as he sees it (the plan's cuts, marks and tellings, src/content/recording-package.js), read from the
// document of the Edit screen. Pure: what the slip says, which lines a press cuts, where the paper was cut, and which
// sentences have other tellings. What the server refuses (the last sentence of the video) is never promised here.
import { outputClock } from './clock.model.js';

export const HEAR_RATE = 1.5; // what he listens to plays this fast
export const MAX_SECONDS = 180; // src/qc/checks.js video.duration
const AT_ONCE = 2; // questions on the slip
const LINES_AT_ONCE = 200; // the server takes this many lines in one command
const BY_RULES = 'first edit: simple rules'; // src/content/recording-package.js
const BY_MODEL = 'first edit: simple rules and the free AI';

export const isFirstEdit = (plan) => plan?.by === BY_RULES || plan?.by === BY_MODEL;

const spanOf = (doc, line) => ({ from: doc.words[line.words[0]].start, to: doc.words[line.words.at(-1)].end });
const secondsOf = (doc, line) => { const { from, to } = spanOf(doc, line); return to - from; };
const total = (numbers) => numbers.reduce((sum, n) => sum + n, 0);

/** The length of the video when these words are in it: kept(word, line) decides. */
function lengthWhen(doc, rate, kept) {
  const words = doc.words.map((w) => ({ ...w, kept: !w.est && kept(w, doc.lines[w.line]) }));
  const inOrder = new Set(rate.order?.map((w) => w.i));
  const order = rate.order && words.every((w) => !w.kept || inOrder.has(w.i)) ? rate.order.map((w) => words[w.i]) : undefined; // a line that is out has no place in it yet: as he said them
  return outputClock({ ...doc, words }, { ...rate, order }).end;
}

/** The asked lines that can leave: the video always keeps one sentence, a line that carries an insert is his choice, and one is said again only while the sentence it is like is in the video. */
function askedLines(doc, plan) {
  let left = doc.lines.filter((l) => l.kind === 'kept').length;
  const byId = new Map(doc.lines.map((l) => [l.id, l]));
  return ['again', 'side', 'fact'].flatMap((ask) => (plan.marks ?? []).filter((m) => m.ask === ask && !m.kept).flatMap((m) => {
    const line = byId.get(m.lineId);
    const like = ask === 'again' ? byId.get(m.like) : null;
    if (line?.kind !== 'kept' || line.inserts.length || left < 2 || (like && like.kind !== 'kept')) return [];
    left -= 1;
    return [{ ask, line, mark: m }];
  }));
}

/** "Every number in them stays" was checked when the edit was made: true only while nothing else of the talk has left. */
function numbersStay(doc, plan) {
  const known = new Set([...(plan.cuts ?? []), ...(plan.marks ?? []).filter((m) => m.ask !== 'fact')].map((m) => m.lineId));
  return doc.cutRanges.length === 0 && doc.lines.every((l) => l.kind === 'kept' || known.has(l.id));
}

function questionsOf(doc, plan, rate) {
  const asked = askedLines(doc, plan);
  const groups = [
    { kind: 'unheard', list: doc.lines.filter((l) => l.missed === 'open').map((line) => ({ line })) }, // what is missing comes before what is too much
    ...['again', 'side'].map((kind) => ({ kind, list: asked.filter((a) => a.ask === kind) })),
    ...asked.filter((a) => a.ask === 'fact').map((a) => ({ kind: 'fact', list: [a] })),
  ].filter((g) => g.list.length);
  return groups.slice(0, AT_ONCE).map(({ kind, list }) => {
    const lines = list.map((a) => a.line).sort((a, b) => a.k - b.k);
    const these = new Set(lines.map((l) => l.k));
    return {
      kind, ids: lines.map((l) => l.id), n: lines.length,
      hear: total(lines.map((l) => secondsOf(doc, l))) / HEAR_RATE,
      left: lengthWhen(doc, rate, (w, line) => (kind === 'unheard' ? w.kept || these.has(line.k) : w.kept && !these.has(line.k))),
      ...(kind === 'again' ? { numbers: numbersStay(doc, plan), near: plan.by === BY_RULES } : {}), // near: no AI read it, the rules only heard most of its words again
      ...(kind === 'fact' ? { facts: list[0].mark.facts ?? [], text: textOf(doc, lines[0]) } : {}),
    };
  });
}

export const textOf = (doc, line) => line.words.map((i) => doc.words[i].text).join(' ');

/** Why a line is out: again, broke, filler, side, fact, or short (not needed there); what he cut himself is 'you', words in no line are 'unused'. */
const reasons = (plan) => new Map([...(plan.marks ?? []).map((m) => [m.lineId, m.ask]), ...(plan.cuts ?? []).map((c) => [c.lineId, c.why]), ...(plan.short?.cut ?? []).map((c) => [c.lineId, 'short'])]);

/** Where lines are out: one entry per place, between two lines that stay. */
function scissorsOf(doc, plan) {
  const why = reasons(plan);
  return doc.lines.reduce((out, line) => {
    if (line.kind === 'kept' || line.missed === 'open') return [...out, null];
    const row = { k: line.k, id: line.id, text: textOf(doc, line), seconds: secondsOf(doc, line), why: line.kind === 'retake' ? 'unused' : line.missed ? 'you' : why.get(line.id) ?? 'you' };
    const open = out.at(-1);
    return open ? [...out.slice(0, -1), [...open, row]] : [...out, [row]];
  }, []).filter(Boolean).map((lines) => ({ key: lines[0].k, n: lines.length, seconds: total(lines.map((l) => l.seconds)), lines }));
}

/**
 * The other tellings of each sentence that stays: { [k]: { at, n, others: [{ n, lineId, takeId, firstWord, lastWord, words, text }] } }.
 * wordsOf(takeId, first, last): a take's words as the screen's.
 */
function tellingsOf(doc, plan, wordsOf, asked) {
  const groupOf = new Map((plan.tellings ?? []).flatMap((g) => g.map((t) => [t.lineId, g])));
  return Object.fromEntries(doc.lines.filter((l) => l.kind === 'kept' && groupOf.has(l.id) && !asked.has(l.id)).flatMap((l) => {
    const all = groupOf.get(l.id).map((t, i) => ({ n: i + 1, ...t, words: wordsOf(t.takeId, t.firstWord, t.lastWord) })).filter((t) => t.words.length);
    const mine = all.find((t) => t.words.includes(l.words[0])) ?? all.find((t) => t.lineId === l.id);
    const others = all.filter((t) => t !== mine).map((t) => ({ ...t, text: t.words.map((i) => doc.words[i].text).join(' ') }));
    return mine && others.length ? [[l.k, { at: mine.n, n: all.length, others }]] : [];
  }));
}

/**
 * The two versions of this recording (the plan's `short`, src/edit/short-version.js), or null when there is nothing to choose: { open: 'short' | 'full', ids: the
 * lines a press on the other one takes out or puts back, seconds: { short, full }, n of `of` lines are in it, less: how many more the short one leaves out,
 * once: how many of the lines it leaves out he said only once, check: what he should look at, at: the id of its line }. { none: true }: the AI found no short one. A line with an insert on it is his choice.
 */
function versionsOf(doc, plan, rate, now) {
  const { short } = plan;
  if (!short?.out) return short?.none ? { none: true } : null;
  const byId = new Map(doc.lines.map((l) => [l.id, l]));
  const [cut, more] = [(short.cut ?? []).map((c) => byId.get(c.lineId)).filter((l) => l && l.kind !== 'kept'), short.out.map((o) => byId.get(o.lineId)).filter((l) => l?.kind === 'kept' && !l.inserts.length)];
  const open = cut.length ? 'short' : 'full';
  const lines = open === 'short' ? cut : more;
  const these = new Set(lines.map((l) => l.k));
  const heard = doc.lines.filter((l) => l.kind === 'kept' || (l.kind !== 'retake' && !l.missed));
  const n = heard.filter((l) => l.kind === 'kept').length;
  if (!lines.length || (open === 'full' && n - lines.length < 1)) return null;
  const other = lengthWhen(doc, rate, (w, line) => (open === 'short' ? w.kept || (these.has(line.k) && !w.cut) : w.kept && !these.has(line.k)));
  const once = new Set(short.out.filter((o) => o.once).map((o) => o.lineId));
  return { open, ids: lines.map((l) => l.id), seconds: open === 'short' ? { short: now, full: other } : { short: other, full: now }, n, of: heard.length, less: lines.length, once: lines.filter((l) => once.has(l.id)).length, ...(short.check ? { check: short.check } : {}), ...(short.check && byId.has(short.at) ? { at: short.at } : {}) };
}

/**
 * { doc, plan (as the screen reads it), clock (the screen's), rate (what an estimate goes by, clock.route.js options), wordsOf } -> null when the video
 * has no first edit (or one take of which nothing was cut or asked: that is the plain screen), else, frozen:
 * { before, now, about (now is an estimate), takes, byRules, versions: versionsOf(), questions (in the short version nothing is asked), asks: { [k]: kind }, scissors, out: { n, mine, parts, pauses, hear, ks } (n, parts and pauses are the number on the tab Cuts; mine of the n lines he cut himself, hear and ks are the others), tellings, over, nothing }.
 */
export function firstModel({ doc, plan, rate, clock = outputClock(doc, rate), wordsOf }) {
  if (!isFirstEdit(plan)) return null;
  const takes = new Set((plan.lineChoices ?? []).map((c) => c.takeId)).size || 1;
  const untouched = !plan.cuts?.length && !plan.marks?.length && !plan.short;
  if (takes < 2 && untouched) return null;
  const now = clock.end;
  const versions = versionsOf(doc, plan, rate, now);
  const short = versions?.open === 'short';
  const asked = short ? [] : askedLines(doc, plan);
  const scissors = scissorsOf(doc, plan);
  const cut = scissors.flatMap((s) => s.lines);
  const byApp = cut.filter((l) => l.why !== 'you');
  const ids = new Set(asked.map((a) => a.line.id));
  const least = lengthWhen(doc, rate, (w, line) => w.kept && !ids.has(line.id));
  return Object.freeze({
    before: lengthWhen(doc, { ...rate, rules: { keep: rate.rules.keep, long: Infinity }, order: undefined, known: null }, (w, line) => line.kind !== 'retake'), // as it was said, long pauses too
    now, about: clock.about === true, takes,
    byRules: plan.by === BY_RULES,
    versions,
    questions: short ? [] : questionsOf(doc, plan, rate),
    asks: Object.fromEntries(asked.map((a) => [a.line.k, a.ask])),
    scissors,
    out: { n: cut.length, mine: cut.length - byApp.length, parts: doc.cutRanges.length, pauses: doc.pauses.length, hear: total(byApp.map((l) => l.seconds)) / HEAR_RATE, ks: byApp.map((l) => l.k) },
    tellings: tellingsOf(doc, plan, wordsOf, ids),
    over: least > MAX_SECONDS ? Math.ceil(now - MAX_SECONDS) : 0,
    nothing: untouched && !cut.length && !doc.pauses.length && !doc.cutRanges.length,
  });
}

const inParts = (list) => Array.from({ length: Math.ceil(list.length / LINES_AT_ONCE) }, (_, i) => list.slice(i * LINES_AT_ONCE, (i + 1) * LINES_AT_ONCE));
/** The commands of an answer: what leaves, and what he keeps (asked no more). One request, so one Undo. */
export const answerCommands = ({ drop = [], keep = [] }) => [['drop', drop], [null, keep]]
  .flatMap(([decision, ids]) => inParts(ids).map((lineIds) => ({ type: 'lines.decision', lineIds, decision })));

/** The other version: its lines leave, or come back, all at once and with nothing answered. */
export const versionCommands = ({ open, ids }) => inParts(ids).map((lineIds) => ({ type: 'lines.decision', lineIds, decision: open === 'full' ? 'drop' : null, short: true }));

/** "Use this one": the sentence takes the words of another telling; that telling's own line leaves when it stands in the video too. */
export function tellingCommands(doc, line, telling) {
  const twin = doc.lines.find((l) => l.id === telling.lineId);
  return [
    { type: 'line.take', lineId: line.id, takeId: telling.takeId, firstWord: telling.firstWord, lastWord: telling.lastWord },
    ...(twin?.kind === 'kept' && twin.id !== line.id ? answerCommands({ drop: [twin.id] }) : []),
  ];
}

/** Everything he said, back in, and nothing asked any more. */
export const everythingBack = (plan) => answerCommands({ keep: [...new Set([...(plan.lines ?? []).filter((l) => l.status === 'dropped').map((l) => l.id), ...(plan.marks ?? []).filter((m) => !m.kept).map((m) => m.lineId)])] });

/** How many asked lines are not the same line any more (their words changed elsewhere), so they are asked no longer. A line that only has another place, or another telling, now is the same one. */
export const lostMarks = (before, after) => {
  const namesOf = (plan) => { const at = new Map((plan?.lines ?? []).map((l) => [l.id, l.takeId ? `${l.takeId} ${l.start}` : l.id])); return (m) => at.get(m.lineId) ?? m.lineId; };
  const [was, is] = [namesOf(before), namesOf(after)];
  const marks = after?.marks ?? [];
  const still = new Set([...marks.map(is), ...marks.map((m) => m.lineId)]);
  return (before?.marks ?? []).filter((m) => !m.kept && !m.cut && !still.has(was(m)) && !still.has(m.lineId)).length;
};
