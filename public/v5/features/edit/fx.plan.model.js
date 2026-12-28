// The planner's input from the Edit screen's document, on the output clock, so the live picture draws the same parts as
// the video (src/media/footage-effects.js planOn does this for the video). The times are the clock's (clock.model.js): a part
// can start a few frames apart. Pure: the engine is handed in.
import { insertSpans, takeTime, videoTime } from './clock.model.js';
import { touches } from './play.model.js';
import { printedOn } from './fx.page.model.js';
import { ownPage } from './fx.page.from.js';
import { CARDS_AT, EYES_OVER_FACE } from './place.rule.js';
import { LONGEST_CLIP, mayOpenWithClip, titleLine, titleSeconds } from './title.rule.js';

export const FPS = 30;
// src/media/split.js punchBoundaries / JUMP_ZOOM: the app's own zoom on every other shot
const MIN_SHOT = 1.4;
const CUT_SHOT = 0.8;
const JUMP_ZOOM = 0.12;
const HEAD_SIDES = Object.freeze({ left: 0.25, right: 0.75 }); // the head's width is not kept with a video: the middle half
const HOOK_SECONDS = 5; // the opening title of a video from a script stays this long at most; his recording's: title.rule.js
const MOVING = new Set(['stock', 'recording', 'ai']);
const HUNG = new Set(['stamp', 'tag']); // src/media/footage-effects.js: what must keep off his face
const PAGES = new Set(['page', 'wallpage']); // they stand in for the page card of their point

/** The kept words with their place in the video: [{ w, start, end }] in seconds, in the order of the video. */
function keptWords(doc, clock) {
  return doc.words.filter((w) => typeof clock.starts[w.i] === 'number')
    .map((w) => ({ w, start: clock.starts[w.i], end: clock.ends[w.i] })).sort((a, b) => a.start - b.start);
}

/** The video times at which something of his take is left out, so the picture jumps. */
const takeCuts = ({ pieces }) => pieces.slice(1).filter((p, k) => !touches(pieces[k], p)).map((p) => p.at - (p.lead ?? 0) / p.rate);

const sceneOfLine = (pkg) => new Map((pkg?.takePlan?.lines ?? []).map((l) => [l.id, l.sceneId]));

/** The kept words as the planner reads them: { takeId, index, sceneId, start, end }. */
function planWords(doc, kept, pkg) {
  const scenes = sceneOfLine(pkg);
  return kept.map(({ w, start, end }) => ({ takeId: doc.takeId, index: w.i, sceneId: scenes.get(doc.lines[w.line]?.id), start, end }));
}

const range = (from, to) => ({ startFrame: Math.floor(from * FPS + 1e-9), frames: Math.max(1, Math.round((to - from) * FPS)) });

export function punchZooms(sceneStarts, cuts, total) {
  const sorted = (times) => times.map((t) => Math.round(t * 1000) / 1000).sort((a, b) => a - b);
  const [starts, jumped] = [sorted(sceneStarts), sorted(cuts)];
  const first = sorted([...starts, ...jumped]).slice(0, 1);
  const jumps = jumped.reduce((kept, t) => (t - kept.at(-1) >= CUT_SHOT ? [...kept, t] : kept), first);
  const bounds = sorted(starts.reduce((kept, t) => (kept.every((k) => Math.abs(t - k) >= MIN_SHOT) ? [...kept, t] : kept), jumps));
  return bounds.flatMap((from, i) => {
    if (!(i % 2)) return [];
    const to = bounds[i + 1] ?? total;
    const startFrame = Math.ceil(Number(from.toFixed(3)) * FPS - 1e-9);
    return [{ startFrame, frames: Math.floor(Number(to.toFixed(3)) * FPS + 1e-9) + 1 - startFrame, scale: 1 + JUMP_ZOOM }];
  });
}

/**
 * What the video holds besides him: { splits, covers: [{ startFrame, frames, cardOf?, sceneId }], busy, sceneStarts }.
 * A face-first video puts a web page, a clip or a cutaway over the whole picture for its point. `recording`: he can cut all
 * of a point there, and the next one opens the video (src/content/empty-points.js). `coldOpen`: how long the clip that opens it lasts, by the join's plan;
 * undefined: not known yet, so the title counts as there for as long as it can be.
 */
function layoutOf({ recording }, pkg, settings, words, total, coldOpen) {
  const scenes = pkg?.scenes ?? [];
  const layout = pkg?.presenter?.layout ?? settings?.presenter?.cameraLayout ?? 'face';
  const firstAt = new Map();
  for (const w of words) if (!firstAt.has(w.sceneId)) firstAt.set(w.sceneId, w.start);
  const here = scenes.filter((s) => firstAt.has(s.id));
  const opens = scenes[0]?.role === 'hook' ? (recording ? here : scenes)[0] : null;
  const sceneStarts = here.map((s, k) => (k ? firstAt.get(s.id) : 0));
  const out = { splits: [], covers: [], busy: [], sceneStarts };
  if (layout === 'split') return { ...out, splits: [{ startFrame: 0, frames: Math.round(total * FPS) }] };
  here.forEach((scene, k) => {
    const [from, to] = [sceneStarts[k], sceneStarts[k + 1] ?? total];
    const kind = scene.broll?.kind;
    const filled = Boolean(scene.broll?.assetId) && (kind === 'page' || MOVING.has(kind));
    const opening = scene === opens;
    const split = layout === 'mixed' && (scene.layout === 'split' || (MOVING.has(kind) && filled));
    const clip = recording ? coldOpen ?? (mayOpenWithClip(pkg, settings) ? LONGEST_CLIP : 0) : 0;
    if (opening && recording && coldOpen) out.splits.push(range(0, coldOpen));
    if (opening) out.busy.push({ what: 'The opening title', ...range(recording && coldOpen ? coldOpen : from, Math.min(to, recording ? clip + titleSeconds(titleLine(pkg)) : HOOK_SECONDS)) });
    if (split) out.splits.push(range(from, to));
    else if (!opening && (filled || scene.shot === 'cutaway')) out.covers.push({ ...range(from, to), sceneId: scene.id, ...(kind === 'page' && filled ? { cardOf: scene.id } : {}) });
  });
  return out;
}

/** His head where the finished video has it (place.rule.js hisPlace): where the camera aims under a card and what marks and stamps keep off. Null while nobody measured it. */
function headFrom(place) {
  if (!place?.measured) return null;
  const [top, neck] = [place.hairAt / 1920, place.neckAt / 1920];
  const box = (left, a, right, b) => ({ x: Math.round(left * 1080), y: Math.round(a * 1920), w: Math.round((right - left) * 1080), h: Math.round((b - a) * 1920) });
  return {
    crown: { x: 0.5, y: top },
    him: { boxes: [box(HEAD_SIDES.left, top, HEAD_SIDES.right, neck), box(0, neck, 1, 1)] },
  };
}

/** False for a video in the studio or with its depth look: what would go behind him is not on his own wall (render.js). */
function ownRoomOf(pkg) {
  const { mode, background, look } = pkg?.presenter ?? {};
  return !(['camera', 'avatar'].includes(mode) && background === 'studio') && !(mode === 'camera' && look === 'depth');
}

/** src/media/footage-effects.js changesOfPicture: full-screen edges and the take cuts that can be seen. */
function changesOfPicture(cuts, pages, frames) {
  const edges = [...new Set(pages.flatMap((p) => [p.startFrame, p.startFrame + p.frames]))].sort((a, b) => a - b)
    .filter((edge, i, all) => !(all[i + 1] - edge <= 1));
  const seen = cuts.map((t) => Math.round(t * FPS)).filter((cut) => !pages.some((p) => cut >= p.startFrame - 2 && cut < p.startFrame + p.frames + 2));
  return [...new Set([...edges, ...seen])].filter((c) => c > 0 && c < frames).sort((a, b) => a - b);
}

const overlaps = (a, b) => a.startFrame < b.startFrame + b.frames && b.startFrame < a.startFrame + a.frames;

/**
 * { parts, notes, clip, words, map, place }: what the video will draw for `effects` (stored effects of the draft, or with a
 * candidate added). input = { doc, clock, pkg, settings, place (his, in the finished video, and place.stamped: with a stamp in it), pageData (by asset id, fx.page.model.js) }.
 * engine = { planFootage(input, registry), effects } from core/plan.js and core/effects.js.
 */
export function previewPlan(engine, { doc, clock, pkg, settings, place: his = null, pageData = {}, pageFailed, outlines = {} }, effects) {
  const place = (effects.some((e) => e.effect === 'stamp') && his?.stamped) || his;
  const kept = keptWords(doc, clock);
  const words = planWords(doc, kept, pkg);
  const total = clock.end;
  const frames = Math.round(total * FPS);
  const cuts = takeCuts(clock);
  const layout = layoutOf(doc, pkg, settings, words, total, clock.coldOpen);
  const zooms = settings?.presenter?.jumpZoom ? punchZooms(layout.sceneStarts, cuts, total) : [];
  const head = headFrom(place);
  const cutOut = Boolean(settings?.production?.footageHim);
  const unseen = place?.measured === false ? effects.filter((e) => HUNG.has(e.effect)) : []; // as the video: by a guess they could lie on his face
  const printed = printedOn(effects.filter((e) => !unseen.includes(e)), pkg, pageData, pageFailed);
  const run = (replaced, aim) => {
    const pages = layout.covers.filter((c) => !replaced.has(c.cardOf)).map(({ startFrame, frames: long }) => ({ startFrame, frames: long }));
    const clip = { frames, presenter: true, cuts: changesOfPicture(cuts, pages, frames), zooms, pages, splits: layout.splits, soundFrames: [], cutOut, ownRoom: ownRoomOf(pkg),
      ...(head ? { him: head.him } : {}), // what marks and stamps keep off, with the switch on or off
      ...(cutOut ? { outlines } : {}) }; // what goes behind him is laid out from the picture "Play it" found, never a guess
    return { ...engine.planFootage({ clip, words, effects: printed.effects, face: aim, busy: layout.busy }, engine.effects), clip };
  };
  const eyes = { x: 0.5, y: (place?.faceAt ?? CARDS_AT) - EYES_OVER_FACE };
  // as the video: a close-up that brings its own page hides no card
  const onCard = (effect) => PAGES.has(effect.effect) && !ownPage(effect);
  const sceneOf = (part) => printed.effects.find((e) => part.id.split('+').includes(e.id) && onCard(e))?.anchor.sceneId;
  const scenesWithPage = (planned) => new Set(planned.parts.filter((p) => p.inputs.page).map(sceneOf).filter(Boolean));
  let replaced = new Set(printed.effects.filter((e) => onCard(e) && e.page).map((e) => e.anchor.sceneId));
  let planned = run(replaced, eyes);
  let why = [];
  if (scenesWithPage(planned).size !== replaced.size) { // a close-up was refused: its card is a page like before
    why = planned.notes.filter((n) => !n.drawn && PAGES.has(n.effect));
    replaced = scenesWithPage(planned);
    planned = run(replaced, eyes);
  }
  // an insert card above his head: a zoom from his eyes would push his head into it, so it aims from the crown there
  const cards = head ? doc.inserts.flatMap((x) => insertSpans(doc, clock, x)).map((s) => range(s.from, s.to)) : [];
  const fromCrown = cards.length ? run(replaced, head.crown) : null;
  const parts = planned.parts.map((part) => {
    const high = cards.some((c) => overlaps(part, c)) ? fromCrown.parts.find((p) => p.id === part.id) : null;
    const aimed = high ? { ...part, scene: { ...part.scene, camera: high.scene.camera } } : part;
    return part.inputs.page ? { ...aimed, cardOf: sceneOf(part) } : aimed;
  });
  const notes = planned.notes.map((n) => why.find((w) => w.id === n.id) ?? n)
    .map((n) => (!n.drawn && printed.blocked.has(n.id) ? { ...n, message: printed.blocked.get(n.id) } : n))
    .concat(unseen.map((e) => ({ id: e.id, effect: e.effect, drawn: false, message: his.face?.why ?? '' })));
  return { parts, notes, clip: planned.clip, words, map: { outputAt: videoTime(clock), takeAt: takeTime(clock) }, place };
}

/** The kept word nearest to a video frame (for "Use that place"). */
export function wordAtFrame(plan, frame) {
  const t = frame / FPS;
  const away = (w) => Math.max(w.start - t, t - w.end, 0);
  return plan.words.length ? plan.words.reduce((best, w) => (away(w) < away(best) ? w : best)).index : null;
}
