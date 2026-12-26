// The page close-up and the marker line take their page from the point they are on, as the video does
// (src/media/footage-effects.js printedOn, src/media/page-text.js findPhrase). Pure. A page comes from
// GET /api/assets/:id/page plus the size of its picture: { width, height, words: [[text, x, y, w, h, block]], css, fields, blurred }.
import { FX } from '../../strings/en.effects.js';

const MARKS = new Set(['marker', 'circle']); // they ink the marked words; a page close-up shows them
const PRINTED = new Set(['page', 'wallpage', ...MARKS]);
const WORDS_MOST = 25; // core/page-layout.js PAGE_RULES.wordsMost: a close-up holds no more
const SENTENCE_END = /[.!?…]["'”’)\]]*$/;
export const BLURRED = 'That passage holds something that is blurred on this page, so the close-up is not drawn.';

const QUOTES = /[‘’‛′]/g;
const DQUOTES = /[“”„″]/g;
const DASHES = /[‐-―−]/g;
const LEAD = /^[^\p{L}\p{N}$€£₹%]+/u;
const TRAIL = /[^\p{L}\p{M}\p{N}%+]+$/u;
const token = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(QUOTES, "'").replace(DQUOTES, '"').replace(DASHES, '-').replace(LEAD, '').replace(TRAIL, '');

/** { start, end } of the phrase among the page words, or null: the place nearest to `near` (the word he tapped), else the first. */
export function findWords(words, phrase, near = null) {
  const want = String(phrase ?? '').split(/\s+/).map(token).filter(Boolean);
  const have = words.map((w, i) => ({ t: token(w[0]), i })).filter((w) => w.t);
  if (!want.length) return null;
  const found = have.map((_w, k) => k).filter((k) => want.every((t, n) => have[k + n]?.t === t))
    .map((k) => ({ start: have[k].i, end: have[k + want.length - 1].i + 1 }));
  if (!Number.isFinite(near)) return found[0] ?? null;
  return found.reduce((best, hit) => (!best || Math.abs(hit.start - near) < Math.abs(best.start - near) ? hit : best), null);
}

/** The words of a paragraph a close-up holds: the twin of src/media/footage-passage.js passageWords. */
export function passageWords(words, block, hits) {
  const inBlock = words.map((_, i) => i).filter((i) => words[i][5] === block);
  if (inBlock.length <= WORDS_MOST) return inBlock.map((i) => words[i]);
  const sentences = inBlock.reduce((all, i) => {
    const last = all.at(-1);
    if (!last || SENTENCE_END.test(words[last.at(-1)][0])) return [...all, [i]];
    return [...all.slice(0, -1), [...last, i]];
  }, []);
  const marked = hits.map((hit) => sentences.findIndex((list) => list.includes(hit.start)));
  const all = sentences.slice(Math.min(...marked), Math.max(...marked) + 1).flat();
  if (all.length <= WORDS_MOST) return all.map((i) => words[i]);
  const own = sentences[marked[0]];
  if (own.length <= WORDS_MOST) return own.map((i) => words[i]);
  const from = Math.max(0, Math.min(own.length - WORDS_MOST, own.indexOf(hits[0].start) - Math.floor((WORDS_MOST - (hits[0].end - hits[0].start)) / 2)));
  return own.slice(from, from + WORDS_MOST).map((i) => words[i]);
}

const around = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** `nth`: which of the point's marked phrases a line or a circle takes (in the order he says them). */
function printed(effect, spec, assetId, page, nth) {
  const scale = page.width / (page.css?.w ?? page.width);
  const boxOf = ([x, y, w, h]) => ({ x: x * scale, y: y * scale, w: w * scale, h: h * scale });
  const wordBox = (w) => boxOf(w.slice(1, 5));
  const marks = spec?.marks ?? [];
  const find = (m) => (m?.text ? findWords(page.words, m.text, m.near) : null);
  const inked = MARKS.has(effect.effect);
  const hit = find(marks[inked ? Math.min(nth, marks.length - 1) : 0]);
  const sheet = { ref: assetId, width: page.width, height: page.height };
  if (inked) return { page: sheet, box: { words: hit ? page.words.slice(hit.start, hit.end).map(wordBox) : [] } };
  // without his mark there is no telling which paragraph to show: the card stays
  if (!hit) return { blocked: marks[0]?.text ? FX.markLost : FX.markNone };
  const block = page.words[hit.start][5];
  const hits = marks.map(find).filter((h) => h && page.words[h.start][5] === block);
  const words = passageWords(page.words, block, hits).map(wordBox);
  const passage = around(words);
  const phraseBoxes = (text) => {
    const found = findWords(page.words, text);
    return found ? page.words.slice(found.start, found.end).map((w) => w.slice(1, 5)) : [];
  };
  const hidden = [...(page.blurred?.pii ?? []), ...(spec?.coverFields === false ? [] : (page.fields ?? []).filter((f) => f[5])), ...(spec?.blur ?? []).flatMap(phraseBoxes)];
  return hidden.some((h) => meets(passage, boxOf(h))) ? { blocked: BLURRED } : { page: sheet, box: { passage, words } };
}

/** Why the web page of the point cannot serve this effect, or ''. `failed`: the pages that could not be loaded. */
function whyNot(effect, broll, page, failed) {
  if (broll?.kind !== 'page' || !broll.assetId) return FX.pageNone;
  if (!page) return failed.has(broll.assetId) ? FX.pageFailed : FX.pageLoading;
  if (!page.words?.length) return FX.pageNoWords;
  const mark = broll.page?.marks?.[0]?.text;
  if (!mark) return FX.markNone;
  return findWords(page.words, mark) ? '' : FX.markLost;
}

/** { effects (printed ones with their page and boxes), blocked: Map(effect id -> why, said when it is not drawn) }. */
export function printedOn(effects, pkg, pageData = {}, failed = new Set()) {
  const blocked = new Map();
  // the marker lines and circles of a point take its marked phrases in the order he says them
  const nthLine = (effect) => effects.filter((e) => MARKS.has(e.effect) && e.anchor.sceneId === effect.anchor.sceneId)
    .sort((x, y) => x.anchor.firstWord - y.anchor.firstWord).indexOf(effect);
  const out = effects.map((effect) => {
    if (!PRINTED.has(effect.effect)) return effect;
    const scene = (pkg?.scenes ?? []).find((s) => s.id === effect.anchor.sceneId);
    const page = scene?.broll?.kind === 'page' ? pageData[scene.broll.assetId] : null;
    const why = whyNot(effect, scene?.broll, page, failed);
    if (why) blocked.set(effect.id, why);
    if (!page?.words?.length) return effect;
    const made = printed(effect, scene.broll.page, scene.broll.assetId, page, nthLine(effect));
    if (!made.blocked) return { ...effect, ...made };
    blocked.set(effect.id, made.blocked);
    return effect;
  });
  return { effects: out, blocked };
}
