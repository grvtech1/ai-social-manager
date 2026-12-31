// The same digits can still say something else (used by slide-numbers.js): "−7" is not "7", "din 7" is not "7 din", "7 din" is not "7 ghante",
// "₹500 saal" is not "₹500 a month", and "30%" is not "30 percentage points". A word beside a number is a weak sign, so all of this is for a person
// to look at; only the opposite sign, typed clearly on both sides, is wrong. Pure.
import { countedWord, figuresIn, sameFigure } from '../research/figures.js';
import { HI_LETTERS, hindiPattern, plain } from './slide-hindi.js';

// A sign. "−", "minus" and "+" are typed on purpose ('neg', 'pos'). A short dash may only join or separate: it counts as a minus ('dash') only when it
// touches a percent or a temperature, and no number stands before it ("10 -20" is a range). Before a price ("Price -₹999") and as a long dash it may
// be either ('maybe'), and a dash before anything else is no sign ("Ultra -256GB", "500/-7 din").
const MINUS_BEFORE = /(?:−\s?|(?<![a-z])(?:minus|negative) |माइनस )[₹$€£]?$/i; // hinglish-ok: words read in slides and pages
const SIGN_BEFORE = /(?<=[\s([=₹$])([-+–])[₹$€£]?$/;
const MAY_BE_BELOW_ZERO = /^\s?(?:°|℃|degrees?(?![a-z])|डिग्री)/i;
const PRICES = new Set(['₹', '$', '€', '£']);
function signAt(text, g) {
  const before = g.index > 14 ? text.slice(g.index - 14, g.index) : `\n${text.slice(0, g.index)}`; // a short piece: a page is long
  if (MINUS_BEFORE.test(before)) return 'neg';
  const m = before.match(SIGN_BEFORE);
  if (!m || (m[1] !== '+' && /\d\s*$/.test(before.slice(0, m.index)))) return '';
  if (m[1] === '+') return 'pos';
  if (m[1] === '–' || PRICES.has(g.unit)) return 'maybe';
  return g.unit === '%' || MAY_BE_BELOW_ZERO.test(text.slice(g.index + g.text.length)) ? 'dash' : '';
}
const isMinus = (sign) => sign === 'neg' || sign === 'dash';

// The words that say a number went down or up. "up", "down", "off", "less" and "more" count only right beside it ("sign up and get 7%" is no rise).
const DOWN = /^(?:falls?|fell|fallen|drop(?:s|ped)?|cuts?|discount|decreas\w*|declin\w*|dips?|dipped|loss|lost|slid|sank|plung\w*|tumbl\w*|shr[au]nk|shrink\w*|reduc\w*|negative|minus|saves?|saved|savings?|crash\w*|slump\w*|lower(?:ed|s)?|cheaper|neeche|kam|kami|gir|gir(?:a+|i|e)|gir(?:aa?[wv]a?t|k\w*|n\w*|t\w*)|ghaa?t|ghaa?t(?:a+|i|e)|ghat(?:k\w*|n\w*|ay\w*)|sast[aie]|bachat|nuksaa?n)$/i; // hinglish-ok: words read in slides and pages, not UI text
const UP = /^(?:ris\w*|rose|increas\w*|grew|grows?|gain\w*|jump\w*|surg\w*|soar\w*|higher|badh|badha|badhi|badhe|badhk\w*|badhn\w*|badht\w*|badhay\w*|badhot\w*|izafa|mehn?g[aie]|mehen?g[aie]|uchhal\w*)$/i; // hinglish-ok: words read in slides and pages, not UI text
const NOT = /^(?:not|no|never|without|nahi|nahin|bina|नहीं|न|ना|बिना|मत)$/i; // hinglish-ok: words read in slides and pages, not UI text
// The same in Hindi letters, as `plain` writes them.
const HI_DOWN = new Set(['गिर', 'गिरा', 'गिरी', 'गिरे', 'गिरावट', 'गिरकर', 'गिरने', 'गिरता', 'गिरती', 'गिरते', 'गिरेगा', 'घट', 'घटा', 'घटी', 'घटे', 'घटकर', 'घटाया', 'घटाई', 'घटाए', 'घटाने', 'घटेगा', 'घटेगी', 'कम', 'कमी', 'कटौती', 'सस्ता', 'सस्ती', 'सस्ते', 'नीचे', 'नुकसान', 'बचत', 'छूट', 'लुढक', 'लुढका', 'लुढकी', 'लुढके', 'फिसल', 'फिसला', 'फिसली', 'फिसले']); // hinglish-ok: words read in slides and pages, not UI text
const HI_UP = new Set(['बढ', 'बढा', 'बढी', 'बढे', 'बढकर', 'बढत', 'बढोतरी', 'बढोत्तरी', 'बढने', 'बढता', 'बढती', 'बढते', 'बढाया', 'बढाई', 'बढाए', 'बढेगा', 'बढेगी', 'इजाफा', 'वृद्धि', 'महंगा', 'महंगी', 'महंगे', 'उछाल', 'उछला', 'उछले', 'चढा', 'चढी', 'चढे']); // hinglish-ok: words read in slides and pages, not UI text
const isDown = (word) => DOWN.test(word) || HI_DOWN.has(word);
const isUp = (word) => UP.test(word) || HI_UP.has(word);
const FILLER = /^(?:by|more|than|over|nearly|almost|about|around|some|to|of)$/i; // "fell by more than 7%"
const DOWN_AFTER = /^ ?(?:down|off|less|fewer|cheaper|lower)(?![a-z])/i;
const UP_AFTER = /^ ?(?:up(?! to)|higher|more)(?![a-z])/i;
const CLAUSE = /[.!?।;:\n—]|,(?=\s)|\s–\s|\s(?:and|but|while|whereas|aur|lekin|par|magar|jabki|और|लेकिन|मगर|जबकि)\s/i; // hinglish-ok: joining words read in slides and pages
const AT_LEAST = /kam se kam|कम से कम/gi; // hinglish-ok: "at least" says nothing went down
const BETWEEN_WORDS = new RegExp(`[^a-z${HI_LETTERS}]+`, 'i');
const wordsOf = (text) => plain(text).split(BETWEEN_WORDS).filter(Boolean);

/** 'up', 'down' or '': which way the words of its clause say the figure went. Both, or a "not", say nothing. */
function wayAt(text, at, end) {
  const clause = (part) => part.replace(AT_LEAST, ' ');
  const before = clause(text.slice(Math.max(0, at - 40), at).split(CLAUSE).at(-1));
  const after = clause(text.slice(end, end + 40).split(CLAUSE)[0]);
  const near = [...wordsOf(before).filter((w) => !FILLER.test(w)).slice(-3), ...wordsOf(after).slice(0, 3)];
  if (near.some((w) => NOT.test(w))) return '';
  const down = near.some(isDown) || /(?<![a-z])down(?: by)? $/i.test(before) || DOWN_AFTER.test(after);
  const up = near.some(isUp) || /(?<![a-z])up(?: by)? $/i.test(before) || UP_AFTER.test(after);
  if (down === up) return '';
  return down ? 'down' : 'up';
}

/** True when the text says anywhere that something went down: a slide that says so has not lost a minus. */
export const saysDown = (text) => wordsOf(text).some((w) => isDown(w) || /^(?:down|off|less)$/i.test(w));

// A place in time: "din 7", "Day 30", "week 2". "har din 7 emails" counts emails.
const PLACE_WORDS = { day: 'day', din: 'day', week: 'week', hafta: 'week', month: 'month', mahina: 'month', year: 'year', saal: 'year', hour: 'h', ghanta: 'h' }; // hinglish-ok: time words read in slides and pages
const PLACE = new RegExp(`(?<![a-z])(${Object.keys(PLACE_WORDS).join('|')})[\\s-]*$`, 'i');
const EACH = /(?<![a-z])(?:har|per|ek|every|each|agle|pichhle|pichle)[\s-]+[a-z]+[\s-]*$/i; // hinglish-ok: words read in slides and pages
function placeAt(text, g) {
  if (g.unit || g.size !== 1 || countedWord(g.next)) return {};
  const before = text.slice(Math.max(0, g.index - 24), g.index);
  const m = before.match(PLACE);
  return m && !EACH.test(before) ? { place: PLACE_WORDS[m[1].toLowerCase()], placeWord: m[1] } : {};
}

// What a price is for ("a month", "yearly", "सालाना") and the scale of a temperature: neither is part of the number.
const PER_OF = { month: 'month', monthly: 'month', mahina: 'month', mahine: 'month', mo: 'month', year: 'year', yearly: 'year', yr: 'year', saal: 'year', annum: 'year', annual: 'year', annually: 'year', day: 'day', daily: 'day', din: 'day', week: 'week', weekly: 'week', hafta: 'week', hafte: 'week' }; // hinglish-ok: time words read in slides and pages
const HI_PER_OF = { महीना: 'month', महीने: 'month', माह: 'month', मासिक: 'month', साल: 'year', वर्ष: 'year', सालाना: 'year', वार्षिक: 'year', दिन: 'day', रोज: 'day', हफ्ता: 'week', हफ्ते: 'week', सप्ताह: 'week' }; // hinglish-ok: time words read in slides and pages
const PER_WORDS = [...Object.keys(PER_OF), ...Object.keys(HI_PER_OF).map(hindiPattern)].join('|');
const PER = new RegExp(`^(?:\\s?\\/\\s?|\\s(?:per|a|an|every|har|ek|प्रति|हर|एक)\\s|\\s)(${PER_WORDS})(?![a-z${HI_LETTERS}])`, 'i'); // hinglish-ok: words read in slides and pages
const SCALE = new RegExp(`^\\s?(?:°\\s?|degrees?\\s|डिग्री\\s?)(?:([cf])(?:elsius|ahrenheit)?(?![a-z])|(सेल्सियस|${hindiPattern('फारेनहाइट')})(?![${HI_LETTERS}]))`, 'i'); // hinglish-ok: scale names read in slides and pages
function forWhat(text, g) {
  const after = text.slice(g.index + g.text.length, g.index + g.text.length + 24);
  if (PRICES.has(g.unit)) {
    const word = after.match(PER)?.[1].toLowerCase();
    return (word && (PER_OF[word] ?? HI_PER_OF[plain(word)])) || '';
  }
  const [, latin, hindi] = after.match(SCALE) ?? [];
  return latin?.toLowerCase() ?? (hindi ? (hindi.startsWith('स') ? 'c' : 'f') : '');
}

/** A figure with what the words around it say of it: its sign, its way (up or down), the place in time it names and what it is for. */
export const readAs = (text, g) => ({ ...g, sign: signAt(text, g), way: wayAt(text, g.index, g.index + g.text.length), per: forWhat(text, g), ...placeAt(text, g) });

/** What the figure is called on the slide: with its sign, or with the time word before it. */
export function saidAs(text, f) {
  if (f.place) return `${f.placeWord} ${f.label}`;
  const sign = { neg: '−', dash: '−', pos: '+' }[f.sign] ?? '';
  return `${sign}${f.label}`;
}

const pole = (g) => ({ neg: 'down', dash: 'down', pos: 'up', maybe: '' })[g.sign] ?? g.way;
const OPPOSITE = { neg: 'pos', pos: 'neg' }; // a 'dash' is in neither: it is never sure enough to send a slide back

/** null, 'look' or 'wrong' for the sign of a figure beside the same figures of its source. */
function signChange(f, alike, slideSaysDown, sure) {
  if (!alike.length || f.sign === 'maybe' || alike.some((g) => g.sign === 'maybe')) return null;
  if (OPPOSITE[f.sign] && alike.every((g) => g.sign === OPPOSITE[f.sign])) return sure ? 'wrong' : 'look';
  if (isMinus(f.sign) && !alike.some((g) => isMinus(g.sign) || g.way === 'down')) return 'look'; // a minus the source does not have
  if (!f.sign && !slideSaysDown && alike.every((g) => isMinus(g.sign))) return 'look'; // a minus that was left out
  const mine = pole(f);
  return mine && alike.every((g) => pole(g) && pole(g) !== mine) ? 'look' : null;
}

// "7 din ke baad" says the same as "on day 7".
const LATER = /^[\s-]?[a-z]+\s+(?:ke\s+)?(?:baad|bad|pehle|pahle|tak|mein|me|andar|later|after|before|ago)(?![a-z])/i; // hinglish-ok: words read in slides and pages
const TIMES = new Set(Object.values(PLACE_WORDS));
/** "din 7" where the source only counts 7 days, or "7 din" where it only names day 7. */
function otherOrder(text, f, same) {
  if (f.place) return same.some((g) => g.unit === f.place) && !same.some((g) => g.place === f.place);
  if (!TIMES.has(f.unit)) return false;
  return same.some((g) => g.place === f.unit) && !same.some((g) => g.unit === f.unit) && !LATER.test(text.slice(f.index + f.text.length));
}

const MEASURES = new Set(['h', 'min', 's', 'day', 'week', 'month', 'year', 'gb', 'tb', 'mb', 'mp', 'mah', 'fps', 'hz', 'nm', 'mm', 'cm', 'tokens']); // not "x": "2x" is no other way to say "2 seconds"
const unitOf = (g) => g.unit || g.place;
/** The unit of "30 free days": the word after the word after the number. */
function unitLater(g) {
  const word = g.page.slice(g.index + g.text.length, g.index + g.text.length + 30).match(/^[\s-]?[a-z]+[\s-]([a-z]+)/i)?.[1];
  return word ? figuresIn(`1 ${word}`)[0]?.unit ?? '' : '';
}
/** The source gives this number other measures ("30 days") and never this one. A bare "30" elsewhere on the page says nothing about it. */
function otherUnit(f, same) {
  if (!MEASURES.has(f.unit)) return false;
  const measures = same.map(unitOf).filter((u) => MEASURES.has(u));
  return measures.length > 0 && !measures.includes(f.unit) && !same.some((g) => !unitOf(g) && unitLater(g) === f.unit);
}

/** "₹500 saal" where the source says ₹500 a month; "40°F" where it says 40°C. */
function otherPer(f, same) {
  const said = same.map((g) => g.per).filter(Boolean);
  return !!f.per && said.length > 0 && !said.includes(f.per);
}

const AS_POINTS = { '%': 'pt', pt: '%' };
/** "30%" where the source says 30 percentage points, or the other way round: close enough that a person decides, never wrong. */
export const inPoints = (f, says) => !!AS_POINTS[f.unit] && says.some((g) => g.value === f.value && g.unit === AS_POINTS[f.unit])
  && !says.some((g) => g.value === f.value && g.unit === f.unit);

// "30pp" and "50 basis points" (0.5 points): points written short, which figures.js does not read.
const SHORT_POINTS = /(?<![\d.])(\d+(?:\.\d+)?)\s?(pp|bps|basis[ -]points?|percentage[ -]points?)(?![a-z])/gi; // the look-behind: a long run of digits is read once
/** True when the source gives this percent as points: the two are close enough that a person decides. */
export const saidInPoints = (f, source) => f.unit === '%' && [...source.matchAll(SHORT_POINTS)]
  .some((m) => Number(m[1]) / (/^b/i.test(m[2]) ? 100 : 1) === f.value);

// A page has thousands of figures and a post asks about the same value many times: the words around each are read once.
const readings = new WeakMap();
const reading = (g) => readings.get(g) ?? readings.set(g, readAs(g.page, g)).get(g);

/** null, 'look' or 'wrong' for a figure whose value the source does have. sure: it is a price or a percent. says: the source's figures, each with its
 * page; the words around one are read only when the slide has its value (a page has hundreds of figures). cited: the slide names its sources. A slide
 * that names none is held against every page together, where a number turns up with any unit by chance, so units and periods are not compared. */
export function changeOf(text, f, says, { slideSaysDown, sure, cited }) {
  const same = says.filter((g) => g.value === f.value).map(reading);
  const signed = signChange(f, same.filter((g) => sameFigure(f, g)), slideSaysDown, sure);
  if (signed) return signed;
  return inPoints(f, says) || otherOrder(text, f, same) || (cited && (otherUnit(f, same) || otherPer(f, same))) ? 'look' : null;
}
