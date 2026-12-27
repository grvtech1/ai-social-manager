// "Facts you said": each date and number in the words of his recording that stay in the video, and the sentence of a
// page that has the same one. Words and page are both read by the app's number reader (figures.js), with the rule
// post.facts has for small counts. Nothing here says true or wrong: a fact is on a page, or it is not. Pure.
import { datesIn, figuresIn, isYear, numbersIn, sameFigure, small } from './figures.js';
import { sentencesIn } from './fact-match.js';
import { insideLine, isCutIn, wordCutsOf } from '../content/edit-words.js';
import { scriptLines } from '../edit/lines.js';

const SHOWN = 240; // a page's "sentence" can be a whole table: this much of it, around the match, is shown

/** What he says in a kept sentence: the words of its take, without the cut ones; the line's own text without them. */
function heard(plan, line, words = []) {
  const inLine = words.map((w, i) => ({ w, i })).filter(({ w }) => insideLine(w, line));
  if (!inLine.length) return line.text;
  const cut = isCutIn(wordCutsOf(plan, line.takeId));
  const holes = (plan.pieces ?? []).filter((p) => p.takeId === line.takeId).flatMap((p) => p.cutouts ?? []);
  const out = (w) => holes.some((h) => (w.start + w.end) / 2 > h.start && (w.start + w.end) / 2 < h.end);
  return inLine.filter(({ w, i }) => !cut(i) && !out(w)).map(({ w }) => w.text).join(' ');
}

/** [{ lineId, text }]: each sentence that stays in the video. wordsByTake: { [takeId]: the take's saved words }. */
export function keptSentences(pkg, wordsByTake = {}) {
  const plan = pkg?.takePlan;
  const lines = plan?.lines ?? scriptLines(pkg).map((l) => ({ ...l, status: 'kept' }));
  return lines.filter((l) => l.status === 'kept').map((l) => ({ lineId: l.id, text: heard(plan, l, wordsByTake[l.takeId]) }));
}

function factsIn({ lineId, text }) {
  const row = (fact) => ({ ...fact, lineId, sentence: text });
  const dates = datesIn(text).map((d) => ({ at: d.index, fact: row({ kind: 'date', key: `date:${d.day}-${d.month}-${d.year ?? ''}`, said: d.text, day: d.day, month: d.month, year: d.year }) }));
  const numbers = numbersIn(text, { counted: true }).filter((f) => !small(f) || f.unit)
    .map((f) => ({ at: f.index, fact: row({ kind: 'number', key: `number:${f.value}:${f.unit}`, said: f.label, value: f.value, unit: f.unit }) }));
  return [...dates, ...numbers].sort((a, b) => a.at - b.at).map((x) => x.fact);
}

/** [{ key, kind, said, sentence, lineId }] in the order he says them, each fact once. */
export function saidFacts(sentences) {
  const all = sentences.flatMap(factsIn);
  return all.filter((f, i) => all.findIndex((g) => g.key === f.key) === i);
}

/** Where a page's sentence has this fact: { at, exact } (exact: a date with the same year too), or null. */
function matchIn(fact, { dates, figures }) {
  if (fact.kind !== 'date') {
    // The unit is on both sides or on neither: "999 users" is not "₹999", and "$5 million" is not "5 million users".
    // A year of the page is no count: "founded in 2000" does not say that 2000 people left.
    const hit = figures.find((g) => !isYear(g) && g.unit === fact.unit && sameFigure(fact, g));
    return hit ? { at: hit.index, exact: true } : null;
  }
  // "only 10 may apply" is not the tenth of May: a page writes the month with a capital.
  const hits = dates.filter((d) => d.day === fact.day && d.month === fact.month && (!d.year || !fact.year || d.year === fact.year) && !/\bmay\b/.test(d.text))
    .map((d) => ({ at: d.index, exact: d.year === fact.year }));
  return hits.find((h) => h.exact) ?? hits[0] ?? null;
}

function around(sentence, at) {
  if (sentence.length <= SHOWN) return sentence;
  const from = at > 90 ? sentence.indexOf(' ', at - 90) + 1 : 0;
  const cut = sentence.slice(from, from + SHOWN);
  const part = from + SHOWN < sentence.length ? cut.replace(/\s+\S*$/, '') : cut; // the last word goes only when it may be half a word
  return `${from ? '…' : ''}${part}${from + part.length < sentence.length ? '…' : ''}`;
}

/** How many of the facts a text has: one quick read of the whole of it, to offer a page (factsOnPage reads it by sentence). */
export function howMany(facts, text) {
  const read = { dates: datesIn(text), figures: figuresIn(text, { spelled: true }) };
  return facts.filter((fact) => matchIn(fact, read)).length;
}

/** { [fact.key]: the page's own sentence } for the facts the page has. */
export function factsOnPage(facts, text) {
  const read = sentencesIn(text).flatMap((s) => s.split(/(?<=[।॥])\s+/))
    .map((sentence) => ({ sentence, dates: datesIn(sentence), figures: figuresIn(sentence, { spelled: true }) }));
  return Object.fromEntries(facts.flatMap((fact) => {
    const hits = read.flatMap((s) => {
      const hit = matchIn(fact, s);
      return hit ? [{ ...hit, sentence: s.sentence }] : [];
    });
    const best = hits.find((h) => h.exact) ?? hits[0];
    return best ? [[fact.key, around(best.sentence, best.at)]] : [];
  }));
}
