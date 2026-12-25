// The pictures and cards of one video, for "Have I shown this before?" (seen.js): which clip, card or text shows in which point,
// and when. `key` says "the same thing" across videos; `inside` is stricter and says "the same picture" within one video.
// Pure. His face alone, a layout or a card type alone is never a card here: almost every video shares them.

const CLIPS = new Set(['stock', 'recording', 'ai']);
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
    const key = `file:${fileKey(source.assetId)}`;
    return { key, inside: `${key}@${Math.round(source.clipStart ?? 0)}`, kind: 'clip', words: '' };
  }
  if (b?.kind === 'page' && b.assetId) {
    const key = `file:${fileKey(b.assetId)}`;
    return { key, inside: `${key}#${pageTexts(b.page)}`, kind: 'page', words: '' };
  }
  if (b?.kind === 'motion' && b.motion) {
    const texts = shownTexts(b.motion);
    const words = tidy(texts.join(' '));
    if (!words) return null;
    const key = `motion:${b.motion.type}:${words}`;
    return { key, inside: key, kind: 'motion', words: texts.join(' · ') };
  }
  return null;
}

// A card that builds up word by word, or a page whose lines are marked as he speaks, is pictured late in its point.
const BUILDS = new Set(['motion', 'page']);
const timed = (card, sceneId, start, end) => {
  if (!Number.isFinite(start)) return { ...card, sceneId, at: null, shot: null };
  const last = Number.isFinite(end) ? end - 0.1 : start + 0.6;
  const wanted = BUILDS.has(card.kind) && Number.isFinite(end) ? start + (end - start) * 0.7 : start + 0.6;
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
    return [timed({ key, inside: key, kind: 'insert', words }, point?.sceneId ?? id, at, point?.end)];
  });
}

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
    const card = cardOfPoint(scene, fileKey);
    const point = points.get(scene?.id);
    return card && !offScreen(point, index) ? [timed(card, scene.id, point?.start, point?.end)] : [];
  });
  return [...fromPoints, ...insertsOf(pkg, timings)].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
