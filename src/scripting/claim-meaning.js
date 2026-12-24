// Words that turn a claim round while its figure and its nouns stay the same: "rose" / "fell", "more than" / "less than", "a month" / "a year", "denied",
// "plans to", "than humans" / "than other models", another actor (25 Dec 2026). claim-credit.js asks these before a passage may back a figure.
// The tables are short on purpose: they cover the pairs a script gets wrong most, in English and Hinglish, not a language. Every row has a case in
// test/claim-meaning.test.js: add a word only with one. What no table knows is not caught here.
// A passage is { text, at }: a sentence and where its figure starts. Pure: no database, no files, no network.

const words = (src) => new RegExp(`\\b(?:${src})\\b`, 'i');

// a word right after "₹38 lakh" or "38 lakh rupaye"; the word is looked for first, or a long page takes too long
const afterMoney = (word) => `(?=${word})(?<=(?:[₹$€£]\\s?[\\d,.]+(?:\\s+(?:lakh|crore|hazaar|million|billion))?|rupa[iy]?[aey]*|rupiye|rupye|rupees|pais[ae])\\s+)${word}`; // hinglish-ok: words read in scripts, not UI text

// Verbs by what they say, each with the ones that say the opposite. `soft`: a passage without any verb may still back it ("mile", "banaye"). "kam" is a fall only as a verb ("kam hue"), never in "50 se kam" (less than 50).
const VERBS = [
  { key: 'up', not: ['down', 'lose'], re: words('rose|risen|rises?|rising|grew|grows?|grown|increas(?:e|es|ed|ing)|climb(?:s|ed)|jump(?:s|ed)|surged|soared|growth|raised\\s+to|more\\s+expensive|mehng[aei]\\s+(?:hu[aei]|ho)|(?:went|is|are|was|were)\\s+up(?!\\s+to)|badh(?:a|i|e|aya|aye|ayi)?') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'down', not: ['up', 'gain'], re: words('fell|falls?|fallen|drop(?:s|ped)?|decreas(?:e|es|ed|ing)|declin(?:e|es|ed|ing)(?!\\s+to)|reduc(?:e|es|ed)|cuts?|slipped|plunged|shrank|came\\s+down|cheaper|sast[aei]\\s+(?:hu[aei]|ho)|(?<=%\\s)off|(?:went|is|are|was|were)\\s+down|gir(?:a|i|e)?|(?<!\\bk[aei]\\s+)ghat(?:a|i|e|aya|aye|ayi)?|(?<!se\\s)kam\\s+(?:hu[aei]|ho|kiy[ae]|kar)') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'gain', not: ['lose', 'down'], re: words('gain(?:s|ed)?|added|won|wins?|jod[aei]|jeet[aei]') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'lose', not: ['gain', 'up'], re: words(`lost|los(?:e|es|ing)|kho(?:y[aei]|\\s+diy[ae])|haar(?:[aei]|\\s+gay[aei])|${afterMoney('chal[aei]\\s+gay[aei]')}`) }, // only money "goes" lost, people go to a place; hinglish-ok: words read in scripts, not UI text
  { key: 'jobless', not: ['hire'], re: words('naukri(?:yan|yaan)?\\s+(?:chali\\s+)?gay[ai]|lost\\s+(?:their|his|her)\\s+jobs?') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'hire', not: ['fire'], re: words('hir(?:e|es|ed|ing)|recruit(?:s|ed)?|bharti') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'fire', not: ['hire'], re: words('naukri(?:yan|yaan)?\\s+(?:chali\\s+)?gay[ai]|let\\s+go\\s+of|fired|firing|la(?:id|y|ys|ying)\\s+off|layoffs?|sacked|cut(?:s|ting)?\\s+(?:[\\d,.]+\\s+)?jobs|nika+l[aei]?') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'sell', not: ['buy'], re: words('sold|sells?|selling|bech[aei]?|bik(?:[aei]|\\s+(?:chuk[aei]|gay[aei]))') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'buy', not: ['sell'], re: words('bought|buys?|buying|acquir(?:es|ed)|kha?r(?:ee|i)d[aei]?') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'open', not: ['close'], re: words('opened|opens|opening|khol[aei]?|khul[aei]?') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'pass', not: ['fail'], re: words('passed|passes|paas\\s+(?:kiy[ae]|hu[aei])') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'fail', not: ['pass'], re: words('failed|fails?(?!\\s+to)') },
  { key: 'die', not: ['hurt', 'survive'], re: words('killed|kills|died|dead|mar[ae]|maut') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'hurt', not: ['die', 'survive'], re: words('injured|wounded|ghayal|zakhmi') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'survive', not: ['die', 'hurt'], re: words('survived|bach\\s+gay[aei]') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'remove', not: [], re: words('removed|removes|deleted|hata(?:y[aei]|\\s+diy[ae])') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'steal', not: [], re: words('stole|stolen|chura(?:y[aei]|\\s+liy[ae])') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'leak', not: [], re: words('leak(?:s|ed)?|expos(?:ed|es)') },
  { key: 'make', soft: true, not: [], re: words('built|made|created|developed|bana(?:y[aei]|\\s+(?:diy[ae]|liy[ae]))') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'send', soft: true, not: [], re: words('sent|submitted|bhej[aei]') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'start', soft: true, not: [], re: words('started|began|shuru\\s+(?:kiy[ae]|ki|hu[aei])') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'give', soft: true, not: [], re: words('gave|given|offered|diya|diye') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'get', soft: true, not: [], re: words('got|received|mil[aei]') }, // hinglish-ok: words read in scripts, not UI text
  { key: 'close', not: ['open'], re: words('closed|closes|closing|shut|banned|ban\\s+(?:kiy[ae]|kar|hu[aei])|band\\s+(?:kiy[ae]|kar|hu[aei]|ho)') }, // hinglish-ok: words read in scripts, not UI text
];
const SOFT = new Set(VERBS.filter((v) => v.soft).map((v) => v.key));
const NOT_WITH = Object.fromEntries(VERBS.map((v) => [v.key, v.not]));

/** The verbs of the table in a text: Map of key -> the word as said. */
export const verbsIn = (text) => new Map(VERBS.map((v) => [v.key, text.match(v.re)?.[0]]).filter(([, said]) => said));

/** The first verb of a claim that a passage has to name too, or undefined. */
export const firmVerb = (verbs) => [...verbs].find(([key]) => !SOFT.has(key))?.[1];

/** The first pair of opposite verbs of two texts, as [said, printed], or null. A verb both have settles it. */
export function oppositeVerbs(claim, place) {
  if ([...claim.keys()].some((k) => place.has(k))) return null;
  for (const [key, said] of claim) for (const other of NOT_WITH[key]) if (place.has(other)) return [said, place.get(other)];
  return null;
}

// Money that is gone, as reports of scams say it. Only for an amount of money, so no count of people or records is read by these words.
const LOSS = words(`${afterMoney('loss(?:es)?')}|k[aei]\\s+loss(?:es)?|nuksaa?n|k[aei]\\s+gha+t[ae]|(?:doob|dub)\\s+gay[aei]|chori\\s+(?:hu[aei]|kiy[ae]|kar)|loss(?:es)?\\s+of|net\\s+loss(?:es)?|siphon(?:s|ed|ing)?|swindled|(?:duped|cheated|defrauded|robbed|conned|scammed)\\s+(?:\\w+\\s+){0,4}?of|thagi|(?:thag|uda+|loot)\\s+liy[ae]|gan?wa(?:y[ae]|\\s+diy[ae])`); // hinglish-ok: words read in scripts, not UI text
const LOSS_HI = /(?<![\p{L}\p{M}])(?:ठगी|ग[ंँ]वाए|नुकसान|घाट[ाे]|डूब\s+ग(?:ए|ये|या|ई))(?![\p{L}\p{M}])/u; // hinglish-ok: words read in scripts, not UI text
const LOSS_WORDS = [...VERBS.filter((v) => ['lose', 'steal'].includes(v.key)).map((v) => v.re), LOSS, LOSS_HI];
/** The word of a text that says money is gone, or null. */
export const lossIn = (text) => LOSS_WORDS.map((re) => text.match(re)?.[0]).find(Boolean) ?? null;

// "Acme lost 100 customers" is no proof of "Acme has 100 customers"
const GONE = ['lose', 'fire', 'close'];
/** The word of a passage that says its things are gone, for a claim with no verb of its own, or null. */
export const goneIn = (place) => GONE.filter((key) => place.has(key)).map((key) => place.get(key))[0] ?? null;

// A Hindi verb in the past with no meaning known here: "chura liye", "nipta diye", or whatever ends a sentence with "ne" ("Acme ne 100 bugs nakaare").
const HINDI_PAST = /\b([a-z]+)\s+(?:kar\s+|ho\s+)?(?:diy[ae]|di|kiy[ae]|ki|liy[ae]|li|gay[aei]|hu[aei]|chuk[aei])\b/i; // hinglish-ok: words read in scripts, not UI text
const NO_ACTION = new Set(['aa', 'ban', 'ho', 'mil', 'reh', 'pahunch', 'saamne']); // hinglish-ok: words read in scripts, not UI text
/** The words of a claim's part that say its Hindi action (to look for them in the passage), or [] when it names none. */
export function hindiAction(text) {
  const part = text.replace(/\bjo\b.*/is, ''); // hinglish-ok: "jo ..." (which ...) describes, it is not the action
  const past = part.match(HINDI_PAST);
  if (past && !NO_ACTION.has(past[1].toLowerCase())) return [past[1]];
  const ne = part.search(/\sne\s/i); // hinglish-ok: words read in scripts, not UI text
  const after = ne < 0 ? [] : (part.slice(ne + 4).match(/[a-z]+/gi) ?? []).filter((w) => !/^(?:hai|hain|tha|the|thi)$/i.test(w)); // hinglish-ok: words read in scripts, not UI text
  return after.slice(-1);
}

// Not done yet, in English and in Hindi. A price that "will" be ₹499 is no deed, so this counts only for a claim that names an action.
const PLANNED = words('will|shall|would|could|might|may|should|(?:plans?|planning|aims?|hopes?|wants?|intends?|expects?|expected|set|going|about|yet|proposes?|hoping|trying|in\\s+talks)\\s+to');
const PLANNED_HI = words('(?:kar|ho|de|le|ja|mil|aa|ban|bana|hata|bech|rakh|khol|khareed)(?:y?e|a)?(?:ga|gi|ge|nge|ngi)|(?:karne|rakhne|hone|dene|lene|kholne|bechne|hatane)\\s+(?:wal[aei]|ja\\s+rah[aei])|karna\\s+chaht[aei]'); // hinglish-ok: words read in scripts, not UI text
const TURNED_OUT = /\bwhat\s+(?:was|were)\s+[a-z]+\s+to\s+be\b/gi; // "what was going to be a quiet test found 100 bugs": the deed is done
export const planned = (text) => PLANNED.test(text.replace(/\bMay\b/g, ' ').replace(TURNED_OUT, ' ')) || PLANNED_HI.test(text);

// A forecast is no fact, whatever the claim is about ("expects 90% of users to be happy").
const FORECAST = words('expect(?:s|ed|ing)?|forecasts?|predict(?:s|ed)?|hopes?|hoping|ummeed|anumaan'); // hinglish-ok: words read in scripts, not UI text
export const forecast = (text) => FORECAST.test(text);

// "None of", "it is false that", "denied", "refused to", "failed to". "100 false positives" and "refused 100 requests" deny nothing.
const DENIED = words("none\\s+of|neither|nobody|(?:is|was|are|were)\\s+(?:false|untrue|wrong)|false(?:ly)?\\s+(?:that|claims?|claimed|reports?|rumou?rs?)|untrue|den(?:y|ies|ied|ying)\\s+(?!\\d)|(?:refus\\w+|declin\\w+|fail\\w*|unable)\\s+to|whether|jhooth[aei]?|afwah\\w*|inkaar|mana\\s+k\\w+"); // hinglish-ok: words read in scripts, not UI text
export const denied = (text) => DENIED.test(text);

const SIGN = String.raw`\s*(?:[₹$€£]|rs\.?)?\s*$`;
const UNDER_BEFORE = new RegExp(`\\b(?:(?:less|fewer)\\s+than|no(?:t)?\\s+more\\s+than|under|below|up\\s*to|at\\s+most|maximum(?:\\s+of)?)${SIGN}`, 'i');
const OVER_BEFORE = new RegExp(`\\b(?:more\\s+than|over|above|at\\s+least|upwards\\s+of|kam\\s+se\\s+kam|minimum(?:\\s+of)?)${SIGN}`, 'i'); // hinglish-ok: words read in scripts, not UI text
const OVER_AFTER = /^\s*(?:\+|plus\b|or\s+(?:more|above|over)\b|and\s+(?:up|above)\b|(?:[a-z%]+\s+)?se\s+(?:bhi\s+)?(?:zyada|jyada|adhik|upar)\b)/i; // hinglish-ok: words read in scripts, not UI text
const UNDER_AFTER = /^\s*(?:or\s+(?:less|fewer|under)\b|(?:[a-z%]+\s+)?se\s+(?:bhi\s+)?(?:kam|neeche)\b)/i; // hinglish-ok: words read in scripts, not UI text
const UNTIL_AFTER = /^\s*(?:[a-z%]+\s+)?tak\b/i; // hinglish-ok: "tak" is "up to" or "for": it goes with either
const BOUND_REACH = 40;
const around = ({ text, at }, f, reach) => [text.slice(Math.max(0, at - reach), at), text.slice(at + f.text.length, at + f.text.length + reach)];

/** The limit a passage puts on its figure: 'less than', 'more than', 'up to' (Hindi "tak") or ''. */
function limitOf(passage, f) {
  const [before, after] = around(passage, f, BOUND_REACH);
  if (UNDER_BEFORE.test(before) || UNDER_AFTER.test(after)) return 'less than';
  if (OVER_BEFORE.test(before) || OVER_AFTER.test(after)) return 'more than';
  return UNTIL_AFTER.test(after) ? 'up to' : '';
}

/** "50" may stand for "more than 50", never for "up to 50"; "more than 50" and "less than 50" stand only for themselves. */
function limitFault(claim, place, fact, hit) {
  const [said, printed] = [limitOf(claim, fact), limitOf(place, hit)];
  if (said === printed || (said === '' && printed === 'more than') || (said === 'up to' && printed !== 'more than') || (printed === 'up to' && said !== 'more than')) return null;
  const name = (x) => (x ? `"${x}"` : 'the figure itself');
  return `The claim gives ${name(said)}, the source ${printed === 'less than' ? '"less than" or "up to"' : name(printed)}.`;
}

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
const RANGE_TO = new RegExp(String.raw`(${NUMBER})\s*(?:%|[a-z]+)?\s*(?:to|se|-|–|—)\s*[₹$€£]?\s*$`, 'i');
const RANGE_AND = new RegExp(String.raw`\bbetween\s+[₹$€£]?\s*(${NUMBER})\s*(?:%|[a-z]+)?\s*and\s*[₹$€£]?\s*$`, 'i');
const RANGE_FROM = new RegExp(String.raw`^\s*(?:%|[a-z]+)?\s*(?:to|se|-|–|—)\s*[₹$€£]?\s*(${NUMBER})`, 'i');
const RANGE_BETWEEN = new RegExp(String.raw`^\s*(?:%|[a-z]+)?\s*and\s*[₹$€£]?\s*(${NUMBER})`, 'i');
const numberOf = (text) => Number(text.replace(/,/g, ''));

/** The other end of the range a figure is an end of ("50 to 100"), as printed, or null. "from 50 to 100" is a rise: its last figure is the result. */
function otherEnd(place, hit) {
  const [before, after] = around(place, hit, BOUND_REACH);
  const low = before.match(RANGE_TO) ?? before.match(RANGE_AND);
  if (low && !/\bfrom\s+\S+(?:\s+[a-z]+)?\s+to\s*\S*$/i.test(before) && numberOf(low[1]) < Number(hit.digits)) return low[1];
  const high = after.match(RANGE_FROM) ?? (/\bbetween\s*[₹$€£]?\s*$/i.test(before) ? after.match(RANGE_BETWEEN) : null);
  return high && numberOf(high[1]) > Number(hit.digits) ? high[1] : null;
}
function rangeFault(claim, place, hit) {
  const end = otherEnd(place, hit);
  return end && !claim.text.includes(end) ? `The source gives a range that goes to or from ${end}, the claim only one end of it.` : null;
}

const PERIODS = [
  ['a day', words('day|daily|din|roz|rozana')], // hinglish-ok: words read in scripts, not UI text
  ['a week', words('week|weekly|haft[ae]')], // hinglish-ok: words read in scripts, not UI text
  ['a month', words('month|monthly|mo|mahin[ae]')], // hinglish-ok: words read in scripts, not UI text
  ['a year', words('year|yearly|yr|annual|annually|annum|saal|salana')], // hinglish-ok: words read in scripts, not UI text
];
const PERIOD_REACH = 30;
const TIME_UNITS = new Set(['h', 'min', 's', 'day', 'week', 'month', 'year']);
/** The period of a price or a count ("₹499 a month", "mahine ka ₹499"): the nearest after it, else the nearest before it. */
function periodOf(passage, f) {
  const [before, after] = around(passage, f, PERIOD_REACH);
  const first = (text) => PERIODS.map(([name, re]) => ({ name, at: text.search(re) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  const same = after.split(/[,;.]\s/)[0];
  return first(same)[0]?.name ?? first(before.split(/[,;.]\s/).pop()).at(-1)?.name ?? null;
}
function periodFault(claim, place, fact, hit) {
  if (TIME_UNITS.has(hit.unit)) return null; // "36 months" is the figure itself
  const [said, printed] = [periodOf(claim, fact), periodOf(place, hit)];
  return said && printed && said !== printed ? `The claim says "${said}", the source says "${printed}".` : null;
}

const HUMANS = words('humans?|people|persons?|insaan\\w*|aadmi\\w*|logon'); // hinglish-ok: words read in scripts, not UI text
/** Whom a figure compares with: the words after "than", or in Hindi the word before "se 2x" ("GPT-4 se 2x tez"). */
function comparedWith(passage, f) {
  const [before, after] = around(passage, f, 80);
  return after.match(/\bthan\s+(?!\d)([^.,;]{1,40})/i)?.[1] ?? before.match(/([A-Za-z][\w.-]*)\s+se\s+$/)?.[1] ?? null;
}
function comparisonFault(claim, place, fact, hit) {
  const [said, printed] = [comparedWith(claim, fact), comparedWith(place, hit)];
  if (!said || !printed) return null;
  const plain = (text) => text.toLowerCase().match(/[a-z0-9.]+/g) ?? [];
  const named = /^[A-Z]/.test(said) && !HUMANS.test(said);
  const other = HUMANS.test(said) !== HUMANS.test(printed)
    || (named && !plain(place.text).includes(plain(said)[0]))
    || (/\bthan\b/i.test(claim.text) && !HUMANS.test(said) && !plain(said).some((w) => plain(printed).includes(w)));
  return other ? `The claim compares with "${said.trim()}", the source with "${printed.trim()}".` : null;
}

/** Why the passage does not give the claim's figure in the same way (more or less than, a range, a period, a comparison), or null. */
export function measureFault(claim, place, fact, hit) {
  return limitFault(claim, place, fact, hit) ?? rangeFault(claim, place, hit) ?? periodFault(claim, place, fact, hit) ?? comparisonFault(claim, place, fact, hit);
}

const NAME = String.raw`([A-Z][\w-]*)`;
const NOT_ACTORS = new Set(['the', 'it', 'they', 'he', 'she', 'we', 'you', 'this', 'that', 'these', 'those', 'who', 'which', 'nobody', 'everyone', 'staff', 'there']);
const ACTOR_NE = new RegExp(String.raw`\b${NAME}\s+ne\b`); // hinglish-ok: "ne" marks who did it
const ACTOR = new RegExp(String.raw`(?:^|\bthat\s+|\bsaid\s+|\bsays\s+)\s*${NAME}\s+(?:has\s+|have\s+|had\s+)?([a-z]+)`, 'g');
/**
 * Why somebody else did it, or null. Read only where both sides name one: the claim before "ne" ("OpenAI ne"), the source at the start of its sentence
 * or after "said" ("Google found ..."). isVerb tells an action word; isWord a word the page also prints in lower case ("Researchers").
 */
export function actorFault(claim, place, { isVerb, isWord }) {
  const actor = claim.text.match(ACTOR_NE)?.[1];
  if (!actor) return null;
  const printed = [...place.text.slice(0, place.at).matchAll(ACTOR)].map((m) => ({ name: m[1], verb: m[2] }))
    .filter((x) => isVerb(x.verb) && !NOT_ACTORS.has(x.name.toLowerCase()) && !/[a-z]{3}s$/.test(x.name) && !isWord(x.name)).at(-1)?.name;
  if (!printed || printed.toLowerCase() === actor.toLowerCase()) return null;
  // named before the figure as more than the one who says so, or after "by": the page may mean the claim's actor too
  const before = place.text.slice(0, place.at).replace(new RegExp(String.raw`\b${actor}\s+(?:said|says|told|wrote|added)\b|\baccording\s+to\s+${actor}\b`, 'gi'), ' ');
  return new RegExp(String.raw`\b${actor}\b`, 'i').test(before) || new RegExp(String.raw`\bby\s+(?:the\s+)?${actor}\b`, 'i').test(place.text) ? null : `The claim says ${actor} did it, the source says ${printed}.`;
}
