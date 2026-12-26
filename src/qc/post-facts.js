// Numbers and dates written beside the video (title, description, caption) and on its cards and page stamps that
// neither the video's words nor its sources say. Values are compared, not digits ("200K" is "200,000", "5M" is
// "50 lakh"). It only warns: he decides.
import { datesIn, figuresIn, numbersIn, sameFigure, small } from '../research/figures.js';
import { sourceText } from '../research/source-words.js';
import { disclosureLines } from '../scripting/platform.js';
import { scriptTexts } from '../scripting/fact-script.js';
import { brollTexts } from './checks.js';

const LINK = /https?:\/\/|\bwww\./i;
const CHAPTER = /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\b/;
const HASHTAG = /#[\p{L}\p{M}\p{N}_]+/gu;
const SHOWN = 3; // findings named in one check; the rest are counted
// Not facts: a paper's number, and the length a title promises ("in 30 seconds", "60 second mein").
const NOT_FACTS = [/\barxiv\s*:?\s*\d{4}\.\d{4,5}\b/gi, /\bin\s+\d{1,3}[\s-]*(?:sec(?:ond)?s?|min(?:ute)?s?)\b/gi, /\b\d{1,3}[\s-]*(?:sec(?:ond)?s?|min(?:ute)?s?)\s+(?:mein|me|में)(?![\p{L}\p{M}])/giu]; // hinglish-ok: words read in titles, not UI text
const EXAMPLE_CARDS = new Set(['prompt', 'code']); // a text to type: "under 100 words" is an instruction, not a claim

const tidy = (line) => String(line ?? '').replace(/[<>]/g, '').trim();
const dayOf = (d) => `${d.day}-${d.month}`;

/** The text he wrote, without the lines the app builds itself (links, sources, chapters, the AI sentence, tags). */
function written(text, skip) {
  return String(text ?? '').split('\n')
    .filter((line) => !LINK.test(line) && !/^\s*sources:/i.test(line) && !CHAPTER.test(line) && !skip.has(tidy(line)))
    .join('\n').replace(HASHTAG, ' ');
}
const factual = (text) => NOT_FACTS.reduce((s, re) => s.replace(re, ' '), text);

/** [{ where, text }]: every place with words of its own, in the order he meets them. */
function places(pkg) {
  const out = [
    { where: 'The YouTube title', text: pkg.platforms?.youtube?.title },
    { where: 'The YouTube description', text: pkg.platforms?.youtube?.description },
    { where: 'The Instagram caption', text: pkg.platforms?.instagram?.caption },
  ];
  if (pkg.cover?.text) out.push({ where: 'The cover', text: pkg.cover.text });
  const part = new Map(pkg.scenes.map((s, i) => [s.id, i + 1]));
  for (const t of scriptTexts({ scenes: pkg.scenes.filter((s) => !EXAMPLE_CARDS.has(s.visual?.type)) })) {
    const onCard = / \((?:on screen|pop-up)\)$/.exec(t.where); // the narration itself has no suffix
    if (onCard) out.push({ where: `A card in part ${part.get(t.where.slice(0, onCard.index))}`, text: t.text });
  }
  for (const [i, s] of pkg.scenes.entries()) {
    const where = s.broll?.kind === 'page' ? 'A stamp' : 'A card';
    for (const text of brollTexts(s.broll)) out.push({ where: `${where} in part ${i + 1}`, text });
  }
  return out;
}

/** What may be said: the narration, the claims, the sources' saved words and the fact pack's quotes. */
function allowed(pkg, evidence, brand) {
  const quotes = (pkg.factPack?.facts ?? []).flatMap((f) => [f.quote, ...(f.alsoIn ?? []).map((a) => a.quote)]);
  const words = [
    ...pkg.scenes.map((s) => s.narration), ...(pkg.claims ?? []).map((c) => c.text), ...quotes,
    ...evidence.map(sourceText), ...(pkg.sources ?? []).flatMap((s) => [s.publisher, s.title]),
    pkg.topic?.series, brand?.name, brand?.promise, // the app puts these into the title and the description itself
  ].filter(Boolean);
  const published = [...evidence, ...(pkg.sources ?? [])].flatMap((s) => [s.publishedAt, s.eventDate]).filter(Boolean)
    .map((at) => new Date(at)).filter((d) => !Number.isNaN(d.getTime()));
  return {
    figures: words.flatMap((w) => figuresIn(w, { spelled: true })),
    days: new Set([...words.flatMap((w) => datesIn(w)).map(dayOf), ...published.map((d) => dayOf({ day: d.getUTCDate(), month: d.getUTCMonth() }))]),
    disputed: (pkg.factPack?.numberDisagreements ?? []).flatMap((d) => d.values.flatMap((v) => figuresIn(v).map((figure) => ({ figure, useInstead: d.useInstead })))),
  };
}

/** [{ where, text }] — `text` is the sentence he reads. */
export function postFacts(pkg, evidence = [], { brand = null } = {}) {
  const may = allowed(pkg, evidence, brand);
  const skip = new Set(disclosureLines(pkg.disclosures ?? {}).map(tidy));
  const found = new Map(); // one sentence per place and number
  const add = (where, said, why) => found.set(`${where}|${said}`, { where, text: `${where} says ${said}. ${why}` });
  const nowhere = 'The video and its sources do not.';
  for (const place of places(pkg)) {
    const text = factual(written(place.text, skip));
    for (const f of numbersIn(text, { counted: true })) {
      if (small(f) && !f.unit) continue; // "3 reasons": a count the viewer can see, not a fact
      const clash = may.disputed.find((d) => sameFigure(f, d.figure));
      if (clash) add(place.where, f.label, `The sources disagree on this number: say "${clash.useInstead}".`);
      else if (!may.figures.some((g) => sameFigure(f, g))) add(place.where, f.label, nowhere);
    }
    for (const d of datesIn(text)) if (!may.days.has(dayOf(d))) add(place.where, d.text, nowhere);
  }
  return [...found.values()];
}

/** The quality check: pass, or a warning that names the first few places. Never a fail. */
export function postFactsCheck(pkg, evidence, options) {
  const found = postFacts(pkg, evidence, options);
  const base = { id: 'post.facts', group: 'Accuracy', label: 'Numbers beside the video are in the video or its sources' };
  if (!found.length) return { ...base, status: 'pass', detail: 'Every number in the title, caption and cards is in the video or a source.', fix: null };
  const more = found.length > SHOWN ? ` And ${found.length - SHOWN} more.` : '';
  return { ...base, status: 'warn', detail: `${found.slice(0, SHOWN).map((f) => f.text).join(' ')}${more}`, fix: 'Change the number, or add its source.' };
}
