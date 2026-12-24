// Whether the passage that prints a claim's figure says the same thing as the claim (25 Dec 2026). matchClaim (claim-match.js) compares two
// sentences that share words; when they share too few it only answers "unsupported", and the fact check used to take that as proof: "fixed more
// than 100 flaws" was backed by "a perfect 100% score". Here the passage must show it: the same kind of figure, the same thing counted, the
// same action, the same "not", and some sign that it is about the claim. In doubt the answer is a reason for the owner, never proof.
// Pure: no database, no files, no network.
import { actionsIn, negatedIn } from './claim-match.js';
import { actorFault, denied, firmVerb, forecast, goneIn, hindiAction, lossIn, measureFault, oppositeVerbs, planned, verbsIn } from './claim-meaning.js';
import { countedWord, figuresIn } from '../research/figures.js';
import { stem, termsOf } from '../research/fact-match.js';

// Hindi action words matchClaim does not read. Covered: "theek kiye / hue / ho gaye" (fixed) and, only in a sentence that names a flaw, "band / solve / close /
// khatam / door / sudhar / hata kar diye", "chhutkara", "ka fix" (fixed) and "mili", "dhoondhe", "khoje" (found). Any other Hindi
// verb is not read: when the page names an action, a person decides (verbFault). Extend it only with a test.
const FLAW_NEAR = /\b(?:bugs?|flaws?|zero[\s-]days?|vulnerabilit\w+|weakness\w*|kh?ami\w*|kamzori\w*)\b/i; // hinglish-ok: words read in scripts, not UI text
const HINDI_FIXED = /\bth(?:ee|i)k\s+(?:nahin?\s+)?(?:ki|kari|kiy[ae]|kar\s+(?:di|diy[ae])|hu[aei]|ho\s+(?:gay[aei]|chuk\w+))\b/gi; // hinglish-ok: words read in scripts, not UI text
const HINDI_REMOVED = /\b(?:(?:band|solve|close|khatam|door|sudha?r|hata)\s+(?:nahin?\s+)?(?:kar\s+|ho\s+)?(?:diy[ae]|di|kiy[ae]|ki|gay[aei])|hataye|sudhare|khatam|chh?utkar\w*|k[aei]\s+(?:fix|patch|solution))\b/gi; // hinglish-ok: words read in scripts, not UI text
// "released fixes for 90 bugs" is "fixed 90 bugs"
const FIXES_FOR = /\b(?:released|shipped|issued|published)\s+(?:[a-z]+\s+){0,2}(?:fix(?:es)?|patch(?:es)?)\s+for\b/gi;
const ISSUED = /\bissued(?=\s+\d)/gi; // one Hindi word says both "issued" and "released"
/** The text with "released fixes for" as "fixed" and "issued 15 patches" as "released", for matchClaim too. */
export const plainActions = (text) => text.replace(FIXES_FOR, 'fixed').replace(ISSUED, 'released');
const HINDI_FOUND = /\b(?:mil[aei]|mil\s+gay[aei]|dhoondh\w*|dhundh\w*|khoj\w*)\b/gi; // hinglish-ok: words read in scripts, not UI text
// "jo kisi ko pata nahi thi", "jo kisi ne nahi dekhi": "previously unknown", so its "nahi" says nothing against the claim
const UNKNOWN_BEFORE = /\b(?:pata|maloom)\s+nahin?\b|\bnahin?\s+(?:pata|maloom|dekh\w*|jaant\w*)\b/gi; // hinglish-ok: words read in scripts, not UI text
// A figure of things still to be done is no figure of things fixed ("fixed 12 servers, and 100 flaws remain").
const STILL_OPEN = /\b(?:remain\w*|pending|await\w*|baaki|baki)\b/i; // hinglish-ok: words read in scripts, not UI text

// One thing under different names: a claim that says a word of `said` is met by a word of `said` or `also`, never the other way round (a "bug" may
// be a zero-day; a "zero-day" is more than a bug). A page that prints the claim's own word too tells the two apart (customers among users): then they are
// not the same, but for `general` words ("log" is anybody). Any other pair of names goes to a person. Extend it only with a test.
const SAME_THING = [
  { said: new Set(['bug', 'flaw', 'vulnerability', 'weakness', 'kami', 'kamiya', 'kamiyan', 'kamiyaan', 'kamiyon', 'khami', 'khamiya', 'khamiyan', 'khamiyaan', 'khamiyon', 'kamzori', 'kamzoriyan', 'kamzoriyon']), also: new Set(['zeroday', 'cve']), general: true }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['people', 'person', 'log', 'logon']), also: new Set(['user', 'customer', 'client', 'employee', 'worker', 'staff']), general: true }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['employee', 'worker', 'staff']) },
  { said: new Set(['user', 'customer', 'client']) },
  { said: new Set(['photo', 'image', 'picture', 'tasveer', 'tasveerein', 'tasveeron']) }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['language', 'bhasha', 'bhashaen', 'bhashayein', 'bhashaon']) }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['country', 'desh', 'deshon']) }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['city', 'shehar', 'shehron', 'shahar', 'shahron']) }, // hinglish-ok: words read in scripts, not UI text
  { said: new Set(['store', 'shop', 'dukaan', 'dukaanein', 'dukaanon']) }, // hinglish-ok: words read in scripts, not UI text
];
const FLAWS = SAME_THING[0].said;

const PHRASE_REACH = 80; // characters read after a figure for what it counts
const PHRASE_WORDS = 5;
const LABEL_WORDS = 8; // a line this short with no full stop is a heading or a table cell
const CONTEXT_REACH = 200;
const LABEL_LINES = 3;
const RIVAL_REACH = 400; // characters on either side of a price where the other rows of its table are looked for
const RIVALS_MAX = 12;
const ACTION_REACH = 300; // characters on either side of a figure where its action is looked for, however long the sentence
// "100+ flaws", "100 plus flaws", "100 se zyada flaws": the words between a figure and what it counts
const LEAD = /^[ \t-]*(?:\+|plus\b|or more\b|se\s+(?:bhi\s+)?(?:zyada|jyada|adhik|upar|kam|neeche)\b)?[ \t+-]*/i; // hinglish-ok: words read in scripts, not UI text
const HINDI_ENDINGS = new Set(['ne', 'kiya', 'kiye', 'kar', 'kari', 'hua', 'hue', 'hui', 'gaya', 'gaye', 'gayi', 'mila', 'mile', 'mili', 'theek', 'nahi', 'nahin']); // hinglish-ok: words read in scripts, not UI text

const oneWord = (text) => text.replace(/\bzero[\s-]day(s?)\b/gi, 'zeroday$1');

/** What a figure counts: the words after it, as [{ word, plural }] ("previously unknown vulnerabilities"), or [] when it counts nothing there. */
function thingsAfter(text, end) {
  const run = oneWord(text.slice(end, end + PHRASE_REACH).replace(LEAD, '')).match(/^[A-Za-z][A-Za-z'’]*(?:[ \t-]+[A-Za-z][A-Za-z'’]*)*/)?.[0] ?? '';
  const out = [];
  for (const raw of run.toLowerCase().split(/[ \t-]+/)) {
    if (!countedWord(raw) || HINDI_ENDINGS.has(raw) || out.length === PHRASE_WORDS) break;
    if (actionsIn(raw).groups.size) continue; // "100 newly discovered flaws", "100 flaws reported"
    if (!termsOf(raw).size) {
      if (out.length) break;
      continue; // "100 new flaws"
    }
    out.push({ word: stem(raw), plural: stem(raw) !== raw });
  }
  return out;
}

// "critical" of "critical servers" only describes: the plural word is what is counted, any of the words when none is a plural
function heads(things) {
  const plurals = things.filter((x) => x.plural);
  return (plurals.length ? plurals : things).map((x) => x.word);
}

const classOf = (things) => SAME_THING.find((t) => !t.general && heads(things).some((w) => t.said.has(w)));

function sameThing(claim, printedThings, page) {
  const [said, printed] = [heads(claim), heads(printedThings)];
  const apart = (w) => page.lower().has(root(w)); // the page has the claim's own word for another thing
  if (said.some((w) => printed.includes(w))) return true;
  if (said.includes('zeroday') && printedThings.some((x) => x.word === 'zeroday') && printed.some((w) => FLAWS.has(w))) return true; // "zero-day flaws"
  return SAME_THING.some((t) => said.some((w) => t.said.has(w) && (t.general || !apart(w))) && printed.some((w) => t.said.has(w) || t.also?.has(w)));
}

/** The audited actions of a text, Hindi ones too (`flaw`: its sentence names a flaw): { groups: Map(group -> word as said), others: [verbs outside the groups] }. */
function actionsOf(text, flaw) {
  const fixed = plainActions(text).replace(HINDI_FIXED, 'fixed');
  return actionsIn(flaw ? fixed.replace(HINDI_REMOVED, 'fixed').replace(HINDI_FOUND, 'found') : fixed);
}

const PART_BREAK = /[;:](?=\s|$)|,(?=\s)|[()\u2013\u2014]|\s(?:and|but|while|which|whereas|aur|lekin|phir)(?=\s)/gi; // hinglish-ok: joining words read in scripts, not UI text
const edgeWords = (text, n) => (n > 0 ? text.trim().split(/\s+/).slice(0, n) : text.trim().split(/\s+/).slice(n)).join(' ');

/** The parts of a sentence, cut at commas and joining words, but not between two joined actions ("found and fixed 100 flaws"). */
function partsOf(text, flaw) {
  const parts = [];
  let from = 0;
  for (const m of text.matchAll(PART_BREAK)) {
    const [left, right] = [text.slice(Math.max(from, m.index - PHRASE_REACH), m.index), text.slice(m.index + m[0].length, m.index + m[0].length + PHRASE_REACH)];
    if (/[a-z]/i.test(m[0]) && actionsOf(edgeWords(left, -2), flaw).groups.size && actionsOf(edgeWords(right, 3), flaw).groups.size) continue;
    parts.push({ from, text: text.slice(from, m.index) });
    from = m.index + m[0].length;
  }
  return [...parts, { from, text: text.slice(from) }];
}

/**
 * The action a figure belongs to: that of its own part of the sentence, else of the part before it ("fixed 12 bugs and 400 flaws"), else of a
 * part after it that has no figure of its own ("100 flaws, all of them fixed"): { groups, others, open, verbs, loss, part }. verbs, loss(): the same for the
 * verbs of claim-meaning.js and its words for lost money. part: the figure's own part of the sentence.
 */
function actionAt(passage) {
  const from = Math.max(0, passage.at - ACTION_REACH);
  const flaw = FLAW_NEAR.test(passage.text);
  const parts = partsOf(passage.text.slice(from, passage.at + ACTION_REACH), flaw);
  const i = parts.findLastIndex((p) => p.from <= passage.at - from);
  const read = (p) => ({ ...actionsOf(p.text, flaw), open: STILL_OPEN.test(parts[i].text) });
  const own = read(parts[i]);
  const inOrder = [parts[i], ...parts.slice(0, i).reverse(), ...parts.slice(i + 1).filter((p) => !/\d/.test(p.text))];
  const verbs = inOrder.map((p) => verbsIn(p.text)).find((v) => v.size) ?? new Map();
  const loss = () => inOrder.filter((p) => verbsIn(p.text).size || lossIn(p.text)).map((p) => lossIn(p.text))[0] ?? null;
  const near = inOrder.find((p) => actionsOf(p.text, flaw).groups.size);
  return { ...(near ? read(near) : own), others: own.others, verbs, loss, part: parts[i].text };
}

/** Why the passage does not say the claim's action about this figure, or null. `counted`: a bare count, not a price, a percent or a date. */
function actionFault(said, there, place, counted) {
  const wordOf = (a, group = [...a.groups.keys()][0]) => a.groups.get(group).replace('rolledout', 'rolled out');
  const slid = (group) => `The claim says "${wordOf(said, group)}", the source says "${wordOf(there)}".`;
  const absent = (group) => `The claim says "${wordOf(said, group)}", the source does not say that about this figure.`;
  const matched = [...said.groups.keys()].some((g) => there.groups.has(g));
  if (said.groups.has('fixed') && !there.groups.has('fixed')) return there.groups.size ? slid('fixed') : absent('fixed');
  if (said.groups.has('fixed') && there.open) return absent('fixed');
  if (matched) return null;
  if (!said.groups.size) {
    const own = there.groups.size ? said.others.find((w) => !place.text.toLowerCase().includes(w)) : null;
    return own ? `The claim says "${own}", the source says "${wordOf(there)}": a person must check that they mean the same.` : null;
  }
  // a launch is when a thing is there to buy: for a price or a day the two say the same
  const onSale = (a) => a.groups.has('launched') || a.groups.has('available');
  if (!counted && onSale(said) && onSale(there)) return null;
  if (there.groups.size) return slid();
  // a list of flaws needs no "reported"; a count of things tested or launched does need its word
  return counted && !said.groups.has('reported') ? absent() : null;
}

const MONEY = new Set(['₹', '$', '€', '£']);
const NO_VERB = new Set(['based', 'limited', 'unlimited', 'advanced', 'related', 'called', 'named', 'speed', 'indeed']); // end like a verb, name no action

/**
 * Why the verbs of claim-meaning.js speak against the passage, or null: the opposite one ("rose" / "fell"), a plan for a deed, or, for a count, a verb of
 * the claim that the passage does not have (for a price or a percent only a rise or a fall, for money a loss too) or that the app cannot read (Hindi) while the passage names an action.
 */
function verbFault(said, there, place, counted, unit) {
  const pair = oppositeVerbs(said.verbs, there.verbs);
  if (pair) return `The claim says "${pair[0]}", the source says "${pair[1]}".`;
  const acts = (a) => a.groups.size > 0 || a.verbs.size > 0;
  const lost = MONEY.has(unit) ? said.loss() : null;
  const unread = !acts(said) && !denied(said.part) ? hindiAction(said.part) : [];
  if ((acts(said) || unread.length || lost) && planned(said.part) !== planned(there.part)) return 'One side says it is done, the other that it is planned or possible.';
  if (forecast(there.part) !== forecast(said.part)) return 'One side says it is so, the other that it is expected.';
  if (lost && !there.loss()) return `The claim says "${lost}", the source does not say that about this figure.`;
  const moved = MONEY.has(unit) && ['leak', 'remove'].find((key) => said.verbs.has(key) && !there.verbs.has(key));
  if (moved) return `The claim says "${said.verbs.get(moved)}", the source does not say that about this figure.`;
  if (!acts(said) && !lost && there.verbs.has('lose')) return `The source says "${there.verbs.get('lose')}", the claim does not.`;
  const change = said.verbs.get('up') ?? said.verbs.get('down');
  if (unit && change && !there.verbs.has('up') && !there.verbs.has('down')) return `The claim says "${change}", the source does not say that about this figure.`;
  if (!counted || [...said.verbs.keys()].some((k) => there.verbs.has(k)) || [...said.groups.keys()].some((g) => there.groups.has(g))) return null;
  if (!acts(said) && goneIn(there.verbs)) return `The source says "${goneIn(there.verbs)}", the claim does not.`;
  const named = acts(there) || there.others.some((w) => !NO_VERB.has(w));
  const verb = firmVerb(said.verbs) ?? (named ? [...said.verbs.values()][0] : null);
  if (verb && !said.groups.size) return `The claim says "${verb}", the source does not say that about this figure.`;
  const known = rootsOf(place.text);
  return unread.length && named && !unread.some((w) => known.has(root(stem(w.toLowerCase())))) ? `The app cannot read what the claim says was done ("${unread.join(' ')}"): a person must check it.` : null;
}

const shownText = (f) => String(f.text ?? '').trim();
const without = ({ text, at }, f) => `${text.slice(0, at)} ${text.slice(at + f.text.length)}`;
const root = (w) => (w.length > 4 ? w.replace(/(?:ing|ed|e)$/, '') : w); // "share", "shared" and "sharing" are one word
const rootsOf = (text) => new Set([...termsOf(oneWord(text))].map(root));

const isLabel = (text) => text.trim().split(/\s+/).length <= LABEL_WORDS && !/[.!?]\s*$/.test(text);

/**
 * The words of the passage. A cell or a heading is read with its label: the lines above it, up to three, that belong to no other figure; when there are none,
 * the line below it. "Pro plan / ₹1,499 / Team plan / ₹4,999": the label of ₹4,999 is "Team plan".
 */
function passageWords(place, hit, measured) {
  const own = rootsOf(without(place, hit));
  if (!isLabel(place.text) || (own.size && !measured)) return own;
  const lines = (text) => text.split('\n').map((x) => x.trim()).filter(Boolean);
  const above = lines(place.before.slice(-CONTEXT_REACH)).slice(-LABEL_LINES);
  const label = above.slice(above.findLastIndex((x) => figuresIn(x).some((f) => f.unit)) + 1);
  const below = lines(place.after.slice(0, CONTEXT_REACH)).slice(0, 1).filter((x) => !figuresIn(x).some((f) => f.unit));
  return new Set([...own, ...rootsOf((label.length ? label : below).join('\n'))]);
}

/**
 * Why a figure beside this one is the claim's, or null: another price (or percent) close by whose label has more of the claim's words, or as many and fewer
 * others ("Nova 9" for "Nova 9 Max"). Labels are cells and headings, or the parts of one sentence ("Pro costs ₹1,499 and Team costs ₹4,999").
 */
function rivalFault(claim, place, fact, hit, page) {
  const inCell = isLabel(place.text);
  const words = rootsOf(claimPart(claim).replace(fact.text, ' '));
  const shared = (label) => [...label].filter((w) => words.has(w));
  const score = (label) => shared(label).length * 100 - (inCell ? Math.min(99, label.size - shared(label).length) : 0);
  const labelAt = (index, f) => (inCell ? passageWords(page.passageAt(index), f, true) : rootsOf(claimPart({ text: place.text, at: index - place.start }).replace(f.text, ' ')));
  const near = (f) => (inCell ? Math.abs(f.index - hit.index) <= RIVAL_REACH : f.index >= place.start && f.index < place.start + place.text.length);
  const rivals = page.figures.filter((f) => f.unit === hit.unit && f.value !== hit.value && near(f)).slice(0, RIVALS_MAX);
  if (!rivals.length) return null;
  const own = labelAt(hit.index, hit);
  // in a sentence one ordinary word in common ("score") says little: the other figure needs a name of the claim, or two words
  const telling = (label) => inCell || shared(label).length >= 2 || shared(label).some((w) => !own.has(w) && !page.lower().has(w));
  const better = rivals.find((f) => { const label = labelAt(f.index, f); return score(label) > score(own) && shared(label).length > 0 && telling(label); });
  return better ? `The source gives ${shownText(better)} for what the claim names, not ${shownText(hit)}.` : null;
}
const claimPart = (passage) => { const parts = partsOf(passage.text, false); return parts.findLast((p) => p.from <= passage.at).text; };

/**
 * Why nothing ties the passage to the claim, or null. Two words in common do, or one that is more than a name. A claim word the page never
 * prints in lower case cannot be compared (a name, or Hindi): when all are such, a shared name or the same unit has to do. An English claim has
 * no Hindi, so each of its ordinary words can be compared.
 */
function wordsFault(claim, place, fact, hit, page, lang) {
  const passage = passageWords(place, hit, !!hit.unit || fact.kind === 'date');
  const words = [...rootsOf(without(claim, fact))];
  const shared = words.filter((w) => passage.has(w));
  const plain = lang === 'en' ? lowerWords(claim.text) : new Set();
  const known = words.filter((w) => plain.has(w) || page.lower().has(w));
  const same = fact.kind === 'number' && !!unitOf(fact) && unitOf(fact) === hit.unit;
  if (shared.length >= 2 || shared.some((w) => known.includes(w)) || (shared.length && isLabel(place.text))) return null;
  if (!known.length && (shared.length || same || fact.kind === 'date')) return null;
  return `The source gives ${shownText(hit)} for something else, or the app cannot tell what it is for: a person must check it.`;
}

// "iPhone 18" on both sides: the figure is part of a name, it counts nothing. A word that only opens the sentence ("Nearly 100") is no name.
function nameBefore({ text, at }) {
  const lead = text.slice(0, at).trimEnd();
  const word = lead.slice(-30).match(/[A-Za-z]+$/)?.[0] ?? '';
  const opens = !lead.slice(0, lead.length - word.length).trim();
  return (opens ? /[A-Z]/.test(word.slice(1)) : /[A-Z]/.test(word)) ? word.toLowerCase() : '';
}
const inName = (claim, place) => !!nameBefore(claim) && nameBefore(claim) === nameBefore(place);

/** Why a count is of another thing, null when it is of the same, undefined when the words cannot tell (Hindi, or no word after the figure). */
function thingFault(claim, place, fact, hit, page, lang) {
  if (inName(claim, place)) return null;
  const said = thingsAfter(claim.text, claim.at + fact.text.length);
  if (!said.length) return undefined;
  const after = thingsAfter(place.text, place.at + hit.text.length);
  const printed = after.length ? after : [...passageWords(place, hit, false)].map((word) => ({ word, plural: true }));
  const rooted = (xs) => xs.map((x) => ({ ...x, word: root(x.word) }));
  if (after.some((x) => x.word === 'job') && [claim, place].every((x) => verbsIn(x.text).has('fire'))) return null; // "cut 500 jobs" is 500 people
  if (said.some((x) => x.word === 'employee') && after.some((x) => x.word === 'people') && /\bemploys\b/i.test(place.text)) return null;
  if (sameThing(said, printed, page) || (!after.length && sameThing(rooted(said), printed, page))) return null;
  const apart = after.length > 0 && classOf(said) && classOf(printed); // two names of the table, but not of one thing: countries and cities
  const comparable = apart || said.find((x) => lang === 'en' || x.plural || page.lower().has(root(x.word)));
  if (!comparable) return undefined;
  const name = (xs) => heads(xs).join(' ').replace('zeroday', 'zero-day');
  return after.length ? `The claim counts "${name(said)}", the source counts "${name(after)}".` : `The source does not say that ${shownText(hit)} counts "${name(said)}".`;
}

// a figure said in words has its unit and its next word in `counts` (fact-proof.js)
const unitOf = (fact) => (fact.counts ?? fact).unit;

/** True when one figure has a unit and the other is a bare count of something: "100%" is not "100 flaws", nor "100 users" for "100% of users". */
function otherKind(claim, place, fact, hit) {
  if (!!unitOf(fact) === !!hit.unit) return false; // two units are the same one already (backs, figures.js)
  const bare = hit.unit ? thingsAfter(claim.text, claim.at + fact.text.length) : thingsAfter(place.text, place.at + hit.text.length);
  const next = (fact.counts ?? fact).next;
  return bare.length > 0 && !(next === hit.next && unitOf(fact) !== '%' && hit.unit !== '%');
}

/**
 * Why the passage at `place` does not back `fact` of the claim: { why, near }, or null when it does. `near` is true when the passage is about the
 * claim but says something else (the one to show him), false when only the number is the same.
 * claim, place: { text, at, start, before, after }: a whole sentence, where its figure starts in it, where it starts on the page, the page around it.
 * fact, hit: the two figures (or dates). page: { figures, passageAt(index), lower() }, lower: the words (roots) it prints in lower case. lang: 'en' or 'hi'.
 */
export function passageFault({ claim, fact, place, hit, page, lang }) {
  if (fact.kind === 'number' && otherKind(claim, place, fact, hit)) return { why: `The source's ${shownText(hit)} is another kind of figure than the claim's ${shownText(fact)}.`, near: false };
  const counted = fact.kind === 'number' && !unitOf(fact) && !hit.unit && (!fact.decimals || fact.size > 1); // "1.8 million" is a count, "4.6" is not
  const thing = counted ? thingFault(claim, place, fact, hit, page, lang) : undefined;
  if (thing) return { why: thing, near: false };
  const negated = (text) => negatedIn(text.replace(UNKNOWN_BEFORE, ' ')) || denied(text);
  if (negated(claim.text) !== negated(place.text)) return { why: 'One side says "not", the other does not.', near: true };
  const [said, there] = [actionAt(claim), actionAt(place)];
  const isVerb = (w) => /ed$/.test(w) || actionsIn(w).groups.size > 0 || verbsIn(w).size > 0;
  const other = actionFault(said, there, place, counted) ?? verbFault(said, there, place, counted, hit.unit) ?? actorFault(claim, place, { isVerb, isWord: (w) => page.lower().has(root(stem(w.toLowerCase()))) })
    ?? (fact.kind === 'number' ? measureFault(claim, place, fact, hit) ?? (hit.unit ? rivalFault(claim, place, fact, hit, page) : null) : null);
  if (other) return { why: other, near: true };
  const words = thing === undefined ? wordsFault(claim, place, fact, hit, page, lang) : null;
  return words ? { why: words, near: false } : null;
}

/** The words (roots) a page prints in lower case: what the claim's words can be compared with. Names and headings are not in it. */
export const lowerWords = (text) => rootsOf(oneWord(text).replace(/[A-Za-z0-9]+/g, (w) => (/[A-Z]/.test(w) ? ' ' : w)));
