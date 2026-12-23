// Reading facts out of a page's text, and telling when two sources say the same thing (25 Oct 2026, news radar).
// A fact's anchors are what can be checked exactly: identifiers (CVE-2026-109618, PHP 8.5.12), figures (70%, 2.58
// million, 2012) and dates (21 October). One sentence backs another only when every anchor of it is in the other and
// they share words about it; two sentences on the same thing that give one measure two values disagree.
import { datesIn, figuresIn, hasPart, isYear, partsIn, RS_GOES_ON, rsGoesOn, sameFigure, sameKind, specificFigure } from './figures.js';
import { tokensOf } from '../media/page-text.js';

const IDENTIFIERS = [/\bCVE-\d{4}-\d{4,7}\b/gi, /\bGHSA(?:-[a-z0-9]{4}){3}\b/gi, /(?<![\w.])v?\d+\.\d+\.\d+(?![\w.]*\d)/gi];
// A CVSS version ("CVSS v4.0", "CVSS 3.x") or vector ("CVSS:3.1/AV:N/…") is not a score; "out of 10" is the scale.
const CVSS_NOISE = [/CVSS:\d\.\d(?:\/[A-Z]{1,3}:[A-Z])+/g, /\bCVSS\s*v?(?:2\.0|3\.[01x]|4\.0)\b/gi, /\bout of 10\b/gi];
const CITATION = /\[\d{1,3}\]/g;
const CVSS_SCORE = /(?<![\w.])(?:10\.0|\d\.\d)(?![\w.]*\d)/g;

const GENERIC = new Set(`a an and are as at be by for from has have how i in is it its of on or that the this to was what when why will with you
  your can do does new now just about into than then them they their our we all any also after before being been both but could each even
  had her him his here more most many may might much not one only other over per said say says should since some still such there these
  those three two very well were where which while who would yet today yesterday week year years time first last including according
  like use used using make made get got via out off up down able across around among back near nearly per told added`.split(/\s+/));

/** A word as compared: lower case, without a plural ending ("vulnerabilities" is "vulnerability"). */
export function stem(word) {
  const w = word.replace(/'s$/, '');
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

// A start inside a chain of dashes and single dots after a word character is skipped: the start before it matches whenever it would (A4e).
// Only ".." ends such a chain, so a long run with no web ending ("1.1.1.1...", "a-.a-.") is scanned once, not from every start.
const WEB_ADDRESS = /(?:\bhttps?:\/\/|\b(?<!\w(?:-|\.-)*\.?))(?:[\w-]+\.)+(?:com|org|net|io|gov|edu|info|co|in|my|uk|de|fr|jp)\b\S*/gi;

/** The content words of a text (names, nouns, verbs): a Set of stems, without generic words or web addresses. */
export function termsOf(text) {
  const words = String(text ?? '').normalize('NFKC').toLowerCase().replace(WEB_ADDRESS, ' ').match(/[a-z][a-z0-9]*(?:'s)?/g) ?? [];
  return new Set(words.map(stem).filter((w) => w.length > 2 && !GENERIC.has(w)));
}

/** The identifiers in a text, lower-cased: CVE and GHSA ids and dotted versions (8.5.12). */
export function identifiersIn(text) {
  return new Set(IDENTIFIERS.flatMap((re) => [...String(text ?? '').matchAll(re)].map((m) => m[0].toLowerCase().replace(/^v/, ''))));
}

const masked = (text) => [...IDENTIFIERS, ...CVSS_NOISE, CITATION].reduce((s, re) => s.replace(re, ' '), String(text ?? ''));

/** CVSS scores a sentence gives ("rated CVSS v4.0 9.2", "a full 10.0"); [] when it does not speak of CVSS. */
export function cvssScoresIn(sentence) {
  if (!/\bcvss\b/i.test(sentence)) return [];
  return [...new Set([...masked(sentence).matchAll(CVSS_SCORE)].map((m) => m[0]))];
}

/** A sentence read for its anchors and words: { text, ids, figures, parts, partsSaid, dates, terms, cvss }. */
export function analyse(sentence) {
  const plain = masked(sentence);
  const cvss = cvssScoresIn(sentence);
  // A CVSS score is weighed on its own (sources often disagree on it): it is not an anchor of the sentence.
  const figures = figuresIn(cvss.length ? plain.replace(CVSS_SCORE, ' ') : plain).filter((f) => f.unit || f.digits.replace('.', '').length >= 2);
  const dates = [...new Set(datesIn(plain).map((d) => `${d.day}-${d.month}`))];
  // the masking drops "out of 10" as a CVSS scale, so only a CVSS sentence's parts are read from the masked text
  const worded = cvss.length ? plain : sentence;
  return { text: sentence, ids: identifiersIn(sentence), figures, parts: partsIn(worded), partsSaid: partsIn(worded, { said: true }), dates, terms: termsOf(plain), cvss };
}

// A bare 19xx / 20xx may be a year whatever word follows it ("the 2026 report"), and a year turns up on every page of a story: it must match, but
// it ties no two sentences together. "2,000" and "₹1999" are no years.
const mayBeYear = (f) => !f.unit && /^(19|20)\d\d$/.test(f.text);
const ties = (a) => a.figures.filter((f) => !mayBeYear(f));

/** The anchors that tie a sentence to another: identifiers, dates and figures other than a year. */
export const anchorCount = (a) => a.ids.size + a.dates.length + ties(a).length;

// g (of the backing sentence) stands for f: the same value and kind, and never a year for a count ("2,026 workers" is not met by "in 2026")
const meets = (f, g, sentence) => sameFigure(f, g) && sameKind(f, g, sentence) && (isYear(f) || !isYear(g));

const shared = (a, b, skip = null) => {
  let n = 0;
  for (const t of a.terms) if (b.terms.has(t) && !skip?.has(t)) n += 1;
  return n;
};
const share = (a, b) => shared(a, b) / Math.max(1, Math.min(a.terms.size, b.terms.size));

/**
 * True when sentence `b` backs sentence `a`: every identifier, figure, "N of M", digit list and date of `a` is in `b`, and they share words
 * about it. One word is enough beside an identifier, a specific figure or two anchors; one anchor needs two words, one
 * of them not `common` (the story's own words, "php", "website"); a sentence with no anchor needs eight words or more
 * and three shared words that are not common.
 */
export function backs(a, b, common = new Set()) {
  for (const id of a.ids) if (!b.ids.has(id)) return false;
  for (const f of a.figures) if (!b.figures.some((g) => meets(f, g, b.figures))) return false;
  for (const d of a.dates) if (!b.dates.includes(d)) return false;
  if (a.parts.some((p) => !hasPart(p, b.partsSaid))) return false;
  const n = shared(a, b);
  const anchors = anchorCount(a);
  if (a.ids.size || ties(a).some(specificFigure) || anchors >= 2) return n >= 1;
  if (anchors === 1) return n >= 2 && share(a, b) >= 0.25 && shared(a, b, common) >= 1;
  const own = [...a.terms].filter((t) => !common.has(t)).length;
  const specific = shared(a, b, common);
  return tokensOf(a.text).length >= 8 && specific >= 3 && specific / Math.max(1, own) >= 0.5;
}

/**
 * True when one sentence is the other word for word (six words or more): a quote or a copy of the same words,
 * which says nothing about whether a second source found it to be so.
 */
export function sameWords(a, b) {
  const [short, long] = tokensOf(a.text).length <= tokensOf(b.text).length ? [a, b] : [b, a];
  const want = tokensOf(short.text);
  if (want.length < 6) return false;
  const have = tokensOf(long.text);
  for (let i = 0; i + want.length <= have.length; i += 1) if (want.every((w, k) => have[i + k] === w)) return true;
  return false;
}

/** True when two sentences speak of the same thing (for a number they may disagree on). */
export const sameSubject = (a, b) => shared(a, b) >= 3 && share(a, b) >= 0.25;

/**
 * The measures two same-subject sentences give different values: [{ unit, a, b }] where `a` is a figure of the
 * first with a unit (%, $, hours…) and `b` the second's figures in that unit, none of them the same.
 */
export function conflicts(a, b) {
  const out = [];
  for (const f of a.figures.filter((x) => x.unit)) {
    const same = b.figures.filter((g) => g.unit === f.unit);
    if (same.length && !same.some((g) => sameFigure(f, g))) out.push({ unit: f.unit, a: f, b: same });
  }
  return out;
}

const WIRE = /\((reuters|ap|afp|pti|ani|ians|bloomberg|uni|dpa)\)\s*[-–—]/i;

/** The news agency a page credits for its story ("Oct 21 (Reuters) - …"), lower-cased, or null. */
export const wireCredit = (text) => String(text ?? '').slice(0, 3000).match(WIRE)?.[1].toLowerCase() ?? null;

const sentenceKeys = (sentences) => new Set(sentences.map((s) => tokensOf(s).join(' ')).filter((k) => k.split(' ').length >= 8));

/**
 * True when two pages are copies of one story: half or more of the shorter page's long sentences (8 words or more,
 * three at least) are in the other. A page quoting a line or two of another is not a copy of it.
 */
export function copiesOf(sentencesA, sentencesB) {
  const A = sentenceKeys(sentencesA);
  const B = sentenceKeys(sentencesB);
  if (Math.min(A.size, B.size) < 3) return false;
  let same = 0;
  for (const k of A) if (B.has(k)) same += 1;
  return same / Math.min(A.size, B.size) >= 0.5;
}

const SENTENCE_BREAK = new RegExp(`(?<=[.!?]["”’)\\]]*)(?!${RS_GOES_ON})\\s+(?=["“‘(]?[A-Z0-9])`);

/**
 * A page's text as sentences. Lines a page wraps mid-sentence are joined first (a line that goes on in lower case,
 * or after a comma), so a sentence is never cut at a line break; headings stay on their own.
 */
export function sentencesIn(text) {
  const blocks = [];
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const prev = blocks.at(-1);
    const goesOn = prev !== undefined && (rsGoesOn(`${prev} ${line}`, prev.length) || (!/[.!?:]["”’)\]]*$/.test(prev) && (/^[a-z(“"'‘0-9-]/.test(line) || /[,;(–—-]$/.test(prev))));
    if (goesOn) blocks[blocks.length - 1] = `${prev} ${line}`;
    else blocks.push(line);
  }
  return blocks.flatMap((b) => b.split(SENTENCE_BREAK)).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const MARKUP = /[<>{}]|\\"|\|\s|=\s*["']/;
// Not a statement: a reference-list line ("↑ …", "1 2 3 …", "Retrieved 21 October"), a heading ("The vulnerabilities:")
// or a cited title ('"Title".', 'Why are sites going offline?".').
const NOT_A_STATEMENT = /^[↑^]|^(?:\d+\s+){2,}|\bRetrieved\b|:$|^["“][^"”]*["”]\.?$|[?!]?["”]\.$/;

/** The sentences of a page that can stand as a quoted fact: 5 to 60 words, no page markup, no reference lines. */
export function factSentences(text) {
  return sentencesIn(text).filter((s) => {
    const n = tokensOf(s).length;
    return n >= 5 && n <= 60 && !MARKUP.test(s) && !NOT_A_STATEMENT.test(s);
  });
}

/**
 * The names a page goes by ("Wiz", "Krebs on Security", "Krebs", "Reuters" in "The Star (Reuters)", its site's name),
 * leaving out the story's own words: a sentence naming one of them relays that source ("…," the Wiz researchers
 * wrote) and does not confirm it.
 */
export function namesOf({ publisher, site, wire }, storyTerms = new Set()) {
  const name = String(publisher ?? '').trim();
  const words = name.replace(/\(.*?\)/g, ' ').replace(/^the\s+/i, '').split(/\s+/).filter(Boolean);
  const names = [name.replace(/\s*\(.*?\)\s*/g, ' ').trim(), ...[...name.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]), words[0], String(site ?? '').split('.')[0], wire];
  return [...new Set(names.filter((n) => n && n.length >= 3).map((n) => n.toLowerCase()))].filter((n) => !storyTerms.has(stem(n)));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A pattern matching any of the names as whole words, or null when there are none. */
export const namePattern = (list) => (list.length ? new RegExp(`(?<![a-z0-9])(?:${list.map(escapeRe).join('|')})(?![a-z0-9])`, 'i') : null);
