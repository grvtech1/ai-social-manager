// The pictures and cards of one video, for "Have I shown this before?" (seen.js): which clip, card or text shows in which point,
// and when. sameCard says "the same thing" across videos; samePicture is stricter and says "the same picture" within one video.
// Pure. His face alone, a layout or a card type alone is never a card here: almost every video shares them.

const CLIPS = new Set(['stock', 'recording', 'ai']);
// Visuals a face video shows as a card of their own (src/media/render.js CARD_VISUALS; media is a clip). List cards are left out.
const CARDS = new Set(['prompt', 'code', 'compare']);
/** Two uses of one long clip show the same part when they start this close (seconds). */
const SAME_PART = 2;
const SHOWN = 60;
// Fields of a motion card that are not what it shows: its type, links, the spoken word a part comes in on, an icon name.
const NOT_SHOWN = new Set(['type', 'sourceId', 'chip', 'word', 'tagWord', 'hotWord', 'icon']);
const tidy = (text) => (String(text ?? '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ');

const shownTexts = (value) => {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, inner]) => (NOT_SHOWN.has(name) ? [] : shownTexts(inner)));
};

const pageTexts = (page) => tidy([...(page?.marks ?? []), ...(page?.stamps ?? []), page?.type, page?.click].map((m) => m?.text ?? '').join(' '));

function cardOfPoint(scene, fileKey) {
  const b = scene?.broll;
  const media = scene?.visual?.type === 'media' ? scene.visual : null;
  if (media?.assetId || (CLIPS.has(b?.kind) && b.assetId)) {
    const source = media?.assetId ? media : b;
    return { key: `file:${fileKey(source.assetId)}`, start: source.clipStart ?? 0, kind: 'clip', words: '' };
  }
  if (b?.kind === 'page' && b.assetId) {
    return { key: `file:${fileKey(b.assetId)}`, marks: pageTexts(b.page), kind: 'page', words: '' };
  }
  if (b?.kind === 'motion' && b.motion) {
    const texts = shownTexts(b.motion);
    const words = tidy(texts.join(' '));
    if (!words) return null;
    return { key: `motion:${b.motion.type}:${words}`, kind: 'motion', words: texts.join(' · ') };
  }
  return null;
}

/** A prompt, code or compare card of a face video: the same card only when every word of it is exactly the same. */
function visualCard(scene, point) {
  if (!CARDS.has(scene?.visual?.type) || !point?.layout || point.clip !== 'visual') return null;
  const texts = shownTexts(scene.visual);
  const all = texts.join(' · ');
  return { key: `card:${scene.visual.type}:${JSON.stringify(texts)}`, kind: 'card', words: all.length > SHOWN ? `${all.slice(0, SHOWN)}…` : all };
}

export const sameCard = (a, b) => a.key === b.key && (a.kind !== 'clip' || Math.abs(a.start - b.start) <= SAME_PART);
/** A page with other lines marked is another picture. */
export const samePicture = (a, b) => sameCard(a, b) && a.marks === b.marks;

// A card that builds up word by word, or a page whose lines are marked as he speaks, is pictured late in its point.
const BUILDS = new Set(['motion', 'page', 'card']);
const timed = (card, sceneId, start, end) => {
  if (!Number.isFinite(start)) return { ...card, sceneId, at: null, shot: null };
  const last = Number.isFinite(end) ? end - 0.1 : start + 0.6;
  // A text card over his words is often gone within a second.
  const soon = card.kind === 'insert' ? 0.1 : 0.6;
  const wanted = BUILDS.has(card.kind) && Number.isFinite(end) ? start + (end - start) * 0.7 : start + soon;
  return { ...card, sceneId, at: start, shot: Math.round(Math.max(start, Math.min(wanted, last)) * 1000) / 1000 };
};

/** The text cards over his words that this render drew, from the second it noted for each (older renders noted none). */
function insertsOf(pkg, timings) {
  const drawn = new Map((timings.insertCards ?? []).map((c) => [`${c.takeId}:${c.fromWord}`, c.at]));
  return (pkg.editSettings?.inserts ?? []).flatMap((insert) => {
    const id = `${insert.takeId}:${insert.fromWord}`;
    const words = String(insert.text ?? '').trim();
    if (!tidy(words) || !drawn.has(id)) return [];
    const at = drawn.get(id);
    const key = `insert:${insert.look}:${tidy(words)}`;
    const point = (timings.scenes ?? []).find((s) => at >= s.start && at < s.end);
    return [timed({ key, kind: 'insert', words }, point?.sceneId ?? id, at, point?.end)];
  });
}

/** His files over his words that this render drew, as the clip or picture of a point is a card. */
const filesOf = (timings, fileKey) => (timings.overWords?.drawn ?? []).map((d) => {
  const point = (timings.scenes ?? []).find((s) => d.at >= s.start && d.at < s.end);
  return timed({ key: `file:${fileKey(d.assetId)}`, start: d.start, kind: 'clip', words: '' }, point?.sceneId ?? `${d.takeId}:${d.fromWord}`, d.at, d.at + d.seconds);
});

/**
 * What the render kept off the screen (src/media/render.js): a face video opens on your face and the hook line, whatever the
 * first point holds, and a point kept on your face shows a clip only as a full screen cutaway.
 */
function offScreen(point, index) {
  if (!point?.layout) return false; // no presenter: every point shows what it has
  const opening = index === 0 && point.role === 'hook';
  if (opening && point.clip === 'ai') return true;
  return point.layout === 'face' && point.shot !== 'cutaway' && (opening || point.clip === 'stock' || point.clip === 'recording' || point.clip === 'media');
}

/**
 * The cards of one video in the order they show. No render: none (nothing shows yet). An imported reel: none, the app does not
 * know what was drawn in it. fileKey(assetId) names a file the same way in every video that uses it.
 */
export function cardsOf(pkg, timings, fileKey = (id) => id) {
  if (!timings || timings.imported) return [];
  const points = new Map((timings.scenes ?? []).map((s) => [s.sceneId, s]));
  const fromPoints = (pkg.scenes ?? []).flatMap((scene, index) => {
    const point = points.get(scene?.id);
    const card = cardOfPoint(scene, fileKey) ?? visualCard(scene, point);
    return card && !offScreen(point, index) ? [timed(card, scene.id, point?.start, point?.end)] : [];
  });
  return [...fromPoints, ...insertsOf(pkg, timings), ...filesOf(timings, fileKey)].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
