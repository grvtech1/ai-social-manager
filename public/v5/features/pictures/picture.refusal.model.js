// UI3 step 9 (S4): a text the app refused (422), in the page's own words with the place, and the counts at the fields. Pure: the app's message and the
// document in, words out. The validator's words ("slides.0.hook: Too big: expected string to have <=80 characters") never reach the screen.
import { fmt } from '../../strings/en.js';
import { PIC } from '../../strings/en.pictures.js';
import { draftName, fieldNamesOf, fieldsOf, valueOf } from './picture.doc.model.js';

const R = PIC.edit.refused;
const NEAR = 0.85; // a count shows from here on

const SLIDE = /^slides\.(\d+)\.([A-Za-z]+)(\.\d+)?$/;
const BIG = /^Too big: expected (?:string|array) to have <=(\d+) /;
const SMALL = /^Too small: expected (?:string|array) to have >=(\d+) /;

// the app names a list "Items, one per line"; a sentence says "Items"
const plainLabel = (label) => String(label ?? "").replace(/,.*$/, "");
const length = (text) => String(text ?? '').trim().length;

function slideLine(match, message, doc) {
  const index = Number(match[1]);
  const key = match[2];
  const field = fieldsOf(doc, index).find((f) => f.key === key);
  const where = field ? fmt(R.slideWhere, { n: index + 1, label: plainLabel(field.label) }) : fmt(R.slideOnly, { n: index + 1 });
  const shortWhere = field ? plainLabel(field.label) : key;
  const name = field ? draftName.slide(index, key) : null;
  const big = BIG.exec(message);
  const small = SMALL.exec(message);
  const items = Array.isArray(doc?.slides?.[index]?.[key]) ? doc.slides[index][key].length : 0;
  const len = field ? length(valueOf(doc.slides[index], field)) : 0;
  const say = (text, short) => ({ field: name, text, short });
  if (!field) return say(fmt(R.slideOther, { where }), R.other);
  if (/expected array/.test(message) && (big || small)) {
    return small ? say(fmt(R.tooFew, { where, min: small[1], len: items }), fmt(R.tooFewShort, { min: small[1] }))
      : say(fmt(R.tooMany, { where, max: big[1], len: items }), fmt(R.tooManyShort, { max: big[1] }));
  }
  if (match[3] && big) return say(fmt(R.lineLong, { where, max: big[1] }), fmt(R.lineLong, { where: shortWhere, max: big[1] }));
  if (/contains an emoji/.test(message)) return say(fmt(R.emoji, { where }), R.emojiShort);
  if (/contains a link/.test(message)) return say(fmt(R.slideLink, { where }), R.slideLinkShort);
  if (/control character|invisible or broken/.test(message)) return say(fmt(R.slideChar, { where }), R.slideCharShort);
  if (match[3]) return say(fmt(R.lineEmpty, { where }), fmt(R.lineEmpty, { where: shortWhere }));
  if (big) return say(fmt(R.tooLong, { where, len, max: big[1] }), fmt(R.tooLongShort, { len, max: big[1] }));
  if (small) {
    const min = Number(small[1]);
    return min <= 1 ? say(fmt(R.empty, { where }), R.emptyShort) : say(fmt(R.tooShort, { where, len, min }), fmt(R.tooShortShort, { len, min }));
  }
  if (/received (null|undefined)/.test(message)) return say(fmt(R.empty, { where }), R.emptyShort);
  return say(fmt(R.slideOther, { where }), R.other);
}

function captionLine(message, doc) {
  const where = R.caption;
  const len = length(doc?.caption);
  const big = BIG.exec(message);
  const small = SMALL.exec(message);
  if (big) return { field: draftName.caption, text: fmt(R.tooLong, { where, len, max: big[1] }), short: fmt(R.tooLongShort, { len, max: big[1] }) };
  if (small) return { field: draftName.caption, text: fmt(R.tooShort, { where, len, min: small[1] }), short: fmt(R.tooShortShort, { len, min: small[1] }) };
  if (/link/.test(message)) return { field: draftName.caption, text: R.link, short: R.link };
  if (/control character|invisible or broken/.test(message)) return { field: draftName.caption, text: R.badChar, short: R.badChar };
  return null;
}

function lineOf(issue, doc) {
  const at = issue.indexOf(': ');
  const path = at < 0 ? '' : issue.slice(0, at);
  const message = at < 0 ? issue : issue.slice(at + 2);
  const slide = SLIDE.exec(path);
  const made = slide ? slideLine(slide, message, doc) : path === 'caption' ? captionLine(message, doc) : /^hashtags(\.\d+)?$/.test(path) ? { field: draftName.tags, text: R.tag, short: R.tag } : null;
  return made ?? { field: null, text: R.other, short: R.other };
}

/**
 * The app's refusal as { lines: [{ field, text, short }], text }. `field` = the draft name of the box it is about (or null), `text` says the place,
 * `short` is for under that box. `text` is all the lines as sentences.
 */
export function refusalOf(message, doc) {
  const issues = String(message ?? '').replace(/^The (?:post|caption) is not valid:\s*/, '').split(/;\s+(?=[A-Za-z]+(?:\.[A-Za-z0-9]+)*:\s)/).filter(Boolean);
  const lines = (issues.length ? issues : ['']).map((issue) => lineOf(issue, doc));
  const unique = lines.filter((l, i) => lines.findIndex((x) => x.text === l.text) === i);
  return Object.freeze({ lines: Object.freeze(unique), text: unique.map((l) => (/[.!?]$/.test(l.text) ? l.text : `${l.text}.`)).join(' ') });
}

/** What to say under each box: { [field]: { text, bad } }. A count from 85% of the limit, in words past it; a refusal at its own box. */
export function fieldNotes(doc, refusal) {
  const notes = {};
  if (!doc) return notes;
  doc.slides.forEach((slide, index) => {
    for (const f of fieldsOf(doc, index)) {
      if (!f.max || f.list) continue;
      const len = length(valueOf(slide, f));
      const name = draftName.slide(index, f.key);
      if (len > f.max) notes[name] = { text: fmt(R.tooLongShort, { len, max: f.max }), bad: true };
      else if (len >= f.max * NEAR) notes[name] = { text: fmt(R.near, { len, max: f.max }), bad: false };
    }
  });
  for (const l of refusal?.lines ?? []) if (l.field && fieldNamesOf(doc).includes(l.field) && !notes[l.field]) notes[l.field] = { text: l.short, bad: true };
  for (const l of refusal?.lines ?? []) if (l.field && notes[l.field] && !notes[l.field].bad) notes[l.field] = { text: l.short, bad: true };
  return notes;
}
