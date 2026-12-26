// A claim against the words of its source (A4, 20 Dec 2026): one sentence of a script said again in the source's own
// words, or not. Pure: no database, no files, no network. A figure that is in the page is not enough: "fixed 12 bugs" is
// not "reported 12 bugs", "OpenAI" is not "Anthropic", "has not fixed" is not "fixed". Only `exact` earns proof credit;
// every other answer is a flag. The word lists are explicit on purpose: extend them only with a test.
import { backs, countedWord, datesIn, figuresIn, hasPart, isYear, maskCommas, mayBeYear, numbersIn, partsIn, RS_GOES_ON, sameFigure, sameKind, small, spelledIn } from '../research/figures.js';
import { stem, termsOf } from '../research/fact-match.js';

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

// Words a script adds to sell a claim ("free", "best", "delete"). No figure, name or "not" differs, so they need their own check: each one
// must be in the source sentence too, in the same meaning, or a person decides. "sabse pehle" only means "first of all".
const FIRST_TIME = /\b(?:pehli|pahli)\s+(?:baar|bar|dafa)\b|\b(?:duniya|world)\s+k[aie]\s+(?:pehl[aie]|first)\b|\bworld'?s\s+first\b|\bfirst[\s-]+(?:time|ever)\b/; // hinglish-ok: words read in scripts, not UI text
// "free" as a price: not "ad-free", "free of ads", "free up" or "free trial"; "free karta hai" (makes room) is a verb of its own
const TRIAL = /\bfree\s+(?:[\w-]+\s+){0,3}trial\b/;
const WITHOUT = /\w[-\u2010\u2013]free\b|\bads?\s+free\b|\bfree\s+(?:of|from)\s+(?!(?:any\s+)?(?:charge|cost)\b)/;
const PRICE = String.raw`(?<!\w[-\u2010\u2013])(?<!\bads?\s)\bfree\b(?!\s+up\b|\s+(?:[\w-]+\s+){0,3}trial\b|\s+(?:of|from)\s+(?!(?:any\s+)?(?:charge|cost)\b))`;
const MADE_FREE = String.raw`\s+(?:kar\w*|kiy[aei]|ho\s+ja\w*)\b`; // hinglish-ok: words read in scripts, not UI text
// "top" as praise: not a place on the screen
const TOP = String.raw`(?<!\b(?:at|on|in|to|from)\s+(?:the\s+)?)\btop\b(?![\s-]+(?:of|right|left|bar|corner|menu|row|edge)\b)`;
// "sabse" + adjective: only its own superlative backs it, not any superlative; other adjectives need "most <word>" or "<word>est"
const SUPERLATIVES = [
  ['tez|fast', 'fastest|quickest'], // hinglish-ok: words read in scripts, not UI text
  ['sast[aei]|cheap', 'cheapest|lowest[\\s-](?:price|cost)'], // hinglish-ok: words read in scripts, not UI text
  ['meh[ae]?ng[aei]|mahang[aei]', 'costliest|most expensive|highest[\\s-](?:price|cost)'], // hinglish-ok: words read in scripts, not UI text
  ['bad[aei]|big', 'biggest|largest|greatest'], // hinglish-ok: words read in scripts, not UI text
  ['ch?hot[aei]|small', 'smallest|shortest'], // hinglish-ok: words read in scripts, not UI text
  ['lamb[aei]|long', 'longest'], // hinglish-ok: words read in scripts, not UI text
  ['nay[aei]|nai|nayi|new|latest', 'latest|newest|most recent'], // hinglish-ok: words read in scripts, not UI text
  ['puran[aei]|old', 'oldest'], // hinglish-ok: words read in scripts, not UI text
  ['ac+h+[aei]|ba[dr]hiya|behtar|behtare+n|best', `best|number one|${TOP}`], // hinglish-ok: words read in scripts, not UI text
  ['[zj]yada', '(?<!\\bat )most|highest|maximum'], // hinglish-ok: words read in scripts, not UI text
  ['kam', '(?<!\\bat )least|lowest|fewest|minimum'], // hinglish-ok: words read in scripts, not UI text
  ['aa?sa+n|easy', 'easiest|simplest'], // hinglish-ok: words read in scripts, not UI text
  ['smart|samajhdar|hoshiyar', 'smartest|most (?:intelligent|capable)'], // hinglish-ok: words read in scripts, not UI text
  ['ta+[kq]a?twar|mazboot|strong|powerful', 'strongest|most powerful'], // hinglish-ok: words read in scripts, not UI text
];
const GOOD = SUPERLATIVES.find(([said]) => said.endsWith('best'))[0];
const SELLING_WORDS = [
  [new RegExp(`${PRICE}(?!${MADE_FREE})|\\b(?:muft|mufat|bina\\s+(?:paise|paisa|kharch))\\b`), new RegExp(`${PRICE}|\\b(?:muft|mufat)\\b`)], // hinglish-ok: words read in scripts, not UI text
  [new RegExp(`\\bfree(?:\\s+up\\b|${MADE_FREE})`), new RegExp(`\\bfree(?:s|d|ing|\\s+up)\\b|${PRICE}|\\b(?:muft|mufat)\\b`)], // hinglish-ok: words read in scripts, not UI text
  [TRIAL, TRIAL],
  [WITHOUT, WITHOUT],
  [/(?<!\bsabse\s+)\b(?:best|number one)\b/, new RegExp(`\\b(?:best|number one)\\b|${TOP}|\\bsabse\\s+(?:${GOOD})\\b`)], // hinglish-ok: words read in scripts, not UI text
  [/\bsabse\s+(?:pehl[ai]|pahl[ai])\b/, /\bfirst\b/], // hinglish-ok: words read in scripts, not UI text
  [FIRST_TIME, /\bfirst\b|\b(?:pehli|pahli)\s+(?:baar|bar|dafa)\b/], // hinglish-ok: words read in scripts, not UI text
  [/\bunlimited\b/, /\bunlimited\b/],
  [/\bguarantee(?:s|d|ing)?\b/, /\bguarantee(?:s|d|ing)?\b/],
  // "a clear view" is not deleting: bare "clear" counts only before what gets cleared
  [/\bdelet(?:e|es|ed|ing)\b/, /\b(?:delet|remov|eras|wip)(?:e|es|ed|ing|s)?\b|\bclear(?:s|ed|ing)\b|\bclear\s+(?:your|the|all|browsing|history|data|cache|cookies|recent|search)\b/],
];

// "fix kiye", "report kiya", "launch hua", "fix kar diye": an English verb of a group with a Hinglish ending says the same as its past tense.
const HINGLISH_VERBS = { fix: 'fixed', patch: 'patched', resolve: 'resolved', report: 'reported', find: 'found', found: 'found', discover: 'discovered', disclose: 'disclosed', launch: 'launched', release: 'released', ship: 'shipped', announce: 'announced', preview: 'previewed', tease: 'teased', test: 'tested', trial: 'trialled' };
// Hindi-only verbs (A4b). Each needs a doing ending, never the bare word: "theek" alone is "okay", "jaari hai" is "ongoing".
// Left out on purpose: "theek hua" ("it went fine"), a bare "ki" after theek/jaari (the word "that"), "pakad" (hold), "pesh kiya" (presented: no group fits).
const DONE = 'kiya|kiye|kar\\s+di(?:ya|ye)?'; // hinglish-ok: Hindi endings read in scripts, not UI text
const HINDI_VERBS = [
  [`\\btheek\\s+(?:${DONE})\\b`, 'fixed'], // hinglish-ok: "theek kiya" = fixed
  [`\\bjaari\\s+(?:${DONE}|hua|hue)\\b`, 'released'], // hinglish-ok: "jaari kiya / hua" = released (put out), not "jaari hai"
  [`\\belaan\\s+(?:${DONE})\\b`, 'announced'], // hinglish-ok: "elaan kiya" = announced
  // "ghoshna" is feminine, so "ghoshna ki" is the usual form; a "ki" that starts a phrase ("ghoshna ki tareekh") is not one
  [`\\bghoshna\\s+(?:(?:${DONE})\\b|ki(?=\\s*(?:[.!?,;]|$|gayi\\b|gai\\b|thi\\b|hai\\b)))`, 'announced'], // hinglish-ok: "ghoshna ki" = announced
  // "pakda / pakde / pakdi" = caught, which a script means as found (a bug caught); "pakde hue" is "holding", not caught
  ['\\bpakd[aei]\\b(?!\\s+(?:hua|hue|hui)\\b)', 'found'], // hinglish-ok: "pakda" = caught = found
];
const ENGLISH_VERB_ENDING = '\\s+(?:kar\\s+)?(?:kiya|kiye|ki|diya|diye|hua|hue|hui|gaya|gaye)\\b'; // hinglish-ok: Hinglish endings read in scripts, not UI text
const HINGLISH_VERB_SRC = `\\b(${Object.keys(HINGLISH_VERBS).join('|')})${ENGLISH_VERB_ENDING}`;
const ROLLEDOUT_SRC = `rolledout${ENGLISH_VERB_ENDING}`;
// A verb phrase followed by "can be" or "will be" ("theek kiya ja sakta hai", "fix kiya jayega") is not "done": it is left unread,
// and read() marks the sentence as modal so a claim and a source that differ on it go to a person.
const FUTURE_HI = 'jayega|jayegi|jayenge|jayengi|jaega|jaegi|jaenge|jaye|jaaye|jaayegi|jaayenge|hoga|hogi|honge|denge|jana\\s+hai|jaana\\s+hai'; // hinglish-ok: future words read in scripts, not UI text
const MODAL_HI = 'sakta|sakte|sakti|chahiye'; // hinglish-ok: modal words read in scripts, not UI text
const FUTURE = `${FUTURE_HI}|${MODAL_HI}`;
const MODAL = `ja|jaa|ho\\s+jayega|ho\\s+jayegi|ho\\s+jayenge|jaane\\s+chahiye|jaana\\s+chahiye|${FUTURE}`; // hinglish-ok: modal and future words read in scripts, not UI text
const NOT_MODAL = `(?!\\s+(?:${MODAL})\\b)`;
const HINGLISH_VERB = new RegExp(HINGLISH_VERB_SRC + NOT_MODAL, 'g');
const ROLLEDOUT_VERB = new RegExp(ROLLEDOUT_SRC + NOT_MODAL, 'g');
const MODAL_PHRASE = new RegExp(`(?:${[HINGLISH_VERB_SRC, ROLLEDOUT_SRC, ...HINDI_VERBS.map(([src]) => src)].join('|')})\\s+(?:${MODAL})\\b`);
// A future or modal word anywhere makes the sentence modal, even when no verb phrase is read ("theek ho jayega"); the bare "ja" is left out ("ja raha").
const MODAL_WORD = new RegExp(`\\b(?:${FUTURE})\\b`);
const hindiVerbs = (text) => HINDI_VERBS.reduce((t, [src, word]) => t.replace(new RegExp(src + NOT_MODAL, 'g'), word), text);
/** The text as compared: lower case, "rolled out" one word, a verb with a Hinglish ending in its English past tense. */
const normal = (text) => hindiVerbs(String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/(?:rolled|rolling|rolls|roll) out/g, 'rolledout').replace(HINGLISH_VERB, (_, verb) => HINGLISH_VERBS[verb]).replace(ROLLEDOUT_VERB, 'rolledout'));
// a possessive 's and a quote mark round a word are not part of it ("OpenAI's", "'Gemini'" are the words OpenAI and Gemini)
const bare = (word) => word.replace(/'s$/, '').replace(/'+$/, '');
const wordsOf = (text) => (normal(text).match(/[a-z][a-z']*/g) ?? []).map(bare);
const groupOf = (word) => GROUP_OF[word] ?? GROUP_OF[word.replace(/^un/, '')];
const isAction = (word) => groupOf(word) || (word.length >= 5 && word.endsWith('ed'));
const isNegator = (word) => NEGATORS.has(word) || word.endsWith("n't") || (word.startsWith('un') && !!GROUP_OF[word.slice(2)]);

// A4c: the tense of each audited action: done (past, perfect), future or modal. It is read from the words right next to the action verb
// ("will fix", "plans to launch", "fix karega", "fix kiya jayega"), never from a word elsewhere in the sentence. A claim and a source
// that give one action in different tenses are not the same sentence. The word lists are explicit on purpose: extend them only with a test.
const BASE_VERBS = new Set(Object.keys(HINGLISH_VERBS).filter((v) => v !== 'found'));
// the -ing form of each base verb ("rolling out" is read as one word, "rollingout", before the text is normalised)
const ING_VERBS = { launching: 'launch', fixing: 'fix', patching: 'patch', resolving: 'resolve', reporting: 'report', finding: 'find', discovering: 'discover', disclosing: 'disclose', releasing: 'release', shipping: 'ship', announcing: 'announce', previewing: 'preview', teasing: 'tease', testing: 'test', trialing: 'trial', trialling: 'trial', rollingout: 'rolledout' };
const FILLER = "(?:\\s+(?:also|soon|now|then|just|finally|not|never|be|been|being|have))*";
const BEFORE_FUTURE = new RegExp(`(?:\\bwill|\\bshall|'ll|\\bwon't|\\bgoing\\s+to|\\bplans?\\s+(?:to|on)|\\bplanning\\s+(?:to|on)|\\bset\\s+to|\\bexpected\\s+to|\\babout\\s+to|\\bpreparing\\s+to|\\baims?\\s+to|\\bwants?\\s+to|\\bintends?\\s+to|\\byet\\s+to)${FILLER}\\s*$`);
const BEFORE_MODAL = new RegExp(`\\b(?:can|could|may|might|would|should|must|cannot|can't|couldn't)${FILLER}\\s*$`);
const BEFORE_DONE = new RegExp(`\\b(?:did|didn't)${FILLER}\\s*$`); // "did not launch"
const BEFORE_AUX = new RegExp(`\\b(?:is|are|am|be)(?:n't)?${FILLER}\\s*$`); // "is launching" reads as future, never as done; "was launching" has no tense
// a verb form before "to" ("Ships to release", "Plans to fix") is no subject
const NOT_SUBJECT = new Set([...BASE_VERBS, ...Object.keys(GROUP_OF), ...Object.keys(ING_VERBS), ...[...BASE_VERBS].flatMap((v) => [`${v}s`, `${v}es`]),
  ...['plan', 'aim', 'want', 'intend', 'prepare'].flatMap((v) => [v, `${v}s`, `${v}d`, `${v}ed`])]);
const HEADLINE = new RegExp(`\\b([A-Z][A-Za-z0-9]*)\\s+to\\s+(?=(?:${[...BASE_VERBS].join('|')}|roll\\s+out)\\b)`, 'g'); // "Google to launch" is "Google will launch"
const AFTER_FILLER = '^(?:\\s+(?:kar|kiya|kiye|ki|diya|diye|ja|jaa|jaane|jaana|ho|nahi|nahin))*\\s+'; // hinglish-ok: Hinglish verb endings read in scripts, not UI text
const AFTER_FUTURE = new RegExp(`${AFTER_FILLER}(?:${FUTURE_HI}|kar(?:ega|egi|enge|engi|unga|ungi|oge)|dega|degi|(?:karne|hone)\\s+(?:wala|wali|wale|ja\\s+(?:raha|rahi|rahe))|karna\\s+chaht[aie])\\b`); // hinglish-ok: future words read in scripts, not UI text
const AFTER_MODAL = new RegExp(`${AFTER_FILLER}(?:${MODAL_HI})\\b`);
const AFTER_DONE = new RegExp(`^(?:\\s+(?:nahi|nahin))*\\s+(?:(?:kar\\s+)?(?:kiya|kiye|ki|diya|diye)|ho\\s+(?:gaya|gayi|gaye))\\b`); // hinglish-ok: Hinglish verb endings read in scripts, not UI text

// the markers sit within a few words of the verb: only this many characters round it are read (a long text stays linear)
const TENSE_WINDOW = 120;

/** The tenses each audited action of a text is given in: Map of slot -> Set of 'done' | 'future' | 'modal'. */
function tensesOf(text) {
  const raw = String(text ?? '');
  const rolledDone = /\brolled\s*out\b/i.test(raw);
  const t = normal(raw.replace(HEADLINE, (m, w) => (NOT_SUBJECT.has(w.toLowerCase()) ? m : `${w} will `)).replace(/\brolling\s+out\b/gi, 'rollingout'));
  const tenses = new Map();
  for (const m of t.matchAll(/[a-z][a-z']*/g)) {
    const word = bare(m[0]);
    const past = Object.hasOwn(GROUP_OF, word) && word !== 'rolledout';
    const ing = Object.hasOwn(ING_VERBS, word);
    const base = BASE_VERBS.has(word) || word === 'rolledout';
    if (!past && !base && !ing) continue;
    const before = t.slice(Math.max(0, m.index - TENSE_WINDOW), m.index).split(/[,;:.!?]/).pop();
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + TENSE_WINDOW).split(/[,;:.!?]/)[0];
    const marked = BEFORE_FUTURE.test(before) ? 'future' : BEFORE_MODAL.test(before) ? 'modal' : null;
    const own = (ing && BEFORE_AUX.test(before) ? 'future' : null)
      ?? (base && BEFORE_DONE.test(before) ? 'done' : null)
      ?? (base && AFTER_FUTURE.test(after) ? 'future' : base && AFTER_MODAL.test(after) ? 'modal' : base && AFTER_DONE.test(after) ? 'done' : null)
      ?? (past || (word === 'rolledout' && rolledDone) ? 'done' : null);
    const tense = marked ?? own;
    if (!tense) continue;
    const key = slot(HINGLISH_VERBS[ING_VERBS[word] ?? word] ?? ING_VERBS[word] ?? word);
    tenses.set(key, new Set([...(tenses.get(key) ?? []), tense]));
  }
  return tenses;
}

// A4d: model versions. A name word joined to a version ("GPT-5", "o4-mini", "Gemini 2.5 Pro", "Llama-3.1-70B", "iOS 18") is one name: another
// version or tier is another model. The digits of a version are no figure. Spoken versions ("GPT paanch") are not read.
const ci = (word) => [...word].map((ch) => `[${ch.toUpperCase()}${ch}]`).join('');
const TIERS = ['pro', 'flash', 'mini', 'ultra', 'nano', 'max', 'plus', 'lite', 'turbo'];
// A count is no version: a number cut short ("4090"), one with a thousands comma ("2,500"), or one with a magnitude word, "%" or "x" after it ("800 million", "20%", "2x").
// figures.js has no list of magnitude words to import (its NUMBER pattern holds them inline), so this closed list stands here; extend it only with a test.
const COUNT_WORDS = ['thousand', 'hundred', 'million', 'billion', 'trillion', 'lakh', 'crore', 'karod', 'arab', 'hazaar', 'sau', 'mn', 'bn', 'percent', 'pratishat', 'fisadi', 'feesadi']; // hinglish-ok: magnitude words read in scripts, not UI text
const NOT_A_COUNT = `(?!\\d|[.,]\\d)(?!\\s*(?:%|(?:${COUNT_WORDS.map(ci).join('|')})(?![A-Za-z0-9])|[xX](?![A-Za-z0-9])))`;
const VERSION_TAIL = `(\\d{1,3}(?:\\.\\d+)*)${NOT_A_COUNT}([A-Za-z](?![A-Za-z0-9]))?((?:[-\\s]+(?:${TIERS.map(ci).join('|')}|\\d+(?:\\.\\d+)?[Bb])(?![A-Za-z0-9])){0,2})`;
const VERSION_JOINED = new RegExp(`(?<![A-Za-z0-9])([A-Za-z]{1,12})-?${VERSION_TAIL}`, 'g');
const VERSION_SPACED = new RegExp(`(?<![A-Za-z0-9])([A-Za-z]{2,12})\\s+${VERSION_TAIL}`, 'g');
// words that sit before a number without naming a model: dates, money, places in a document
const VERSION_NOT_BASE = new Set([...NOT_NAMES, 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'usd', 'eur', 'inr', 'gbp', 'rs', 'jpy', 'cny', 'aud', 'cad',
  'top', 'pre', 'post', 'mid', 'non', 'anti', 'over', 'under', 'version', 'page', 'chapter', 'section', 'step', 'day', 'week', 'month', 'year', 'part', 'level', 'phase', 'round', 'figure', 'table', 'number', 'item', 'episode', 'season', 'vol', 'volume', 'no']);
// the word at `index` opens a sentence or a line (only the 40 characters before it are read)
const startsSentence = (text, index) => {
  const lead = text.slice(Math.max(0, index - 40), index);
  return (index <= 40 && /^\s*$/.test(lead)) || /(?:[.!?]\s+|\n\s*)$/.test(lead);
};
// a spaced base needs a capital, and a plain capitalised word that only starts the sentence ("Cost 20") is a name only with a dotted version or a tier ("Llama 3.1 70B")
const spacedBase = (m, text) => /[A-Z]/.test(m[1]) && (/[A-Z]/.test(m[1].slice(1)) || m[2].includes('.') || m[4] !== '' || !startsSentence(text, m.index));

// "a fix", "to fix", "can fix": the word before says that nothing is done yet, or that it is a noun
const NOT_DONE_YET = new Set(['a', 'an', 'the', 'no', 'any', 'for', 'to', 'be', 'will', 'would', 'shall', 'can', 'could', 'may', 'might', 'should', 'must']);
const BEFORE_FIGURE = new Set(['more', 'less', 'than', 'over', 'about', 'around', 'nearly', 'almost', 'up', 'to', 'at', 'least', 'all', 'the', 'these', 'some']);

/**
 * The audited actions a text says are done or going on, in English or with a Hinglish ending: groups, a Map of group -> the word as said ("fixed",
 * "reporting"). "fixes" and "report" count only right before a figure ("fixes 100 bugs"): elsewhere they may be nouns. others: verbs of no group.
 * matchClaim reads past forms only; the credit check (claim-credit.js) needs the others too, as a page says "reporting 100 bugs".
 */
export function actionsIn(text) {
  const words = (normal(text).match(/[a-z][a-z']*|\d[\d,.]*/g) ?? []).map(bare);
  const figureNext = (i) => { let k = i + 1; while (BEFORE_FIGURE.has(words[k])) k += 1; return /^\d/.test(words[k] ?? ''); };
  const groups = new Map();
  words.forEach((w, i) => {
    if (NOT_DONE_YET.has(words[i - 1])) return;
    const past = own(GROUP_OF, w) ?? own(GROUP_OF, own(HINGLISH_VERBS, own(ING_VERBS, w)));
    const group = past ?? (figureNext(i) ? own(GROUP_OF, own(HINGLISH_VERBS, stem(w))) : undefined);
    if (group && !groups.has(group)) groups.set(group, w);
  });
  return { groups, others: words.filter((w) => isAction(w) && !groupOf(w) && !PIECE_WORDS.has(w)) };
}

/** True when the text has a "not" ("never", "nahi", "unfixed"). */
export const negatedIn = (text) => wordsOf(text).some(isNegator); // hinglish-ok: negation words read in scripts, not UI text

/** The model versions of a text: [{ base, version, tier, text, index, end }], base lower case, tier as words ("pro", "70b"). */
function versionsIn(text) {
  const s = String(text ?? '');
  const found = (re, spaced) => [...s.matchAll(re)].filter((m) => !VERSION_NOT_BASE.has(m[1].toLowerCase()) && (!spaced || spacedBase(m, s)))
    .map((m) => ({ base: m[1].toLowerCase(), version: (m[2] + (m[3] ?? '')).toLowerCase(), tier: m[4].toLowerCase().replace(/[-\s]+/g, ' ').trim(), text: m[0], index: m.index, end: m.index + m[0].length }));
  const joined = found(VERSION_JOINED, false);
  const spaced = found(VERSION_SPACED, true).filter((v) => !joined.some((j) => v.index < j.end && j.index < v.end));
  return [...joined, ...spaced].sort((a, b) => a.index - b.index);
}

/** What the source says to one version of the claim: { match, why } or null (the same, or more than the claim says). */
function versionOne(v, s) {
  const same = s.versions.filter((x) => x.base === v.base);
  if (!same.length) return s.words.has(v.base) && !s.versions.length ? verdict('review', `The claim says "${v.text}", the source does not say which version.`) : null;
  if (same.some((x) => x.version === v.version && x.tier === v.tier)) return null;
  const sameVersion = same.filter((x) => x.version === v.version);
  if (!sameVersion.length) return verdict('different_entity', `The claim says "${v.text}", the source says "${same[0].text}": a different version.`);
  if (!v.tier) return null; // the source names more than the claim: left as it was
  if (sameVersion.every((x) => !x.tier)) return verdict('review', `The claim says "${v.text}", the source does not say which version.`);
  return verdict('different_entity', `The claim says "${v.text}", the source says "${sameVersion[0].text}": a different model.`);
}

/** Every version the claim names is read: the first different_entity (in claim order), else the first review, else null. */
function versionVerdict(c, s) {
  const found = c.versions.map((v) => versionOne(v, s)).filter(Boolean);
  return found.find((x) => x.match === 'different_entity') ?? found[0] ?? null;
}

/** One action both sides give, with no tense in common: a review that names both tenses, or null. */
function tenseVerdict(c, s) {
  for (const [key, own] of c.tenses) {
    const theirs = s.tenses.get(key);
    if (theirs && ![...own].some((x) => theirs.has(x))) return verdict('review', `The claim says the action is "${[...own][0]}", the source says it is "${[...theirs][0]}": a person must check that they mean the same.`);
  }
  return null;
}

/**
 * The names in a text: capitalised words, as { name, strong }. A word that only starts a sentence is weak ("Pricing", "Cost": it is
 * capitalised anyway); it is strong when it has an inner capital or a digit ("OpenAI", "GPT5") or is capitalised again later in the
 * sentence. A plural noun or a scope word at the start ("Users", "Some") is no name at all.
 */
export function namesIn(text) {
  const s = String(text ?? '');
  // opens a sentence or a line: only the white space before the word is walked back, so a long text stays linear
  const opens = (at) => {
    let k = at;
    while (k > 0 && /\s/.test(s[k - 1])) k -= 1;
    return at === 0 || s[at - 1] === '\n' || (k < at && /[.!?]/.test(s[k - 1] ?? ''));
  };
  const all = [...s.matchAll(/\b[A-Z][A-Za-z0-9]+\b/g)].map((m) => ({ name: m[0], start: opens(m.index) }));
  const inside = new Set(all.filter((m) => !m.start).map((m) => m.name));
  return all.filter((m) => !(m.start && (/s$/.test(m.name) || SCOPE.has(m.name.toLowerCase()))))
    .map((m) => ({ name: m.name.toLowerCase(), strong: !m.start || /[A-Z0-9]/.test(m.name.slice(1)) || inside.has(m.name) }));
}

// A4f: a one-digit figure ("$3", "5%", "2x") is a requirement of the claim only: it is no anchor of a scope word, it never backs a bigger figure and it never counts as a shared figure (small, figures.js)

/**
 * The scope words ("only", "all") of a text, each with the nearest figure of its clause (or none): [{ word, figure }]. A clause ends at a
 * comma, semicolon, colon or "but", but never inside a figure ("₹1,499"). A small figure and the digits of a model version ("7B" of
 * "Llama 7B") are no anchor.
 */
function scopeItems(text, readOf) {
  const s = String(text ?? '');
  const versions = versionsIn(s);
  const figures = numbersIn(s).filter((f) => !small(f) && !versions.some((v) => insideVersion(f, v) && !SCOPE.has(v.base))); // "Only 10.0" is a scope word and a figure, no version
  const ends = [...maskCommas(s).matchAll(/[,;:]|\bbut\b/gi)].map((m) => [m.index, m.index + m[0].length]);
  let from = 0;
  let k = 0;
  return [...ends.map(([a, b]) => { const r = [from, a]; from = b; return r; }), [from, s.length]].flatMap(([a, b]) => {
    while (k < figures.length && figures[k].index < a) k += 1;
    const clause = s.slice(a, b);
    const mine = [];
    for (let i = k; i < figures.length && figures[i].index < b; i += 1) mine.push({ ...figures[i], index: figures[i].index - a });
    const spots = [...mine, ...spokenFigures(clause, readOf)];
    return [...clause.toLowerCase().matchAll(/[a-z]+/g)].filter((m) => SCOPE.has(m[0])).map((m) => ({
      word: m[0],
      figure: spots.reduce((best, f) => (!best || Math.abs(f.index - m.index) < Math.abs(best.index - m.index) ? f : best), null),
    })).filter((x) => x.figure || x.word !== 'just');
  });
}

// The years of a text: a bare 19xx / 20xx, as figures.js reads a year ("₹1999", "$2000" and "2024 hours" are figures, no year).
function yearsIn(text) {
  const s = String(text ?? '');
  const figures = figuresIn(s).filter((f) => /^(19|20)\d\d$/.test(f.digits) && !isYear(f));
  return new Set([...s.matchAll(/\b(?:19|20)\d\d\b/g)].filter((m) => !figures.some((f) => f.index <= m.index && m.index < f.index + f.text.length)).map((m) => m[0]));
}

const overlaps = (a, b) => a.index < b.index + b.text.length && b.index < a.index + a.text.length;

/** A sentence read for what a claim can slide on: names, actions, "not", scope words, figures, dates. lang 'en': no spoken Hinglish numbers. */
function read(text, lang = 'hi') {
  const words = wordsOf(text);
  const versions = versionsIn(text);
  const names = new Map(namesIn(text).filter((n) => !NOT_NAMES.has(n.name) && !NUMBER_WORDS.has(n.name)).map((n) => [n.name, n.strong]));
  const readOf = { hinglish: lang !== 'en', english: true };
  const spoken = spokenFigures(text, readOf);
  const piecesOfSpoken = (f) => spoken.some((sp) => overlaps(f, sp) && !sp.values.includes(f.value));
  // a lone English number word that counts a word ("three users", "two minutes"), as a figure; "two million" and "twenty five" are read by the spoken reader, Hinglish "do" / "ek" are not read here
  const loneWords = spelledIn(text).filter((w) => w.value >= 2 && w.value <= 9 && countedWord(w.next) && !COUNT_WORDS.includes(w.next) && !spoken.some((sp) => overlaps(w, sp)));
  return {
    words: new Set(words),
    terms: new Set([...termsOf(normal(text))].filter((w) => !NUMBER_WORDS.has(w)).map(slot)),
    names,
    actions: new Set(words.filter(isAction)),
    groups: new Set(words.map(groupOf).filter(Boolean)),
    negated: words.some(isNegator),
    scope: scopeItems(text, readOf),
    figures: [...numbersIn(text, { counted: true }), ...loneWords].filter((f) => !piecesOfSpoken(f)),
    spelled: spelledIn(text), // English number words with the word they count: "three users" backs "3 users"
    printed: figuresIn(text).map((f) => f.value), // every printed figure, years too: a spoken 2025 can be printed 2,025
    dates: datesIn(text),
    years: yearsIn(text),
    yearLike: new Set(String(text ?? '').match(/\b(?:19|20)\d\d\b/g) ?? []), // every bare 19xx / 20xx, read as a year or not
    parts: partsIn(text),
    partsSaid: partsIn(text, { said: true }),
    spoken: spoken.flatMap((f) => f.values),
    spokenGroups: spoken.map((f) => f.values),
    plain: spoken.filter((f) => f.english).flatMap((f) => f.values),
    modal: MODAL_PHRASE.test(normal(text)) || MODAL_WORD.test(normal(text)),
    tenses: tensesOf(text),
    versions,
  };
}

// A4d: the digits of a version are no figure on a side only when the other side names the same model ("Gemini 2.5" both sides). A version the other
// side never names keeps its digits as figures, so it cannot earn credit. New objects: neither read is changed.
const insideVersion = (f, v) => f.index >= v.index && f.index + f.text.length <= v.end;
const withoutSharedVersions = (r, other) => ({ ...r, figures: r.figures.filter((f) => !r.versions.some((v) => insideVersion(f, v) && other.versions.some((x) => x.base === v.base))) });

// a sentence ends at ".", "!" or "?" and at a new line, never at the dot of "Rs. 1,999"
const EXCERPT_BREAK = new RegExp(`(?!${RS_GOES_ON})(?:(?<=[.!?])\\s+|\\n+)`);

/** The sentence of the excerpt that shares the most content words with the claim, or null when none is about it. */
function bestSentence(claim, excerpt) {
  const need = Math.min(2, claim.terms.size);
  const scored = String(excerpt ?? '').split(EXCERPT_BREAK).map((s) => s.trim()).filter(Boolean)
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

/** The first "sabse <adjective>" of the claim whose own superlative the source does not say, or undefined. */
function unbackedSabse(said, source) {
  const backs = (adj) => {
    const [own, english] = SUPERLATIVES.find(([words]) => new RegExp(`^(?:${words})$`).test(adj)) ?? [adj, `most ${adj}|${adj}est`];
    return new RegExp(`\\bsabse\\s+(?:${own})\\b|\\b(?:${english})\\b`).test(source);
  };
  return [...said.matchAll(/\bsabse\b(?!\s+(?:pehl[aei]|pahl[aei]|pehele|phele)\b)(?:\s+([a-z]+))?/g)].find(([, adj]) => !(adj ? backs(adj) : /\bsabse\b/.test(source)))?.[0]; // hinglish-ok: words read in scripts, not UI text
}

/** The first selling word of the claim that its source sentence does not say, or null. */
function unbackedWord(claim, sentence) {
  const [said, source] = [claim, sentence].map((text) => normal(text).replace(/\bfeel free\b/g, '')); // "feel free" is an invitation, not a price
  return SELLING_WORDS.map(([word, backed]) => (backed.test(source) ? null : said.match(word)?.[0])).find(Boolean) ?? unbackedSabse(said, source) ?? null;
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

/** A figure said in words on one side and in digits on the other. A longer English number word ("twenty five", "two million") is read like its digits: no translation. */
function translated(c, s) {
  const digitsIn = (r, v) => r.printed.includes(v);
  // a figure with two values is a translation when either one is printed on the other side (and neither is said the same way there)
  const said = (r, other) => r.spokenGroups.some((group) => !group.some((v) => other.spoken.includes(v)) && group.some((v) => !r.plain.includes(v) && digitsIn(other, v)));
  return said(c, s) || (said(s, c) && !c.figures.some((f) => !small(f) && s.figures.some((g) => !small(g) && sameFigure(f, g))));
}

/** The scope words of each side that belong to a figure both have (or to none): a clause's "only 20" says nothing about "100". */
function scopeWords(c, s) {
  const has = (r, f) => f === null || [...r.figures.filter((g) => !small(g)), ...r.spoken.map((value) => ({ value, unit: '' }))].some((g) => sameFigure(g, f));
  const words = (r, other) => new Set(r.scope.filter((x) => has(other, x.figure)).map((x) => x.word));
  return [words(c, s), words(s, c)];
}

// a count is not met by a bare number that may be a year and counts another word ("2,026 workers" is not "the 2026 report")
const yearForCount = (f, g) => !mayBeYear(f) && mayBeYear(g) && f.next !== g.next;

function figureVerdict(c, s) {
  const unmatched = c.figures.filter((f) => !s.figures.some((g) => backs(f, g) && sameKind(f, g, s.figures) && !yearForCount(f, g)) && !s.plain.includes(f.value) && !(small(f) && s.spelled.some((w) => w.value === f.value && w.next === f.next && w.unit === f.unit)));
  if (!unmatched.length) return null;
  const plainSpare = s.plain.filter((v) => !c.figures.some((f) => f.value === v)).map((value) => ({ value, unit: '' }));
  const spare = [...s.figures.filter((g) => !c.figures.some((f) => sameFigure(f, g))), ...plainSpare];
  return unmatched.some((f) => spare.some((g) => compatible(f, g))) ? 'contradiction' : 'unsupported';
}

/** A figure the claim says in words that the source gives as another number (in digits or in words): 'contradiction', 'unsupported' or null. */
function spokenVerdict(c, s) {
  const backed = (group) => group.some((v) => s.spoken.includes(v) || s.printed.includes(v));
  if (c.spokenGroups.every(backed)) return null;
  const spare = s.spokenGroups.some((group) => !group.some((v) => c.spoken.includes(v))) || s.figures.some((g) => !g.unit && !c.spoken.includes(g.value) && !c.figures.some((f) => sameFigure(f, g)));
  return spare ? 'contradiction' : 'unsupported';
}

/** An "N of M" or a digit list the source does not have: 'contradiction' when it has another one, 'unsupported' when it has none, or null. */
function partVerdict(c, s) {
  const off = c.parts.filter((p) => !hasPart(p, s.partsSaid));
  if (!off.length) return null;
  const isOf = (p) => p.includes(' of');
  return off.some((p) => s.partsSaid.some((q) => isOf(q) === isOf(p))) ? 'contradiction' : 'unsupported';
}

function dateVerdict(c, s) {
  const unmatched = c.dates.filter((d) => !s.dates.some((x) => sameDay(x, d)));
  if (unmatched.length) return s.dates.length ? 'date' : 'unsupported';
  // a year the source gives differently ("in 2025" / "in 2026"). A source that gives no year is no mismatch, unless it prints another
  // year-like number ("2026 products", "₹1999"): that may be its year, read as a figure.
  const differs = (y) => !s.years.has(y) && (s.years.size > 0 || (s.yearLike.size > 0 && !s.yearLike.has(y)));
  return [...c.years].some(differs) ? 'date' : null;
}

const spokenValue = (word, { hinglish, english }) => (hinglish && SPOKEN[word] >= 10 ? SPOKEN[word] : english ? ENGLISH_NUMBERS[word] : undefined);

// The pieces of a compound spoken number ("do hazaar pacchees", "twenty five", "2.5 lakh"): small words (1 to 99) and scale words.
const HI_SMALL = { ...Object.fromEntries(Object.entries(SPOKEN).filter(([, v]) => v > 0 && v < 100)), ek: 1, do: 2 }; // hinglish-ok: number words read in scripts, not UI text
const HI_SCALES = { sau: 100, hazaar: 1e3, lakh: 1e5, crore: 1e7, karod: 1e7, arab: 1e9 }; // hinglish-ok: number words read in scripts, not UI text
const EN_SMALL = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ...ENGLISH_NUMBERS };
const EN_SCALES = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
// "5 million" is already read as a printed figure, so a digit before these two is not read twice.
const PRINTED_SCALES = new Set(['million', 'billion']);
const SPACE_ONLY = /^[\s-]+$/;
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

/** One token as a piece of a number: { small | scale | digit }, { blocked } (a number word this lang does not read), or null (not a number). */
function pieceOf(token, { hinglish, english }) {
  if (/^\d/.test(token)) return { digit: Number(token.replace(/,/g, '')) };
  const word = token.toLowerCase();
  const scale = (hinglish ? own(HI_SCALES, word) : undefined) ?? (english ? own(EN_SCALES, word) : undefined);
  if (scale) return { scale, word, hi: hinglish && own(HI_SCALES, word) !== undefined };
  const hi = hinglish ? own(HI_SMALL, word) : undefined;
  if (hi) return { small: hi, hi: true, soft: word === 'do' || word === 'ek' }; // hinglish-ok: "do" (give) and "ek" (a) are everyday words
  const en = english ? own(EN_SMALL, word) : undefined;
  if (en) return { small: en, tens: en >= 20 && en % 10 === 0, ones: en < 10 };
  return PIECE_WORDS.has(word) ? { blocked: true } : null;
}

/**
 * The value of one run of pieces, or null when it is not one sensible number. A small word may follow another only as English tens + ones
 * ("twenty five"); a scale word needs a small word or digit before it ("teen hazaar", "2.5 lakh"), or stands alone; a digit must sit
 * right before a scale word ("sau 50" is two things, not 150).
 */
function composeSpoken(pieces) {
  const end = pieces.reduce((st, p, i) => {
    if (!st) return null;
    if (p.digit !== undefined) { // "20 hazaar": before a scale word; "20 hazaar 5": the last piece, after one
      const ok = (!st.prev && pieces[i + 1]?.scale) || (st.prev?.scale && i === pieces.length - 1);
      return ok ? { ...st, current: st.current + p.digit, prev: p } : null;
    }
    if (p.small !== undefined) {
      const after = st.prev?.small !== undefined;
      return after && !(st.prev.tens && p.ones) ? null : { ...st, current: st.current + p.small, prev: p };
    }
    if (st.prev?.scale && !(st.prev.scale === 100 && p.scale >= 1e3)) return null;
    return p.scale === 100 ? { ...st, current: (st.current || 1) * 100, prev: p } : { total: st.total + (st.current || 1) * p.scale, current: 0, prev: p };
  }, { total: 0, current: 0, prev: null });
  return end ? Math.round(end.total + end.current) : null;
}

function runValue(run, text, flags) {
  const pieces = run.map((x) => x.piece);
  const spaced = run.every((x, i) => i === 0 || SPACE_ONLY.test(text.slice(run[i - 1].end, x.m.index)));
  if (!spaced || pieces.some((p) => p.blocked)) return null;
  if (pieces.length === 1) return pieces[0].digit === undefined ? spokenValue(run[0].m[0].toLowerCase(), flags) ?? null : null;
  if (pieces.length === 2 && pieces[0].digit !== undefined && PRINTED_SCALES.has(pieces[1].word)) return null;
  return composeSpoken(pieces);
}

// After a scale word, a lone "do" (give), "ek" (a) or a digit may be the next word of the sentence or the last piece of the number
// ("paanch sau do": 500 or 502). The figure then carries both values.
const hasTail = (run) => run.length > 1 && (run.at(-1).piece.soft || run.at(-1).piece.digit !== undefined) && !!run.at(-2).piece.scale;
// Tokens that follow one another form one run (a plain loop: the text is read once, however long the run is).
function runsOf(text, flags) {
  const runs = [];
  let open = false;
  for (const m of text.matchAll(/[A-Za-z]+|\d[\d,]*(?:\.\d+)?/g)) {
    const piece = pieceOf(m[0], flags);
    if (!piece) { open = false; continue; }
    const item = { m, piece, end: m.index + m[0].length };
    if (open) runs.at(-1).push(item); else runs.push([item]);
    open = true;
  }
  return runs;
}

/**
 * The figures a text says in words, two digits or more: [{ text, value, values, digits, unit, index, english }]. `hinglish` (default on) reads
 * "sau", "chauranave"; `english` (default off) reads "twelve", "ninety" (eleven to ninety, never one to ten). A run of number words and
 * scale words ("teen hazaar", "do hazaar pacchees", "paanch sau", "twenty five", "20 hazaar", "2.5 lakh") is read as ONE figure; `english`
 * marks a run made of English words only. A scale run that ends in a lone "do", "ek" or digit has two `values` (the first is `value`).
 * A lone small word ("teen", "one", "do", "ek") stays unread, and a number word beside a digit or a word of a number this lang does not
 * read is skipped.
 */
export function spokenFigures(text, { hinglish = true, english = false } = {}) {
  const s = String(text ?? '');
  const flags = { hinglish, english };
  return runsOf(s, flags).flatMap((run) => {
    const tail = hasTail(run);
    const value = runValue(tail ? run.slice(0, -1) : run, s, flags);
    if (!(value >= 10)) return [];
    const full = tail ? runValue(run, s, flags) : null;
    const values = full && full !== value ? [value, full] : [value];
    const only = run.length > 1 && run.every((x) => x.piece.digit !== undefined || !x.piece.hi);
    return [{ text: s.slice(run[0].m.index, run.at(-1).end).toLowerCase(), value, values, digits: String(value), unit: '', index: run[0].m.index, english: only }];
  });
}

/**
 * The claim against the source's words: { match, human, why }. match: exact | unsupported | contradiction | different_action
 * | different_entity | negated | scope | date | translated | review. human: 'needed' when only a person can decide.
 * Only `exact` earns proof credit. lang 'en' leaves out the spoken Hinglish numbers ("sau" = 100); the translation check comes last, so it never hides another mismatch.
 */
export function matchClaim({ claim, excerpt, lang = 'hi' }) {
  const claimRead = read(claim, lang);
  const sentence = bestSentence(claimRead, excerpt);
  if (!sentence) return verdict('unsupported');
  const sentenceRead = read(sentence, lang);
  const c = withoutSharedVersions(claimRead, sentenceRead);
  const s = withoutSharedVersions(sentenceRead, claimRead);
  if (c.negated !== s.negated) return verdict('negated');
  const swap = swappedName(c, s);
  if (swap === 'strong') return verdict('different_entity');
  const version = versionVerdict(c, s);
  if (version?.match === 'different_entity') return version;
  const action = actionVerdict(c, s);
  if (action) return action;
  const dated = dateVerdict(c, s);
  if (dated === 'date') return verdict('date');
  const figure = figureVerdict(c, s);
  const part = partVerdict(c, s);
  if (figure === 'contradiction' || part === 'contradiction') return verdict('contradiction');
  const spokenOff = spokenVerdict(c, s);
  if (spokenOff === 'contradiction') return verdict('contradiction');
  if (version) return version; // a "which version" review waits for the stronger checks above
  if (!sameSet(...scopeWords(c, s))) return verdict('scope');
  if (c.modal !== s.modal) return verdict('review', 'One side says it can or will be done, the other says it was done: a person must check that they mean the same.');
  const tense = tenseVerdict(c, s);
  if (tense) return tense;
  if (swap === 'weak') return verdict('review', 'The sentences start with different words (the claim and the source name the subject differently): a person must check that they mean the same.');
  const added = !(figure ?? part ?? spokenOff ?? dated) && unbackedWord(claim, sentence);
  if (added) return verdict('review', `The claim says "${added}", the source does not say it: a person must check it.`);
  // last: a figure said in words and printed in digits is only a translation when nothing else differs
  if (translated(c, s)) return verdict('translated');
  return verdict(figure ?? part ?? spokenOff ?? dated ?? 'exact');
}
