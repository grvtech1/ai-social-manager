// The phone-size check of a short guide (Phase 09 D2). ADVICE only: the server never refuses a post for it. The parts a
// reader must be able to read (each example row, the caveat, the call to action, the source tag of a news slide) are
// looked at as they show on a phone 360 px wide: the text size there (the font size of the drawing divided by 3) and the
// contrast of the delivered picture, decoded to 360x450 grey, where the text sits. OCR, when there is one, is advice on top
// and never changes a verdict. The wrap rule (a last line of one word) is read from the lines the drawing laid out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { measure } from '../media/fonts.js';
import { renderSlideSvg } from './render.js';
import { slidesForPost } from './slides.js';
import { slideText } from './spec.js';
import { absInMedia } from './store.js';
import { MIN_CONTRAST, PHONE_MIN_PX } from './phone-floor.js';

export const PHONE_WIDTH = 360;
export const PHONE_HEIGHT = 450;
const SLIDE_WIDTH = 1080;
const SCALE = PHONE_WIDTH / SLIDE_WIDTH;
export { MIN_CONTRAST, PHONE_MIN_PX } from './phone-floor.js';
const CAVEAT_AT = 4;   // slide 5 of a guide

const words = (s) => String(s ?? '').split(/\s+/).filter(Boolean);
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');

/** The parts of a guide a phone reader must read, in swipe order: [{ slide (as swiped, 1-based), name, words }]. A post that is not a guide has none. */
export function requiredElements(spec) {
  if (spec?.guide !== true) return [];
  const caveat = spec.slides[CAVEAT_AT];
  const cta = spec.slides.at(-1);
  return slidesForPost(spec).flatMap((slide, i) => {
    const at = i + 1;
    const found = [];
    if (slide.type === 'list') slide.items.forEach((_, n) => found.push({ slide: at, name: `example ${n + 1}`, words: words(slideText(slide)[n + 1]) }));
    if (slide === caveat && slide.type === 'point') found.push({ slide: at, name: 'caveat', words: words(slideText(slide)[1]) });
    if (slide === cta && slide.type === 'cta') found.push({ slide: at, name: 'call to action', words: words(slideText(slide)[0]) });
    if ((slide.sourceIds ?? []).length && spec.sources?.some((s) => slide.sourceIds.includes(s.id))) found.push({ slide: at, name: 'source tag', words: ['Source:'] });
    return found;
  });
}

const attrOf = (attrs, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];

/** Every `<text>` of a slide drawing: its size, weight, anchor and lines (x, baseline y, text), as drawn (the shifted body included). */
function textsOf(svg) {
  const shift = /<g transform="translate\(0 (\d+)\)">/.exec(svg);
  return [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)].map((m) => {
    const [, attrs, inner] = m;
    const spans = [...inner.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)];
    const strip = (s) => unescapeXml(s.replace(/<[^>]*>/g, ''));
    const lines = spans.some(([, a]) => attrOf(a, 'y') !== undefined)
      ? spans.map(([, a, t]) => ({ x: Number(attrOf(a, 'x') ?? attrOf(attrs, 'x')), y: Number(attrOf(a, 'y')), text: strip(t) }))
      : [{ x: Number(attrOf(attrs, 'x')), y: Number(attrOf(attrs, 'y')), text: strip(inner) }];
    const text = lines.map((l) => l.text).join(' ');
    // the body of a centred slide is moved down as a whole; the source tag, the Swipe cue and the footer sit outside that move
    const moved = shift && m.index > shift.index && !/^(Source:|Swipe$)/.test(text.trim());
    return {
      size: Number(attrOf(attrs, 'font-size')), weight: Number(attrOf(attrs, 'font-weight') ?? 400), anchor: attrOf(attrs, 'text-anchor') ?? 'start',
      lines: lines.map((l) => ({ ...l, y: l.y + (moved ? Number(shift[1]) : 0) })), text,
    };
  }).filter((t) => t.size > 0 && t.lines.every((l) => Number.isFinite(l.x) && Number.isFinite(l.y)));
}

/** The run of drawn texts, one after the other, that spells an element's words (a line of a heading or a header may start the same way). */
function spelling(texts, element) {
  for (let from = 0; from < texts.length; from += 1) {
    const run = [];
    let at = 0;
    for (let k = from; k < texts.length && at < element.words.length; k += 1) {
      const spelled = words(texts[k].text);
      if (!spelled.length || spelled.join(' ') !== element.words.slice(at, at + spelled.length).join(' ')) break;
      run.push(texts[k]);
      at += spelled.length;
    }
    if (run.length && at === element.words.length) return run;
  }
  return [];
}

/** Where an element is drawn: the texts that spell it, their smallest size, their lines of words and the box they cover (slide pixels). */
function locate(texts, element) {
  const prefix = element.words.length === 1 && element.words[0].endsWith(':');
  const hit = prefix ? texts.filter((t) => t.text.trim().startsWith(element.words[0])) : spelling(texts, element);
  if (!hit.length) return null;
  const boxes = hit.flatMap((t) => t.lines.map((l) => {
    const w = measure(l.text.trim(), t.size, t.weight);
    const x0 = t.anchor === 'middle' ? l.x - w / 2 : t.anchor === 'end' ? l.x - w : l.x;
    return { x0, x1: x0 + w, y0: l.y - t.size * 0.8, y1: l.y + t.size * 0.25 };
  }));
  return {
    size: Math.min(...hit.map((t) => t.size)),
    lines: hit.flatMap((t) => t.lines.map((l) => words(l.text))),
    box: { x0: Math.min(...boxes.map((b) => b.x0)), x1: Math.max(...boxes.map((b) => b.x1)), y0: Math.min(...boxes.map((b) => b.y0)), y1: Math.max(...boxes.map((b) => b.y1)) },
  };
}

const luminance = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** The contrast ratio of the light and the dark of a region of the grey picture (the lightest and darkest 1% left out), or null for an empty region. */
function contrastIn(gray, box) {
  const k = gray.width / SLIDE_WIDTH;
  const x0 = Math.max(0, Math.floor(box.x0 * k));
  const x1 = Math.min(gray.width, Math.ceil(box.x1 * k));
  const y0 = Math.max(0, Math.floor(box.y0 * k));
  const y1 = Math.min(gray.height, Math.ceil(box.y1 * k));
  if (x1 <= x0 || y1 <= y0) return null;
  const values = [];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) values.push(gray.data[y * gray.width + x]);
  values.sort((a, b) => a - b);
  const cut = Math.floor(values.length * 0.01);
  return (luminance(values[values.length - 1 - cut]) + 0.05) / (luminance(values[cut]) + 0.05);
}

const SENTENCES = Object.freeze({
  size: (name, slide) => `On a phone the ${name} on slide ${slide} is too small. Make the text shorter or bigger.`,
  contrast: (name, slide) => `On a phone the ${name} on slide ${slide} is too faint to read. Make the text darker.`,
});

/**
 * The check itself, from what was drawn: `svgs` (one per drawn slide) and `grays` (the decoded pictures, or null where one
 * could not be read). Returns { issues, orphans, unseen }: issues are size or contrast misses with their plain sentence;
 * orphans are parts whose last line is one word; unseen are parts whose text could not be found in the drawing.
 */
export function checkPhone({ spec, svgs, grays }) {
  const issues = [];
  const orphans = [];
  const unseen = [];
  const texts = svgs.map(textsOf);
  for (const element of requiredElements(spec)) {
    const found = locate(texts[element.slide - 1] ?? [], element);
    if (!found) { unseen.push({ slide: element.slide, element: element.name }); continue; }
    const px = found.size * SCALE;
    const base = { slide: element.slide, element: element.name };
    if (px < PHONE_MIN_PX) issues.push({ ...base, kind: 'size', size: px, sentence: SENTENCES.size(element.name, element.slide) });
    const gray = grays[element.slide - 1];
    const ratio = gray ? contrastIn(gray, found.box) : null;
    if (ratio !== null && ratio < MIN_CONTRAST) issues.push({ ...base, kind: 'contrast', contrast: ratio, sentence: SENTENCES.contrast(element.name, element.slide) });
    if (found.lines.length > 1 && found.lines.at(-1).length < 2) orphans.push(base);
  }
  return { issues, orphans, unseen };
}

/** A slide JPEG decoded to the 360x450 grey picture a phone shows: { width, height, data }. */
export async function decodeGray(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-check-'));
  const raw = path.join(dir, 'gray.raw');
  try {
    await ffmpeg(['-v', 'error', '-protocol_whitelist', 'file', '-i', file, '-frames:v', '1', '-vf', `scale=${PHONE_WIDTH}:${PHONE_HEIGHT}:flags=area,format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 60_000 });
    const data = fs.readFileSync(raw);
    if (data.length !== PHONE_WIDTH * PHONE_HEIGHT) throw new Error(`The picture ${path.basename(file)} did not decode to ${PHONE_WIDTH}x${PHONE_HEIGHT}`);
    return { width: PHONE_WIDTH, height: PHONE_HEIGHT, data };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// One token a word or a number. A number is kept whole, with its minus, currency, decimals and %: "5%" is not read in "17.5%", nor "7" in "−7".
// A dash after a letter or a number is no minus ("Top-7", "10-20").
const TOKEN = /(?:(?<![\p{L}\p{M}\p{N}])-)?(?:[₹$€£]\s*)?\p{N}+(?:\.\p{N}+)*(?:\s*%)?|[\p{L}\p{M}\p{N}]+/gu;
/** One way to type a number: Hindi digits as 0-9, "−" as "-", "7,00,000" as "700000". */
const oneSpelling = (s) => String(s).normalize('NFC').toLowerCase().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
  .replace(/−/g, '-').replace(/(?<=\d),(?=\d{2,3}(?!\d))/g, '');
/** The words of a text in their order, one space between; a word keeps its vowel signs. */
const wordsRead = (s) => (oneSpelling(s).match(TOKEN) ?? []).map((w) => w.replace(/\s+/g, '')).join(' ');
const hasWords = (text, part) => !part || ` ${text} `.includes(` ${part} `); // whole words: "7 din" is not in "70 din"

/** OCR as advice: which required parts it could not read back in the source PNGs. { state: 'not run' } when there is no OCR or it fails. */
async function adviceFrom(ocr, post, elements) {
  if (!ocr) return { state: 'not run' };
  try {
    const read = await ocr(post.slides.map((s) => absInMedia(s.png)));
    const said = (slide) => wordsRead((read[slide - 1]?.lines ?? []).map((l) => l.text).join(' '));
    return { state: 'read', of: 'png', unread: elements.filter((e) => !hasWords(said(e.slide), wordsRead(e.words.join(' ')))).map((e) => ({ slide: e.slide, element: e.name })) };
  } catch {
    return { state: 'not run' };   // advice only: an OCR that is missing or fails changes nothing
  }
}

/**
 * The phone check of a stored post: draws each slide's SVG again (the same drawing its pictures came from), decodes each
 * delivered JPEG, and runs checkPhone. `decode` and `ocr` can be replaced. A picture that cannot be decoded keeps its size
 * check; its slide number is in `notRun` (its contrast was not looked at).
 */
export async function phoneCheck(post, { settings, decode = decodeGray, ocr = null }) {
  const { spec } = post;
  const elements = requiredElements(spec);
  if (!elements.length) return { issues: [], orphans: [], unseen: [], notRun: [], ocr: { state: 'not run' } };   // not a guide: nothing to read on a phone
  const drawn = slidesForPost(spec);
  const svgs = drawn.map((slide, i) => renderSlideSvg({ slide, post: spec, settings, index: i, total: drawn.length }).svg);
  const grays = [];
  const notRun = [];
  for (let i = 0; i < drawn.length; i += 1) {
    try {
      grays.push(elements.some((e) => e.slide === i + 1) ? await decode(absInMedia(post.slides[i].jpg)) : null);
    } catch {
      grays.push(null);
      notRun.push(i + 1);
    }
  }
  return { ...checkPhone({ spec, svgs, grays }), notRun, ocr: await adviceFrom(ocr, post, elements) };
}
