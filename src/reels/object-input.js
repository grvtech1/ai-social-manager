// P10 E1 (A1): what a 3D gauge or an A against B comparison may show. Pure: no file, no database, no clock; nothing calls it yet.
//   proveObject(input, page) -> frozen { ok: true, object } (the input as it was given), or { ok: false, message: 'Source needed', reason }
//   page   the captured page the numbers come from: { sourceId, assetId, page (1, 2, ...), words } with words as media/page-capture.js keeps them ([text, x, y, w, h, block])
//   input  both types: { type, purpose, unit, source (the name on screen), sourceId, assetId, page, stopT }, and
//          gauge    { label, value, text, wordOffset, range: [min, max], start?: { value, text, wordOffset } }   no start: it starts at zero
//          compare  { a, b }, each { label, value, text, wordOffset }
//          text = the exact words of the page that say the value; wordOffset = the place of its first word in `words`.
//   reason 'incomplete' (a field is missing, or the object cannot draw it) | 'wrong_page' (source, asset or page) | 'wrong_place' (other words stand there)
//          | 'value_not_in_source' | 'unit_not_in_source'
// Strict on purpose: a number that can be read in two ways ("Kota - 18", "3,5"), has a scale word ("1.5 billion") or another unit (°F, km/h for km, $20/month for $)
// is refused, never corrected. The words around `text` are read too, so a cut quote cannot hide a minus or a "billion".
// Not seen here: a scale that is said elsewhere on the page (a table headed "in millions").
// The sign rules are the ones of the 3D kit's number reader (runner/lib/source-numbers.mjs), which leaves the unit and the scale words to the app.
import { z } from 'zod';
import { wordsText } from '../media/page-text.js';

const MAX = Object.freeze({ label: 16, source: 50, number: 13 }); // what the kit's templates can draw (value + unit = number)
const AROUND = 4; // words read before and after the named text

// ---- the shape ----
const text = (max) => z.string().max(max).regex(/^\S(?:.*\S)?$/su);
const proof = { value: z.number(), text: z.string().max(400).regex(/\S/), wordOffset: z.number().int().nonnegative() };
const name = (max) => text(max).regex(/^\P{Nd}+$/u); // a label or a unit has no number in it: the kit proves every number on screen, so one that is not a value would be refused there
const side = z.object({ label: name(MAX.label), ...proof }).strict();
const shared = {
  purpose: text(300), unit: name(MAX.number), source: text(MAX.source), sourceId: text(80), assetId: text(80),
  page: z.number().int().positive(), stopT: z.number().positive(),
};
const gauge = z.object({ type: z.literal('gauge'), ...shared, label: name(MAX.label), ...proof, range: z.tuple([z.number(), z.number()]), start: z.object(proof).strict().optional() }).strict();
const compare = z.object({ type: z.literal('compare'), ...shared, a: side, b: side }).strict();

const valuesOf = (object) => (object.type === 'compare' ? [object.a, object.b] : [object, ...(object.start ? [object.start] : [])]);
const inRange = ({ range: [min, max], value, start }) => min < max && [0, value, start?.value ?? 0].every((v) => v >= min && v <= max); // the needle starts at zero: the scale holds it
/** A value as the kit's templates draw it (their `shown`): a real minus sign, thousands commas, the unit; at most MAX.number characters. */
const drawn = (value, unit) => {
  const [int, frac] = String(Math.abs(value)).split('.');
  const n = int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? `.${frac}` : '');
  const sign = value < 0 ? '−' : '';
  return ['₹', '$', '€', '£'].includes(unit) ? `${sign}${unit}${n}` : `${sign}${n}${unit === '%' ? '' : ' '}${unit}`;
};
const fits = (object) => valuesOf(object).every((v) => !/e/.test(String(v.value)) && drawn(v.value, object.unit).length <= MAX.number)
  && (object.type === 'compare' ? !(object.a.value === 0 && object.b.value === 0) : inRange(object));
const schema = z.discriminatedUnion('type', [gauge, compare]).refine(fits);

// ---- the numbers of a text, with their signs ----
const INVISIBLE = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g; // they may hide between a minus and its digits
const RUN = /\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,'’]\d+)*|\p{Nd}+/gu;
const PLAIN = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3})(?:\.\d+)?$/; // 1234, 1,234,567 or 12,34,567, with an optional .decimals
const SPOILED = /^e[-+−]?\d|^[/⁄]\d|^[^.;,\d]{0,20}\bbelow (?:zero|freezing)/i; // "1e5", "1/2", "18 degrees below zero"
const PART = /[\p{N}][/⁄:]$|[×*^]\s*$/u; // "1/2", "10:30", "10^2": the number after is a part of another one
const CURRENCY = /(?:(?<!\p{L})(?:(?:US|A|C|S|HK|NZ)?\$|Rs\.?|INR|USD|EUR|GBP)|[₹€£¥])\s*$/iu;
const DASH = /([-‐‑‒–—―−﹣－])(\s*)$/u;
const MINUS_WORD = /(?<!\p{L})(?:minus|negative)\s*$/iu;
const LONE_MINUS = /^(?:[-‐‑‒–—―−﹣－]|minus|negative)$/iu;
const NUMBER_END = /\d(?:\p{L}{1,4}|\s*(?:%|‰|°\s*[CFK]?|[₹$€£¥]))?$/iu; // a dash after "10", "5%", "10 °C" makes a range
const OPEN = /(?:^|[\s([{"'“‘:=<>≤≥~≈,;|→])$/u; // after these a dash that touches its number is a minus

/** The sign of the dash that ends in head + dash + gap: 1 (a range), -1, or 0 (cannot tell, or a name: "GPT-5"). */
function dashSign(head, dash, gap) {
  const spaced = /\s$/.test(head);
  const h = head.trimEnd();
  if (NUMBER_END.test(h)) return spaced === (gap !== '') && !(spaced && dash === '−') ? 1 : 0; // "10-18"; "10 -18" can be either
  if (dash === '—' || dash === '―' || MINUS_WORD.test(head)) return 0;
  if (!OPEN.test(head.replace(CURRENCY, ''))) return 0;
  return gap === '' || (dash === '−' && !/\d\s*\p{L}{1,4}$/u.test(h)) ? -1 : 0; // "- 18" may be a bullet or a separator; a real minus sign is not
}

/** The sign the text before a number gives it: 1, -1, or 0 (cannot tell, or the number is a part of a name or of another number). */
function signOf(before) {
  if (PART.test(before)) return 0;
  const rest = before.replace(CURRENCY, ''); // the sign may stand before the currency: "-$5"
  const currency = rest !== before;
  const dash = DASH.exec(rest);
  if (dash) return dashSign(rest.slice(0, dash.index), dash[1], dash[2]);
  const word = MINUS_WORD.exec(rest);
  if (word) {
    const head = rest.slice(0, word.index);
    return NUMBER_END.test(head.trimEnd()) || /non[-\s]*$/i.test(head) ? 0 : -1;
  }
  if (/±\s*$/.test(rest) || (/[.,$]$/.test(before) && !currency) || /[-‐‑‒–−]\s*\p{Lu}{1,3}[.$]?\s*$/u.test(rest)) return 0; // "±5", ".5", "-CHF 5"
  return !currency && /\p{L}$/u.test(rest) ? 0 : 1;
}

// ---- the unit and the scale ----
const SCALE = /^[\s\-(]*(?:hundred|thousand|lakhs?|lacs?|crores?|cr|millions?|mn|mln|billions?|bn|trillions?|tn|hazaa?r|karod|सौ|हज़ार|हजार|लाख|करोड़|करोड़|अरब)(?![\p{L}\p{M}])/iu; // hinglish-ok: scale words of a source text (not UI)
const SCALE_LETTER = /^\s*[kmbtl](?![\p{L}\p{N}])/iu; // "$5 M"; without a currency "5 m" can be metres, and then the unit says it
const RANGE = /^\s*(?:[-‐‑‒–—−]|to|or|and)\s*[₹$€£¥]?\s*\d[\d.,]*/iu; // "$5–10 million": the scale at the end of a range is the scale of both
const GOES_ON = /^(?:[\p{L}\p{M}\p{N}°]|\s*[×*^·⋅]|\s*\/\s*\p{L}|\s+(?:per|an?)\s|\s*(?:points?|pts?|pp)(?!\p{L}))/iu; // the unit is longer than the one asked for: km/h, km², % points
const CURRENCY_UNIT = /^([₹$€£¥])(.*)$/su; // "$", "$/month"
const CODES = Object.freeze({ '₹': 'Rs\\.?|INR', $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' });
const SPELLINGS = Object.freeze({
  '°C': /^(?:[°º˚]\s*C|℃|degrees?\s+[Cc]elsius)/u,
  '°F': /^(?:[°º˚]\s*F|℉|degrees?\s+[Ff]ahrenheit)/u,
  '%': /^(?:%|per\s?cent)/iu,
});

const signGone = (before) => before.replace(DASH, '');
/** What follows `after` once the unit is read off its start, or null when the unit does not stand there. Written as in the source (MB is not Mb), except SPELLINGS. */
function afterUnit(after, unit) {
  const from = after.replace(/^(?:\s+|-)/u, '');
  const known = SPELLINGS[unit]?.exec(from)?.[0] ?? (from.startsWith(unit) ? unit : null);
  return known === null ? null : from.slice(known.length);
}

/** Does the source give this unit to the number between `before` and `after`? */
function hasUnit(before, after, next, unit) {
  const money = CURRENCY_UNIT.exec(unit);
  if (!money) {
    const rest = CURRENCY.test(before) || CURRENCY.test(signGone(before)) ? null : afterUnit(after, unit);
    return rest !== null && !GOES_ON.test(rest);
  }
  const [, sign, more] = money;
  const written = new RegExp(`(?<!\\p{L})(?:[${sign}]|${CODES[sign]})\\s*$`, 'iu');
  if (!(written.test(before) || written.test(signGone(before))) || !after.startsWith(more)) return false;
  const rest = after.slice(more.length);
  return !GOES_ON.test(rest) && !SCALE_LETTER.test(rest.trim() ? rest : next);
}

// ---- the proof ----
const clean = (words) => words.map((w) => String(w?.[0] ?? '').replace(INVISIBLE, '')).filter(Boolean).join(' ');

/** The named text with the words around it: before and after in the same block (a paragraph, a table cell), and the nearest words of the blocks next to it. */
function contextOf(words, from, to) {
  const near = [words.slice(Math.max(0, from - AROUND), from), words.slice(to, to + AROUND)];
  const same = (at) => (w) => w[5] === words[at][5];
  const before = near[0].slice(near[0].findLastIndex((w) => !same(from)(w)) + 1);
  const cut = near[1].findIndex((w) => !same(to - 1)(w));
  const after = cut < 0 ? near[1] : near[1].slice(0, cut);
  const [head, body, tail] = [before, words.slice(from, to), after].map(clean);
  const start = head ? head.length + 1 : 0;
  return { all: [head, body, tail].filter(Boolean).join(' '), start, end: start + body.length, prev: clean(near[0].slice(-1)), next: clean(near[1].slice(after.length)) };
}

/** Why the page does not prove this value with this unit, or null when it does. */
function problemOf({ value, text: quote, wordOffset }, unit, words) {
  const said = quote.trim().split(/\s+/u);
  const to = wordOffset + said.length;
  if (to > words.length || wordsText(words, wordOffset, to) !== said.join(' ')) return 'wrong_place';
  const scaled = (after) => { const end = after.replace(RANGE, ''); return SCALE.test(end) || (end !== after && SCALE_LETTER.test(end)); };
  const { all, start, end, prev, next } = contextOf(words, wordOffset, to);
  const found = [...all.matchAll(RUN)].filter((m) => m.index >= start && m.index + m[0].length <= end).flatMap((m) => {
    const before = all.slice(0, m.index);
    const after = all.slice(m.index + m[0].length);
    const sign = !before.trim() && LONE_MINUS.test(prev) ? 0 : signOf(before);
    const clear = sign !== 0 && PLAIN.test(m[0]) && !SPOILED.test(after) && !scaled(after.trim() ? after : next);
    return clear && sign * Number(m[0].replace(/,/g, '')) === value ? [{ before, after }] : [];
  });
  if (!found.length) return 'value_not_in_source';
  return found.some(({ before, after }) => hasUnit(before, after, next, unit)) ? null : 'unit_not_in_source';
}

const refuse = (reason) => Object.freeze({ ok: false, message: 'Source needed', reason });

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
}

export function proveObject(input, page) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return refuse('incomplete');
  const object = parsed.data;
  if (!Array.isArray(page?.words) || ['sourceId', 'assetId', 'page'].some((key) => page[key] !== object[key])) return refuse('wrong_page');
  const reason = valuesOf(object).map((v) => problemOf(v, object.unit, page.words)).find(Boolean);
  return reason ? refuse(reason) : deepFreeze({ ok: true, object });
}
