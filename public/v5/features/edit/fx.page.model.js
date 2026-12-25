// The page close-up and the marker line take their page from the point they are on, as the video does
// (src/media/footage-effects.js printedOn, src/media/page-text.js findPhrase). Pure. A page comes from
// GET /api/assets/:id/page plus the size of its picture: { width, height, words: [[text, x, y, w, h, block]], css, fields, blurred }.
import { FX } from '../../strings/en.effects.js';

const PRINTED = new Set(['page', 'marker']);
export const BLURRED = 'That passage holds something that is blurred on this page, so the close-up is not drawn.';

const QUOTES = /[‘’‛′]/g;
const DQUOTES = /[“”„″]/g;
const DASHES = /[‐-―−]/g;
const LEAD = /^[^\p{L}\p{N}$€£₹%]+/u;
const TRAIL = /[^\p{L}\p{M}\p{N}%+]+$/u;
const token = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(QUOTES, "'").replace(DQUOTES, '"').replace(DASHES, '-').replace(LEAD, '').replace(TRAIL, '');

/** { start, end } of the first place the phrase stands among the page words, or null. */
export function findWords(words, phrase) {
  const want = String(phrase ?? '').split(/\s+/).map(token).filter(Boolean);
  const have = words.map((w, i) => ({ t: token(w[0]), i })).filter((w) => w.t);
  if (!want.length) return null;
  const j = have.findIndex((_w, k) => want.every((t, n) => have[k + n]?.t === t));
  return j < 0 ? null : { start: have[j].i, end: have[j + want.length - 1].i + 1 };
}

const around = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function printed(effect, spec, assetId, page) {
  const scale = page.width / (page.css?.w ?? page.width);
  const boxOf = ([x, y, w, h]) => ({ x: x * scale, y: y * scale, w: w * scale, h: h * scale });
  const wordBox = (w) => boxOf(w.slice(1, 5));
  const mark = spec?.marks?.[0]?.text;
  const hit = mark ? findWords(page.words, mark) : null;
  const sheet = { ref: assetId, width: page.width, height: page.height };
  if (effect.effect === 'marker') return { page: sheet, box: { words: hit ? page.words.slice(hit.start, hit.end).map(wordBox) : [] } };
  const block = page.words[hit?.start ?? 0][5];
  const words = page.words.filter((w) => w[5] === block).map(wordBox);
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
  if (effect.effect !== 'marker') return '';
  const mark = broll.page?.marks?.[0]?.text;
  if (!mark) return FX.markNone;
  return findWords(page.words, mark) ? '' : FX.markLost;
}

/** { effects (printed ones with their page and boxes), blocked: Map(effect id -> why, said when it is not drawn) }. */
export function printedOn(effects, pkg, pageData = {}, failed = new Set()) {
  const blocked = new Map();
  const out = effects.map((effect) => {
    if (!PRINTED.has(effect.effect)) return effect;
    const scene = (pkg?.scenes ?? []).find((s) => s.id === effect.anchor.sceneId);
    const page = scene?.broll?.kind === 'page' ? pageData[scene.broll.assetId] : null;
    const why = whyNot(effect, scene?.broll, page, failed);
    if (why) blocked.set(effect.id, why);
    if (!page?.words?.length) return effect;
    const made = printed(effect, scene.broll.page, scene.broll.assetId, page);
    if (!made.blocked) return { ...effect, ...made };
    blocked.set(effect.id, made.blocked);
    return effect;
  });
  return { effects: out, blocked };
}
