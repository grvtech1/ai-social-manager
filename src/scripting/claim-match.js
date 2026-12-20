// A claim against the words of its source (A4, 20 Dec 2026): one sentence of a script said again in the source's own
// words, or not. Pure: no database, no files, no network. A figure that is in the page is not enough: "fixed 12 bugs" is
// not "reported 12 bugs", "OpenAI" is not "Anthropic", "has not fixed" is not "fixed". Only `exact` earns proof credit;
// every other answer is a flag. The word lists are explicit on purpose: extend them only with a test.
import { datesIn, numbersIn, sameFigure } from '../research/figures.js';
import { termsOf } from '../research/fact-match.js';

// Past-tense verbs whose meaning must not slide. Each group has one opposite group: a script that says "fixed" where
// the source says "reported" claims more than the source shows.
const GROUPS = {
  fixed: 'fixed patched resolved',
  reported: 'reported found discovered disclosed',
  launched: 'launched released shipped',
  announced: 'announced previewed teased',
  tested: 'tested trialled trialed',
  available: 'available rolledout',
};
const OPPOSITE = { fixed: 'reported', reported: 'fixed', launched: 'announced', announced: 'launched', tested: 'available', available: 'tested' };
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([group, words]) => words.split(' ').map((w) => [w, group])));

const NEGATORS = new Set(['not', 'never', 'no', 'nahi', 'nahin', 'without', 'cannot']); // hinglish-ok: negation words read in scripts, not UI text
const SCOPE = new Set(['all', 'every', 'everyone', 'always', 'only', 'just', 'some', 'most', 'entire', 'sab', 'sabhi', 'sirf', 'har']); // hinglish-ok: scope words read in scripts, not UI text
// Numbers said as Hinglish words. "do" (give) and "ek" (a) are left out: they are everyday words.
const SPOKEN = { zero: 0, teen: 3, chaar: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, solah: 16, bees: 20, pacchees: 25, tees: 30, chaalis: 40, pachaas: 50, sattar: 70, chauranave: 94, sau: 100, hazaar: 1000 }; // hinglish-ok: number words read in scripts, not UI text
// English number words read as figures in every lang. "one" to "ten" are left out on purpose (too ambiguous: "one of", "ten"): figures under 10 stay open.
const ENGLISH_NUMBERS = { eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUMBER_WORDS = new Set([...Object.keys(SPOKEN), ...Object.keys(ENGLISH_NUMBERS)]);
// Words that make a spoken number longer ("do hazaar pacchees", "paanch sau pachaas arab", "twenty five"): a number word beside one of them is a piece
// of a bigger number, not a figure of its own.
const PIECE_WORDS = new Set([...Object.keys(SPOKEN), ...Object.keys(ENGLISH_NUMBERS), 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'ek', 'do', 'char', 'panch', 'chhah', 'gyarah', 'barah', 'terah', 'chaudah', 'pandrah', 'satrah', 'atharah', 'unnis', 'ikkis', 'baaees', 'teis', 'chaubis', 'chhabbis', 'sattaais', 'aththaais', 'aththaavan', 'untees', 'paintees', 'paintaalis', 'saath', 'pachattar', 'assi', 'nabbe', 'ninyaanave', // hinglish-ok: number words read in scripts, not UI text
  'lakh', 'crore', 'arab', 'karod', 'million', 'billion', 'trillion', 'thousand', 'hundred']);
// Capitalised words that start a sentence or name a month are not names of anyone.
const NOT_NAMES = new Set(['the', 'a', 'an', 'it', 'its', 'he', 'she', 'they', 'we', 'i', 'this', 'that', 'these', 'those', 'on', 'in', 'at', 'last', 'next', 'today', 'yesterday', 'there', 'here', 'so', 'but', 'and', 'then', 'also', 'after', 'before', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);

// An audited verb and its opposite are one slot of the sentence ("fixed" / "reported"), so a changed verb is a mismatch, not another sentence.
const slot = (word) => (GROUP_OF[word] ? `~${[GROUP_OF[word], OPPOSITE[GROUP_OF[word]]].sort()[0]}` : word);

const HUMAN = { exact: 'not_needed', unsupported: 'needed', translated: 'needed', review: 'needed' };
const WHY = {
  exact: 'The source says the same thing.',
  unsupported: 'The source text does not back this claim.',
  contradiction: 'The source gives a different figure.',
  different_action: 'The source says something different happened.',
  different_entity: 'The source is about someone else.',
  negated: 'The source says the opposite (a "not" on one side only).',
  scope: 'The source covers fewer or more people or cases than the claim.',
  date: 'The source gives a different date.',
  translated: 'The figure is spoken in words on one side and in digits on the other: a person must check it.',
  review: 'The source uses a different action word that the app cannot compare: a person must check it.',
};
const verdict = (match, why = WHY[match]) => ({ match, human: HUMAN[match] ?? 'not_needed', why });

// "fix kiye", "report kiya", "launch hua", "fix kar diye": an English verb of a group with a Hinglish ending says the same as its past tense.
const HINGLISH_VERBS = { fix: 'fixed', patch: 'patched', resolve: 'resolved', report: 'reported', find: 'found', found: 'found', discover: 'discovered', disclose: 'disclosed', launch: 'launched', release: 'released', ship: 'shipped', announce: 'announced', preview: 'previewed', tease: 'teased', test: 'tested', trial: 'trialled' };
const HINGLISH_VERB = new RegExp(`\\b(${Object.keys(HINGLISH_VERBS).join('|')})\\s+(?:kar\\s+)?(?:kiya|kiye|ki|diya|diye|hua|hue|hui|gaya|gaye)\\b`, 'g'); // hinglish-ok: Hinglish endings read in scripts, not UI text
/** The text as compared: lower case, "rolled out" one word, a verb with a Hinglish ending in its English past tense. */
const normal = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/(?:rolled|rolling|rolls|roll) out/g, 'rolledout').replace(HINGLISH_VERB, (_, verb) => HINGLISH_VERBS[verb]).replace(/rolledout\s+(?:kar\s+)?(?:kiya|kiye|ki|diya|diye|hua|hue|hui|gaya|gaye)\b/g, 'rolledout'); // hinglish-ok: Hinglish endings read in scripts, not UI text
const wordsOf = (text) => normal(text).match(/[a-z][a-z']*/g) ?? [];
const groupOf = (word) => GROUP_OF[word] ?? GROUP_OF[word.replace(/^un/, '')];
const isAction = (word) => groupOf(word) || (word.length >= 5 && word.endsWith('ed'));
const isNegator = (word) => NEGATORS.has(word) || word.endsWith("n't") || (word.startsWith('un') && !!GROUP_OF[word.slice(2)]);

/**
 * The names in a text: capitalised words, as { name, strong }. A word that only starts a sentence is weak ("Pricing", "Cost": it is
 * capitalised anyway); it is strong when it has an inner capital or a digit ("OpenAI", "GPT5") or is capitalised again later in the
 * sentence. A plural noun or a scope word at the start ("Users", "Some") is no name at all.
 */
function namesIn(text) {
  const s = String(text ?? '');
  const all = [...s.matchAll(/\b[A-Z][A-Za-z0-9]+\b/g)].map((m) => ({ name: m[0], start: m.index === 0 || /[.!?]\s+$|\n$/.test(s.slice(0, m.index)) }));
  return all.filter((m) => !(m.start && (/s$/.test(m.name) || SCOPE.has(m.name.toLowerCase()))))
    .map((m) => ({ name: m.name.toLowerCase(), strong: !m.start || /[A-Z0-9]/.test(m.name.slice(1)) || all.some((o) => o !== m && !o.start && o.name === m.name) }));
}

/** The scope words ("only", "all") of a text, each with the nearest figure of its clause (or none): [{ word, figure }]. */
function scopeItems(text, readOf) {
  return String(text ?? '').split(/[,;:]|\bbut\b/i).flatMap((clause) => {
    const spots = [...numbersIn(clause), ...spokenFigures(clause, readOf)];
    return [...clause.toLowerCase().matchAll(/[a-z]+/g)].filter((m) => SCOPE.has(m[0])).map((m) => ({
      word: m[0],
      figure: spots.reduce((a, f) => (!a || Math.abs(f.index - m.index) < Math.abs(a.index - m.index) ? f : a), null),
    })).filter((x) => x.figure || x.word !== 'just');
  });
}

/** A sentence read for what a claim can slide on: names, actions, "not", scope words, figures, dates. lang 'en': no spoken Hinglish numbers. */
function read(text, lang = 'hi') {
  const words = wordsOf(text);
  const names = new Map(namesIn(text).filter((n) => !NOT_NAMES.has(n.name) && !NUMBER_WORDS.has(n.name)).map((n) => [n.name, n.strong]));
  const readOf = { hinglish: lang !== 'en', english: true };
  const spoken = spokenFigures(text, readOf);
  return {
    words: new Set(words),
    terms: new Set([...termsOf(normal(text))].filter((w) => !NUMBER_WORDS.has(w)).map(slot)),
    names,
    actions: new Set(words.filter(isAction)),
    groups: new Set(words.map(groupOf).filter(Boolean)),
    negated: words.some(isNegator),
    scope: scopeItems(text, readOf),
    figures: numbersIn(text),
    dates: datesIn(text),
    years: new Set(String(text ?? '').match(/\b(?:19|20)\d\d\b/g) ?? []),
    spoken: spoken.map((f) => f.value),
  };
}

/** The sentence of the excerpt that shares the most content words with the claim, or null when none is about it. */
function bestSentence(claim, excerpt) {
  const need = Math.min(2, claim.terms.size);
  const scored = String(excerpt ?? '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
    .map((s) => ({ s, n: [...read(s).terms].filter((t) => claim.terms.has(t)).length }));
  const best = scored.reduce((a, b) => (b.n > (a?.n ?? 0) ? b : a), null);
  return best && need > 0 && best.n >= need ? best.s : null;
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const sameDay = (a, b) => a.day === b.day && a.month === b.month && (a.year === null || b.year === null || a.year === b.year);
// two figures disagree only when they measure the same thing: the same unit, or both bare (a price is not a count)
const compatible = (a, b) => a.unit === b.unit;

/**
 * One name of the claim is another name in the source, and the rest of the sentence is the same: 'strong' (a real name changed),
 * 'weak' (only the sentence-opening words differ: "Pricing" / "Cost", a person decides) or null.
 */
function swappedName(c, s) {
  const missing = [...c.names].filter(([n]) => !s.words.has(n));
  const extra = [...s.names].filter(([n]) => !c.words.has(n));
  const rest = [...c.terms].filter((w) => !c.names.has(w));
  if (!missing.length || !extra.length || !rest.length || rest.filter((w) => s.terms.has(w)).length / rest.length < 0.8) return null;
  return [...missing, ...extra].some(([, strong]) => strong) ? 'strong' : 'weak';
}

/** The action words that tell the claim from its sentence: { match, why } or null. */
function actionVerdict(c, s) {
  const word = (r, group) => [...r.words].find((w) => groupOf(w) === group).replace('rolledout', 'rolled out');
  const slid = [...c.groups].find((g) => !s.groups.has(g) && s.groups.has(OPPOSITE[g]));
  if (slid) return verdict('different_action', `The claim says "${word(c, slid)}", the source says "${word(s, OPPOSITE[slid])}".`);
  const own = [...c.actions].filter((a) => !s.words.has(a) && !s.groups.has(groupOf(a)));
  const theirs = [...s.actions].filter((a) => !c.words.has(a) && !c.groups.has(groupOf(a)));
  return own.length && theirs.length ? verdict('review', `The claim says "${own[0]}", the source says "${theirs[0]}": a person must check that they mean the same.`) : null;
}

/** A figure said in words on one side and in digits on the other. */
function translated(c, s) {
  const digitsIn = (r, v) => r.figures.some((f) => f.value === v);
  return c.spoken.some((v) => !s.spoken.includes(v) && digitsIn(s, v)) || s.spoken.some((v) => !c.spoken.includes(v) && digitsIn(c, v) && !c.figures.some((f) => s.figures.some((g) => sameFigure(f, g))));
}

/** The scope words of each side that belong to a figure both have (or to none): a clause's "only 20" says nothing about "100". */
function scopeWords(c, s) {
  const has = (r, f) => f === null || [...r.figures, ...r.spoken.map((value) => ({ value, unit: '' }))].some((g) => sameFigure(g, f));
  const words = (r, other) => new Set(r.scope.filter((x) => has(other, x.figure)).map((x) => x.word));
  return [words(c, s), words(s, c)];
}

function figureVerdict(c, s) {
  const unmatched = c.figures.filter((f) => !s.figures.some((g) => sameFigure(f, g)));
  if (!unmatched.length) return null;
  const spare = s.figures.filter((g) => !c.figures.some((f) => sameFigure(f, g)));
  return unmatched.some((f) => spare.some((g) => compatible(f, g))) ? 'contradiction' : 'unsupported';
}

/** A figure the claim says in words that the source gives as another number (in digits or in words): 'contradiction', 'unsupported' or null. */
function spokenVerdict(c, s) {
  const backed = (v) => s.spoken.includes(v) || s.figures.some((f) => f.value === v);
  if (c.spoken.every(backed)) return null;
  const spare = s.spoken.some((v) => !c.spoken.includes(v)) || s.figures.some((g) => !g.unit && !c.spoken.includes(g.value) && !c.figures.some((f) => sameFigure(f, g)));
  return spare ? 'contradiction' : 'unsupported';
}

function dateVerdict(c, s) {
  const unmatched = c.dates.filter((d) => !s.dates.some((x) => sameDay(x, d)));
  if (unmatched.length) return s.dates.length ? 'date' : 'unsupported';
  // a year the source gives differently ("in 2025" / "in 2026"); a year it does not give is not a mismatch
  return s.years.size && [...c.years].some((y) => !s.years.has(y)) ? 'date' : null;
}

const spokenValue = (word, { hinglish, english }) => (hinglish && SPOKEN[word] >= 10 ? SPOKEN[word] : english ? ENGLISH_NUMBERS[word] : undefined);

/**
 * The figures a text says in words, two digits or more: [{ text, value, digits, unit, index }]. `hinglish` (default on) reads "sau",
 * "chauranave"; `english` (default off) reads "twelve", "ninety" (eleven to ninety, never one to ten). A number word beside another
 * number word, a scale word ("lakh", "arab") or a digit is a piece of a bigger number ("do hazaar pacchees") and is skipped.
 */
export function spokenFigures(text, { hinglish = true, english = false } = {}) {
  const tokens = [...String(text ?? '').matchAll(/[A-Za-z]+|\d[\d,.]*/g)];
  return tokens.flatMap((m, i) => {
    const word = m[0].toLowerCase();
    const value = spokenValue(word, { hinglish, english });
    if (!(value >= 10)) return [];
    const beside = [tokens[i - 1], tokens[i + 1]].filter(Boolean).map((x) => x[0].toLowerCase());
    if (beside.some((w) => PIECE_WORDS.has(w) || /^\d/.test(w))) return [];
    return [{ text: word, value, digits: String(value), unit: '', index: m.index }];
  });
}

/**
 * The claim against the source's words: { match, human, why }. match: exact | unsupported | contradiction | different_action
 * | different_entity | negated | scope | date | translated | review. human: 'needed' when only a person can decide.
 * Only `exact` earns proof credit. lang 'en' leaves out the spoken Hinglish numbers ("sau" = 100); the translation check comes last, so it never hides another mismatch.
 */
export function matchClaim({ claim, excerpt, lang = 'hi' }) {
  const c = read(claim, lang);
  const sentence = bestSentence(c, excerpt);
  if (!sentence) return verdict('unsupported');
  const s = read(sentence, lang);
  if (c.negated !== s.negated) return verdict('negated');
  const swap = swappedName(c, s);
  if (swap === 'strong') return verdict('different_entity');
  const action = actionVerdict(c, s);
  if (action) return action;
  const dated = dateVerdict(c, s);
  if (dated === 'date') return verdict('date');
  const figure = figureVerdict(c, s);
  if (figure === 'contradiction') return verdict('contradiction');
  const spokenOff = spokenVerdict(c, s);
  if (spokenOff === 'contradiction') return verdict('contradiction');
  if (!sameSet(...scopeWords(c, s))) return verdict('scope');
  if (swap === 'weak') return verdict('review', 'The sentences start with different words (the claim and the source name the subject differently): a person must check that they mean the same.');
  // last: a figure said in words and printed in digits is only a translation when nothing else differs
  if (translated(c, s)) return verdict('translated');
  return verdict(figure ?? spokenOff ?? dated ?? 'exact');
}
