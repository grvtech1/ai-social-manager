// Which spoken numbers stand large above him (pure): one that is the point, so money, a share or a count with its noun. Never a version or a model number, a date, a
// clock time or a place in a list. In doubt none: the caption lights the number already.
import { endsSentence, isSmall } from '../../public/v5/features/edit/cap.breaks.js';
import { tokenSim } from '../edit/tokens.js';
import { isVerb } from '../qc/spoken.js';

const set = (...lists) => new Set(lists.join(' ').split(' '));

const MONTHS = `january february march april may june july august september october november december jan feb apr jun jul aug sep sept oct nov dec
  janvari farvari aprail mai julai agast sitambar aktubar navambar disambar
  जनवरी फ़रवरी फरवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर सितम्बर अक्टूबर नवंबर नवम्बर दिसंबर दिसम्बर`.split(/\s+/);
const SPELLED = 0.8; // how alike a word must be to a month's name to be it, spelled as it was heard ("saptamabar")
/** After a number: it is a date or a clock time. */
const DATED = set("st nd rd th tarikh tareekh taarikh date baje bajkar bajke am pm a.m p.m o'clock तारीख बजे बजकर"); // hinglish-ok: matched, never shown
/** Before a number: it is a clock time, a place in a list or a version. */
const LISTED = set(
  'subah dopahar shaam sham raat step steps number no point tip part rule reason galti tarika tareeka chapter lesson day version v level phase round', // hinglish-ok: matched, never shown
  'season episode question sawaal class section page line slide type', // hinglish-ok: matched, never shown
  'सुबह दोपहर शाम रात स्टेप नंबर पॉइंट पार्ट भाग कदम नियम पाठ',
);
/** Before a number: it is part of a name. Written small when the words are as heard. */
const NAMES = set(
  'claude gpt chatgpt gemini opus sonnet haiku fable llama qwen deepseek kimi mistral grok veo sora kling flux windows android ios iphone ipad pixel galaxy',
  'python java php node chrome क्लॉड जेमिनी जीपीटी विंडोज एंड्रॉयड',
);
/** After a number: they make a name of it ("3 Pro"). */
const GRADES = set('pro max mini plus ultra flash lite turbo nano preview beta model version edition');

/** Whatever the number is, with one of these it is an amount. */
const MONEY = set('rupaye rupay rupaya rupee rupees dollar dollars euro euros paise रुपये रुपए रुपया डॉलर'); // hinglish-ok: matched, never shown
const THOUSANDS = set('hazaar hazar thousand lakh lac crore karod million billion trillion हज़ार हजार लाख करोड़ अरब'); // hinglish-ok: matched, never shown
const UNITS = set(
  'percent pratishat fisadi guna times second seconds sec minute minutes min ghanta ghante ghanton hour hours din dino day days hafta hafte week weeks', // hinglish-ok: matched, never shown
  'mahina mahine mahino month months saal year years gb mb tb kb kg km gram metre meter feet inch watt watts baar log logon people', // hinglish-ok: matched, never shown
  'प्रतिशत फ़ीसदी गुना सेकंड मिनट घंटा घंटे घंटों दिन दिनों हफ़्ता हफ़्ते हफ्ते महीना महीने महीनों साल बार लोग लोगों',
);
const POWER = /^(?:kilo|mega|giga|tera)?watts?(?:-hours?)?$/;
/** Stand between a number and its noun. */
const BETWEEN = set(
  'bade bada badi chhote chhota chhoti naye naya nayi alag asli sahi galat khatarnaak aasaan aasan zaroori mukhya khaas poore poori simple easy free new', // hinglish-ok: matched, never shown
  'different big small main best top basic real extra common important hidden secret powerful smart',
  'बड़े बड़ी बड़ा छोटे छोटी नए नई नया अलग असली सही आसान ज़रूरी',
);
const NO_NOUN = set('baad pehle saath upar neeche andar bahar yahan wahan abhi aaj kal sab matlab yaani milakar kul total later ago more less later बाद पहले साथ ऊपर नीचे अभी आज कल सब मतलब कुल'); // hinglish-ok: matched, never shown

const MOST = 20; // letters: what still stands on one line in large letters
const FIGURE = /^(₹|\$|€|£|rs\.?)?(\d[\d,]*(?:\.\d+)?)(?:[-–]\d[\d,]*(?:\.\d+)?)?(%|\+|x|k|m|b|l|cr)?$/i;
const RESOLUTION = /^[248]k$/i;
const CURRENCY = /^(?:₹|\$|€|£|rs\.?|inr|usd)$/i;
const ENDS_THERE = /[.,!?;:…।)]["'’”)]*$/; // nothing after it belongs to it

const clean = (text) => String(text).replace(/^[^\p{L}\p{N}₹$€£]+|[^\p{L}\p{M}\p{N}%+]+$/gu, '');
const bare = (text) => clean(text).toLowerCase();
const isNumber = (text) => /\d/.test(text);
const isAcronym = (text) => /^\p{Lu}{2,}s?$/u.test(clean(text));
const isPlural = (word) => /^[a-z]{3,}s$/.test(word) && !/[sui]s$/.test(word);
const isMonth = (word) => MONTHS.some((m) => word === m || (word.length >= 5 && tokenSim(word, m) >= SPELLED));

/** Whether what stands after a number makes it a date or a clock time ("September", "th", "baje"). */
export function isDated(after) {
  const word = bare(String(after ?? '').trim().split(/\s+/)[0]);
  return DATED.has(word) || isMonth(word);
}

/** "4 .5", "4. 5" and "1 , 200" are one number, in one word from the start of its first piece to the end of its last. words: [{ text, start?, end? }]. */
export function joinFigures(words) {
  return words.reduce((out, word) => {
    const [last, before] = [out.at(-1), out.at(-2)];
    const one = (from, text) => ({ ...from, text, ...(word.end === undefined ? {} : { end: word.end }) });
    if (last && /^\D*\d+$/.test(last.text) && /^(?:[.,]\d+|,\d{2,3})\D*$/.test(word.text)) return [...out.slice(0, -1), one(last, last.text + word.text)];
    if (last && /^\d+\.$/.test(last.text) && /^\d{1,2}$/.test(clean(word.text)) && last.text.length < 4 && before && !LISTED.has(bare(before.text)) && !endsSentence(out, out.length - 2)) return [...out.slice(0, -1), one(last, last.text + word.text)];
    if (last?.text === ',' && before && /^\D*\d{1,3}$/.test(before.text) && /^\d{3}\D*$/.test(word.text)) return [...out.slice(0, -2), one(before, `${before.text},${word.text}`)];
    return [...out, word];
  }, []);
}

/** Where the noun of a count ends ("140 security bugs", "3 bade reasons"): the number of its word, or null when the next words are no noun for sure. */
function nounAfter(texts, i, held = 0) {
  const text = texts[i + 1];
  if (text === undefined || held > 2 || ENDS_THERE.test(texts[i])) return null;
  const word = bare(text);
  const further = nounAfter(texts, i + 1, held + 1);
  if (BETWEEN.has(word) || NAMES.has(word)) return further;
  if (!/^\p{L}{2,}/u.test(word) || isNumber(word) || isSmall(word) || isVerb(word) || NO_NOUN.has(word) || GRADES.has(word)) return null;
  const goesOn = further !== null && (isAcronym(text) || (!isPlural(word) && isPlural(bare(texts[i + 2]))));
  return goesOn ? further : i + 1;
}

/** Whether the word before a number makes a name or a place in a list of it. */
function isNamed(texts, i) {
  const before = texts[i - 1];
  if (before === undefined || ENDS_THERE.test(before)) return false;
  return NAMES.has(bare(before)) || GRADES.has(bare(before)) || (i > 1 && /^\p{Lu}/u.test(clean(before)) && !ENDS_THERE.test(texts[i - 2]));
}

/** The last word that belongs to the number at i when it is the point: i itself for "₹500" and "90%"; null when it is not. */
function pointEnd(texts, i) {
  const [, sign, digits, unit] = clean(texts[i]).match(FIGURE) ?? [];
  if (!digits || RESOLUTION.test(clean(texts[i]))) return null;
  const alone = ENDS_THERE.test(texts[i]);
  const [before, next] = [bare(texts[i - 1] ?? ''), alone ? '' : bare(texts[i + 1] ?? '')];
  const value = Number(digits.replace(/,/g, ''));
  if (isNumber(before) || isNumber(next) || LISTED.has(before) || isDated(next) || (isMonth(before) && value <= 31)) return null;
  const many = THOUSANDS.has(next);
  if (sign || CURRENCY.test(texts[i - 1] ?? '')) return many ? i + 1 : i;
  if (unit === '%' || unit === 'x' || unit === 'X') return i;
  if (many) return MONEY.has(bare(texts[i + 2] ?? '')) ? i + 2 : nounAfter(texts, i + 1) ?? i + 1;
  if (MONEY.has(next) || UNITS.has(next) || POWER.test(next)) return i + 1;
  const loose = digits.includes('.') || (/^\d+$/.test(digits) && (digits.length > 7 || (value >= 1900 && value < 2100)));
  return loose || isNamed(texts, i) ? null : nounAfter(texts, i);
}

/** The numbers of a point that are worth standing large: [{ at (its word), text }]. texts: its words, their numbers joined. */
export function bigNumbers(texts) {
  return texts.flatMap((_, i) => {
    const end = pointEnd(texts, i);
    if (end === null) return [];
    const money = CURRENCY.test(texts[i - 1] ?? '') ? clean(texts[i - 1]) : '';
    const text = [money && /^\p{L}/u.test(money) ? `${money} ` : money, texts.slice(i, end + 1).map(clean).join(' ')].join('');
    return text.length > MOST ? [] : [{ at: i, text }];
  });
}
