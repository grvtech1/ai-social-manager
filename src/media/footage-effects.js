// What a render does with the effects on his footage (editSettings.effects): what counts for the fingerprint, what the
// engine plans from this video's facts, the parts the host draws, the hard edges beside a whip, and why one is not drawn.
import { jobSignal } from '../core/job-context.js';
import { ENGINE_VERSION, planFootage } from '../footage-fx/index.js';
import { EFFECTS, needsHim } from '../footage-fx/registry.js';
import { SPRING_OVERSHOOT } from '../footage-fx/core/motions.js';
import { effectsOf } from '../content/edit-effects.js';
import { MARKS, PRINTED, markTurn, ownPage, pageOfEffect } from '../../public/v5/features/edit/fx.page.from.js';
import { CARDS_AT, EYES_OVER_FACE } from '../../public/v5/features/edit/place.rule.js';
import { captionClipOf } from '../content/caption-anchor-context.js';
import { placeWords } from '../edit/caption-anchors.js';
import { keptCores } from '../edit/insert-spans.js';
import { savedTranscript } from './transcript.js';
import { notesInTime } from './render-record.js';
import { findPhrase } from './page-text.js';
import { passageWords } from './footage-passage.js';
import { parseJson, sha256 } from '../core/util.js';
import { LOW_MEMORY, renderFootageParts } from './footage-render.js';
import { JUMP_ZOOM, punchBoundaries, punchRanges } from './split.js';
import { probe } from './ffmpeg.js';

const FPS = 30;
const NO_CLOSE_UP = 'The page close-up could not be drawn, so there is no change of picture here.';
const HAIR_GAP = 24; // px at 1080 wide between the top of his hair and a pop-up's text, when a zoom is at its closest
const TOO_LOW = 'A pop-up above your head is too low for this zoom to keep clear of your hair.';
const ZOOMS = new Set(['zoom', 'snap', 'push']);

const PAGES = new Set(['page', 'wallpage']); // they stand in for the page card of their point

/** null unless the switch is on and the video has effects: a video without them keeps the fingerprint it had. */
export function footageState(settings, pkg) {
  const effects = effectsOf(pkg ?? {});
  if (!settings.production.footageEffects || !effects.length) return null;
  // switching on what goes behind him changes only the videos that hold such an effect
  const him = settings.production.footageHim && effects.some((e) => needsHim(e.effect));
  return { v: ENGINE_VERSION, effects: effects.map(({ by: _by, why: _why, ...drawn }) => drawn), ...(him ? { him: true } : {}) };
}

/** A render in which an effect could not be drawn is filed apart, so the next "render" makes it again. */
export const footageFingerprint = (fingerprint, failed) => (failed ? sha256(`${fingerprint}:an effect could not be drawn`) : fingerprint);

/** The frames composeFace shows an overlay on: [first, end). */
export function overlayFrames(o) {
  const first = Math.floor(Number(o.start.toFixed(3)) * FPS + 1e-9);
  const seconds = o.video ? Number((o.end - o.start).toFixed(3)) : o.end - o.start;
  return { first, end: first + Math.max(1, Math.round(seconds * FPS)) };
}

/** The overlays with no slide and no fade on a side that meets one of `changes` (frames on which a whip changes picture). */
export function hardEdges(overlays, changes) {
  return overlays.map((o) => {
    if (o.sequence || o.layer) return o;
    const { first, end } = overlayFrames(o);
    const cutIn = changes.includes(first);
    const cutOut = changes.includes(end);
    if (!cutIn && !cutOut) return o;
    const start = cutIn ? Math.ceil((first * 1000) / FPS + 0.001) / 1000 : o.start;
    const hard = { ...(cutIn ? { in: first } : {}), ...(cutOut ? { out: end } : {}), span: [o.start, o.end] };
    return { ...o, start, end: start + (end - first - 0.25) / FPS, ...(cutIn ? { fadeIn: false } : {}), hard };
  });
}

/** A picture over the whole frame that hides him: a page, a clip, a cutaway. */
const fullScreen = (o) => o.x === 0 && o.y === 0 && !o.layer && !o.sequence && !o.moveId;
const range = (first, end) => ({ startFrame: first, frames: end - first });

/** From his measured outline (silhouette.js): where the camera effects aim, and what marks and stamps must not cover. */
export function faceOf(shape) {
  if (!shape) return null;
  const { headTop, neck, faceX = 0.5 } = shape;
  const head = shape.head ?? { left: 0, right: 1, top: headTop, bottom: neck };
  const box = (left, top, right, bottom) => {
    const [x, y] = [Math.round(left * 1080), Math.round(top * 1920)];
    return { x, y, w: Math.round(right * 1080) - x, h: Math.round(bottom * 1920) - y };
  };
  return {
    eyes: { x: faceX, y: headTop * 0.55 + neck * 0.45 },
    crown: { x: faceX, y: headTop },
    // his head as measured, and everything under his chin: shoulders, hands and the mic
    him: { boxes: [box(head.left, head.top, head.right, head.bottom), box(0, head.bottom, 1, 1)] },
  };
}

const around = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const BLURRED = 'That passage holds something that is blurred on this page, so the close-up is not drawn.';
const UNMARKED = 'Mark the words on the page first.';
// said of an effect that brings its own page (fx.page.from.js)
const PAGE_GONE = 'The web page of this effect cannot be found. Get the page again.';
const NOT_ON_PAGE = 'These words are not on the page. Copy them from the page.';
const NO_WORDS = 'This web page has no words that can be shown.';

/** What the engine needs for one printed effect on a captured page: { page, box } in picture px, or { blocked }. */
function printedPage(effect, spec, assetId, { width, height, meta }, nth, own) {
  const scale = width / (meta.css?.w ?? width);
  const boxOf = ([x, y, w, h]) => ({ x: x * scale, y: y * scale, w: w * scale, h: h * scale });
  const marked = spec?.marks ?? [];
  // `near` is the word tapped on the still: a phrase that is on the page twice is taken there, as the page picture does
  const find = (m) => (m?.text ? findPhrase(meta.words, m.text, { near: Number.isFinite(m.near) ? m.near : null, blocks: meta.blocks ?? null }) : null);
  const hit = find(marked[MARKS.has(effect.effect) ? Math.min(nth, marked.length - 1) : 0]);
  // its own words are not there: nothing else of the page is shown or marked in their place
  if (own && !hit) return { blocked: NOT_ON_PAGE };
  const page = { ref: assetId, width, height };
  if (MARKS.has(effect.effect)) return { page, box: { words: hit ? meta.words.slice(hit.start, hit.end).map((w) => boxOf(w.slice(1, 5))) : [] } };
  // without his mark there is no telling which paragraph to show: the card stays
  if (!hit) return { blocked: UNMARKED };
  const block = meta.words[hit.start][5];
  const hits = marked.map(find).filter((h) => h && meta.words[h.start][5] === block);
  const words = passageWords(meta.words, block, hits).map((w) => boxOf(w.slice(1, 5)));
  const passage = around(words);
  const hidden = [
    ...(meta.pii ?? []),
    ...(spec?.coverFields === false ? [] : (meta.fields ?? []).filter((f) => f[5])),
    ...(spec?.blur ?? []).flatMap((text) => findPhrase(meta.words, text)?.rects ?? []),
  ];
  return hidden.some((h) => meets(passage, boxOf(h))) ? { blocked: BLURRED } : { page, box: { passage, words } };
}

/**
 * The page close-up, the marker line and the circle take their page from the effect itself, else from the point they are on
 * (fx.page.from.js). pageOf(assetId) -> { width, height, meta } of a captured page, or null. Returns { effects,
 * blocked: Map(effect id -> why it gets no page) }.
 */
export function printedOn(effects, pkg, pageOf) {
  const blocked = new Map();
  const printed = effects.map((effect) => {
    if (!PRINTED.has(effect.effect)) return effect;
    const from = pageOfEffect(effect, pkg);
    const page = from ? pageOf(from.assetId) : null;
    if (!page?.meta?.words?.length) {
      if (from?.own) blocked.set(effect.id, page ? NO_WORDS : PAGE_GONE);
      return effect;
    }
    const made = printedPage(effect, from.spec, from.assetId, page, markTurn(effects, effect), from.own);
    if (!made.blocked) return { ...effect, ...made };
    blocked.set(effect.id, made.blocked);
    return effect;
  });
  return { effects: printed, blocked };
}

/** The frames such pictures hold. A still that only carries on from the one before (a page drawn in steps) is the same picture. */
function pagesOf(overlays) {
  return overlays.filter(fullScreen).sort((a, b) => a.start - b.start).reduce((out, o) => {
    const { first, end } = overlayFrames(o);
    const last = out.at(-1);
    const carriesOn = last && !o.video && !o.slide && !o.fadeIn && first - (last.startFrame + last.frames) <= 1;
    return carriesOn ? [...out.slice(0, -1), range(last.startFrame, end)] : [...out, range(first, end)];
  }, []);
}

const HUNG = new Set(['stamp', 'tag']); // printed things that must keep off his face
const UNSEEN = 'Your face could not be measured in this video, so this is left out: it could have covered you.';

/** What no effect may cover: the opening title or hook line (`hook`), and anything standing behind him. */
export function busyOf(overlays, hook) {
  const spans = (what, list) => list.map(overlayFrames).map(({ first, end }) => ({ what, ...range(first, end) }));
  return [...spans('The opening title', hook), ...spans('Something behind you', overlays.filter((o) => o.layer === 'behind' && !hook.includes(o)))];
}

// the app's lower captions and the platform's own button column: always there, for a stamp or a mark
const STATIC_ZONES = [{ name: 'captions', x: 0, y: 1230, w: 1080, h: 490 }, { name: 'buttons', x: 930, y: 700, w: 150, h: 1000 }];

/** What is on screen, for the engine to keep off: an overlay that says what it `covers` counts while it is up. */
export function zonesOf(overlays) {
  const up = overlays.filter((o) => o.covers && o.layer !== 'behind').map((o) => {
    const { first, end } = overlayFrames(o);
    return { name: 'popups', ...o.covers, ...range(first, end) };
  });
  return [...STATIC_ZONES, ...up];
}

/** The seconds during which a drawn stamp or number tag is up: a caption does not take the upper band then. */
export function stampSpans(state) {
  const lost = new Set((state?.notes ?? []).filter((n) => n.drawn === false).map((n) => n.id));
  return (state?.parts ?? []).filter((p) => (p.scene?.stamps || p.scene?.tags) && !p.id.split('+').every((id) => lost.has(id)))
    .map((p) => ({ start: p.startFrame / FPS, end: (p.startFrame + p.frames) / FPS }));
}

/** Pop-ups, cards and name tags that start above the top of his head: a zoom from his eyes would push his head into them. */
const aboveHead = (overlays, headTop) => overlays.filter((o) => !fullScreen(o) && o.layer !== 'behind' && o.y < headTop * 1920);
const during = (part, spans) => spans.some(({ first, end }) => part.startFrame < end && first < part.startFrame + part.frames);

/**
 * A zoom's camera layer, its focus moved so that at its closest the top of his hair (`top`, px) stays HAIR_GAP under
 * `bottom` (px), where the text above him ends. { layer, short }: short = even the best focus does not clear it.
 */
function clearOfHair(layer, top, bottom) {
  const spring = layer.rise.motion === 'springy' ? SPRING_OVERSHOOT * (layer.peak - 1) : 0;
  const scale = layer.peak + spring + Math.max(0, layer.drift.perFrame) * (layer.fall.at - layer.drift.at);
  if (scale <= 1.0001) return { layer, short: false };
  // his hair lands at focus + scale * (top - focus): solved for the lowest focus that leaves the gap
  const most = (scale * top - bottom - HAIR_GAP) / (scale - 1) / 1920;
  if (layer.focus[1] <= most) return { layer, short: false };
  return { layer: { ...layer, focus: [layer.focus[0], Math.max(0, most)] }, short: most < 0 };
}

/** The parts with every zoom kept clear of the pop-up text above him, and a note for one that cannot be. */
function keptClear(parts, popups, top, effects) {
  const low = [];
  const cleared = parts.map((part) => {
    const bottoms = popups.filter((o) => Number.isFinite(o.bottom) && during(part, [overlayFrames(o)])).map((o) => o.bottom);
    if (!bottoms.length || !part.scene?.camera?.length) return part;
    const made = part.scene.camera.map((layer) => clearOfHair(layer, top, Math.max(...bottoms)));
    if (made.some((m) => m.short)) low.push(effects.find((e) => ZOOMS.has(e.effect) && part.id.split('+').includes(e.id)));
    return { ...part, scene: { ...part.scene, camera: made.map((m) => m.layer) } };
  });
  return { parts: cleared, notes: low.filter(Boolean).map((e) => ({ id: e.id, effect: e.effect, drawn: true, message: TOO_LOW })) };
}

/**
 * The frames on which the picture changes: where a full-screen picture arrives or leaves, and the take cuts he can see (one
 * under such a picture, or a frame or two from its edge, is not a change of its own).
 */
export function changesOfPicture(takeCuts, pages, frames) {
  const edges = [...new Set(pages.flatMap((p) => [p.startFrame, p.startFrame + p.frames]))].sort((a, b) => a - b)
    .filter((edge, i, all) => !(all[i + 1] - edge <= 1));
  const seen = takeCuts.map((t) => Math.round(t * FPS))
    .filter((cut) => !pages.some((p) => cut >= p.startFrame - 2 && cut < p.startFrame + p.frames + 2));
  return [...new Set([...edges, ...seen])].filter((c) => c > 0 && c < frames).sort((a, b) => a - b);
}

/** His words as this video plays them; none for a clip without line geometry, or one whose pauses this render cut again. */
export function wordsOnVideo(db, contentId, asset, tightened) {
  const clip = !tightened && asset ? captionClipOf(asset) : null;
  if (!clip) return [];
  const takeIds = [...new Set(clip.segments.map((s) => s.takeId))];
  const wordsByTake = Object.fromEntries(takeIds.map((id) => {
    const row = db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", id, contentId);
    return [id, (row && savedTranscript(row)?.words) || []];
  }));
  // a clip joined before keptCores counted a word whose middle was cut: the rule is asked again here
  const cores = keptCores(clip.segments, wordsByTake, clip.shifts);
  const segments = clip.segments.map((s, k) => (cores[k].wordsOut > cores[k].wordsIn ? { ...s, ...cores[k] } : s));
  return placeWords({ ...clip, segments }, wordsByTake);
}

/** What stands on the picture or on his wall, and does not only move the camera or change the picture. */
const PLACED = new Set(['stamp', 'tag', 'marker', 'circle', 'page', 'wallpage', 'wallword']);
const EARLY = 0.5; // s: a page may begin on a change of picture a little before its words

/** The seconds in which something he placed himself stands ([[from, to]]; words: wordsOnVideo): no pop-up of the app is up then (beats.js standingBeats). */
export function placedSpans(words, effects) {
  return effects.filter((e) => PLACED.has(e.effect)).flatMap(({ effect, anchor, params }) => {
    const said = words.filter((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord);
    if (!said.length) return [];
    const { least = 0, tail = 0 } = EFFECTS[effect].recipe.tracks[0];
    const from = said[0].start;
    return [[from - EARLY, Math.max(said.at(-1).end + tail / FPS, from + least / FPS, from + (Number(params?.hold) || 0))]];
  });
}

/** placedSpans() of this video; none when its words cannot be placed (planRenderFootage meets the same fault and says so): an effect never stops a video. */
export function hisSpans({ db, contentId, pkg, asset, tightened }) {
  try {
    return placedSpans(wordsOnVideo(db, contentId, asset, tightened), effectsOf(pkg));
  } catch {
    return [];
  }
}

/** In a section preview an effect outside the section is simply not there: no "its words were cut". */
const inSection = (effects, pkg, words) => effects.filter(({ anchor }) => pkg.scenes.some((s) => s.id === anchor.sceneId)
  && words.some((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord));

// a close-up of its point's page takes the place of the point's card; one that brings its own page hides no card
const onCard = (effect) => PAGES.has(effect.effect) && !ownPage(effect);
const sceneOfPart = (part, effects) => effects.find((e) => part.id.split('+').includes(e.id) && onCard(e))?.anchor.sceneId;

/**
 * planFootage on this video's overlays, takes and his measured outline. `clip` without pages, cuts, sounds and him; `overlays`
 * as composeFace gets them, a page card marked `cardOf: sceneId`; soundsOf(overlays) -> the seconds their sounds start. A card that a close-up replaces is no page here.
 * `measured`: whether his head is measured in his takes (place.rule.js). Returns { parts, notes, replaced: [sceneId] }.
 */
export function planOn({ words, effects, clip, busy = [], overlays = [], takeCuts = [], shape = null, faceAt = CARDS_AT, soundsOf = () => [], cutOut = false, measured = true }) {
  const face = faceOf(shape);
  // without a measured face a stamp or a number tag would hang by a guess, maybe across it: it is left out, as the player does (fx.plan.model.js)
  const unseen = face && measured ? [] : effects.filter((e) => HUNG.has(e.effect));
  const wanted = effects.filter((e) => !unseen.includes(e));
  const run = (replaced, aim) => {
    const shown = overlays.filter((o) => !replaced.has(o.cardOf));
    const pages = pagesOf(shown);
    const soundFrames = soundsOf(shown).map((t) => Math.round(t * FPS));
    const facts = { ...clip, pages, soundFrames, zones: zonesOf(shown), cuts: changesOfPicture(takeCuts, pages, clip.frames), cutOut, ...(face ? { him: face.him } : {}) };
    return planFootage({ clip: facts, words, effects: wanted, face: aim, busy });
  };
  const eyes = face?.eyes ?? { x: 0.5, y: faceAt - EYES_OVER_FACE };
  const scenesWithPage = (planned) => new Set(planned.parts.filter((p) => p.inputs.page).map((p) => sceneOfPart(p, effects)).filter(Boolean));
  let replaced = new Set(effects.filter((e) => onCard(e) && e.page).map((e) => e.anchor.sceneId));
  let planned = run(replaced, eyes);
  let why = [];
  if (scenesWithPage(planned).size !== replaced.size) { // a close-up was refused: its card is a page like before
    why = planned.notes.filter((n) => !n.drawn && PAGES.has(n.effect)); // the reason before the card stood in its way
    replaced = scenesWithPage(planned);
    planned = run(replaced, eyes);
  }
  const popups = face ? aboveHead(overlays, shape.headTop) : [];
  const fromCrown = popups.length ? run(replaced, face.crown) : null;
  const parts = planned.parts.map((part) => {
    const high = during(part, popups.map(overlayFrames)) ? fromCrown.parts.find((p) => p.id === part.id) : null;
    const aimed = high ? { ...part, scene: { ...part.scene, camera: high.scene.camera } } : part;
    return part.inputs.page ? { ...aimed, cardOf: sceneOfPart(part, effects) } : aimed;
  });
  const clear = face ? keptClear(parts, popups, face.him.boxes[0].y, effects) : { parts, notes: [] };
  const notes = [...planned.notes.map((n) => why.find((w) => w.id === n.id) ?? n), ...clear.notes, ...unseen.map((e) => ({ id: e.id, effect: e.effect, drawn: false, message: UNSEEN }))];
  return { parts: clear.parts, notes, replaced: [...replaced] };
}

/** The overlays without the page cards that a drawn close-up replaced; the same list when none was. */
export const shownOverlays = (overlays, state) => (state?.cards?.length ? overlays.filter((o) => !state.cards.includes(o.cardOf)) : overlays);

/** width, height and meta of the captured pages these effects stand on, and their files. A file that is gone is left out. */
async function pagesFor(db, pkg, effects) {
  const wanted = effects.filter((e) => PRINTED.has(e.effect)).map((e) => pageOfEffect(e, pkg)).filter(Boolean);
  const ofPoints = new Set(wanted.filter((w) => !w.own).map((w) => w.assetId));
  const found = await Promise.all([...new Set(wanted.map((w) => w.assetId))].map(async (id) => {
    const row = db.get('SELECT path, meta_json, kind FROM assets WHERE id = ?', id);
    // a page an effect names must be a captured page, not another file of the app
    if (!row || (!ofPoints.has(id) && row.kind !== 'page_still')) return null;
    const stream = await probe(row.path).then((p) => p.streams.find((s) => s.codec_type === 'video'), () => null);
    return stream ? [id, { file: row.path, width: stream.width, height: stream.height, meta: parseJson(row.meta_json, null) }] : null;
  }));
  return Object.fromEntries(found.filter(Boolean));
}

/**
 * The captured pages that drawn effects brought with them, as asset rows: they are in the video, so its list of files
 * names them and the privacy check asks for his look. `listed`: the files that list holds already.
 */
export function ownPagesShown(db, state, pkg, listed) {
  const own = new Set(effectsOf(pkg).map((e) => ownPage(e)?.assetId).filter(Boolean));
  const lost = new Set((state?.notes ?? []).filter((n) => n.drawn === false).map((n) => n.id));
  const shown = (state?.parts ?? []).filter((p) => p.inputs?.page && !p.id.split('+').every((id) => lost.has(id))).map((p) => p.inputs.page.ref);
  return [...new Set(shown)].filter((id) => own.has(id) && !listed.some((a) => a.assetId === id))
    .map((id) => db.get('SELECT * FROM assets WHERE id = ?', id)).filter(Boolean);
}

const zoomsOf = ({ sceneStarts, cutTimes, total }) => punchRanges(punchBoundaries(sceneStarts, cutTimes), total).map(([a, b]) => (
  { ...range(Math.ceil(Number(a.toFixed(3)) * FPS - 1e-9), Math.floor(Number(b.toFixed(3)) * FPS + 1e-9) + 1), scale: 1 + JUMP_ZOOM }
));

/**
 * What the engine makes of this video's effects. `video`: { total, presenter?, overlays, windows, takeCuts, punch?, busy,
 * soundsOf, shape, split }. Without `presenter` (the finished presenter.mp4) no part is planned, only the reasons.
 * Returns { parts, notes, changes, sounds: [], under: [], over: [], failed: false }.
 */
const NOT_PLANNED = 'The effects could not be prepared for this video, so it was made without them.';
const NOT_COMPOSED = 'The video could not be put together with this effect, so it was left out.';

/** `state` with nothing of its effects left in the video; `message` on each of them. */
function withoutEffects(state, message) {
  const notes = state.parts.flatMap((p) => p.id.split('+')).map((id) => ({ id, drawn: false, message }));
  return { ...state, parts: [], under: [], over: [], cards: [], changes: [], sounds: [], failed: true, notes: [...state.notes.filter((n) => !notes.some((l) => l.id === n.id)), ...notes] };
}

/** planned() for this video, or the video without its effects: an effect never stops a video. */
export async function planRenderFootage(job) {
  try {
    return await planned(job);
  } catch (err) {
    if (jobSignal()?.aborted) throw err; // a cancelled job ends here
    job.log?.(`footage effects: ${String(err.message).slice(0, 200)}`, null, 'warn');
    const all = effectsOf(job.pkg).map((e) => ({ id: e.id }));
    return withoutEffects({ parts: all, notes: [], pageFiles: {} }, NOT_PLANNED);
  }
}

/**
 * compose(state) puts the picture together. When it fails with something of the effects in it, it is tried once more
 * without them. Returns the state the picture was made with.
 */
export async function composeOrWithout(state, compose, log) {
  try {
    await compose(state);
    return state;
  } catch (err) {
    if (jobSignal()?.aborted || !(state?.under.length || state?.over.length || state?.changes.length || state?.cards.length)) throw err;
    log(`footage effects: the video is put together again without them (${String(err.message).slice(0, 200)})`, null, 'warn');
    const plain = withoutEffects(state, NOT_COMPOSED);
    await compose(plain);
    return plain;
  }
}

/**
 * The parts over the changes of picture, drawn from the composed video (draw(state)). One that fails leaves its cut
 * without hard edges again: the picture is put together once more (compose(state)). Returns the new state.
 */
export async function drawOver(state, draw, compose) {
  const made = await draw(state);
  return made.changes.length < state.changes.length ? compose(made) : made;
}

const NOT_LAID = 'This could not be laid into the video, so the video was finished without it.';

/**
 * mux(state) is the last pass. When it fails with parts over the changes of picture in it, the picture is composed
 * again without their hard edges and the pass runs once more without them. Returns { state, result }.
 */
export async function muxOrWithout(state, mux, compose, log) {
  try {
    return { state, result: await mux(state) };
  } catch (err) {
    if (jobSignal()?.aborted || !state?.over.length) throw err;
    log(`footage effects: the video is finished without the effects over its changes of picture (${String(err.message).slice(0, 200)})`, null, 'warn');
    const lost = state.parts.filter((p) => p.hook === 'over');
    const sounds = new Set(lost.flatMap((p) => p.sounds));
    const ids = lost.flatMap((p) => p.id.split('+'));
    const plain = await compose({
      ...state, parts: state.parts.filter((p) => p.hook !== 'over'), over: [], changes: [], failed: true,
      sounds: state.sounds.filter((s) => !sounds.has(s)),
      notes: [...state.notes.filter((n) => !ids.includes(n.id)), ...ids.map((id) => ({ id, drawn: false, message: NOT_LAID }))],
    });
    return { state: plain, result: await mux(plain) };
  }
}

async function planned({ db, contentId, pkg, asset, tightened = null, isRange = false, video }) {
  const { total, presenter = null, overlays = [], windows = [], takeCuts = [], punch = null, busy = [], soundsOf, shape = null, faceAt, split = false, cutOut = false, measured = true } = video;
  const all = Math.ceil(total * FPS - 1e-6);
  const encoded = presenter ? Number((await probe(presenter)).streams.find((s) => s.codec_type === 'video')?.nb_frames) : 0;
  const frames = encoded > 0 ? Math.min(all, encoded) : all;
  const words = wordsOnVideo(db, contentId, asset, tightened);
  const wanted = isRange ? inSection(effectsOf(pkg), pkg, words) : effectsOf(pkg);
  const captured = await pagesFor(db, pkg, wanted);
  const { effects, blocked } = printedOn(wanted, pkg, (id) => captured[id] ?? null);
  const clip = {
    frames,
    presenter: Boolean(presenter) || split,
    zooms: punch ? zoomsOf(punch) : [],
    splits: split ? [range(0, frames)] : windows.map(([from, to]) => range(Math.floor(from * FPS), Math.ceil(to * FPS))),
  };
  const planned = planOn({ words, effects, clip, busy, overlays, takeCuts, shape, faceAt, soundsOf, cutOut, measured });
  const parts = presenter ? planned.parts : [];
  const notes = planned.notes.map((n) => (blocked.has(n.id) && !n.drawn ? { ...n, message: blocked.get(n.id) } : n));
  const changes = parts.filter((p) => p.hook === 'over').map((p) => p.inputs.b.first);
  const pageFiles = Object.fromEntries(Object.entries(captured).map(([id, page]) => [id, page.file]));
  return { parts, notes, changes, pageFiles, zooms: clip.zooms, cards: [], sounds: [], under: [], over: [], failed: false };
}

/**
 * The parts of one hook ('under' | 'over') drawn from `files` into `dir`. A part that could not be drawn leaves plain
 * footage, a reason on each of its effects and `failed`. Returns a new state.
 */
export async function drawFootage(state, hook, files, { dir, log, draw = renderFootageParts, stage = null }) {
  const parts = state.parts.filter((p) => p.hook === hook);
  if (!parts.length) return state;
  const started = Date.now();
  // the memory was already waited for once in this render
  const results = state.lowMemory ? parts.map(() => ({ failed: LOW_MEMORY, lowMemory: true }))
    : await draw({ parts, files: { ...files, pages: state.pageFiles ?? {} }, dir, log, stage });
  const done = parts.map((part, i) => ({ part, result: results[i] }));
  const drawn = done.filter((d) => !d.result.failed);
  const lost = done.filter((d) => d.result.failed);
  const partly = drawn.filter((d) => d.result.without); // drawn without what goes behind him
  // a failed part over a change of picture: that change keeps its own slide or fade
  const soft = hook === 'over' ? lost.map(({ part }) => part.inputs.b.first) : [];
  const edges = [...lost, ...partly].filter(({ part }) => part.cardOf).flatMap(({ part }) => [part.startFrame, part.startFrame + part.frames]);
  const orphaned = state.parts.filter((p) => p.hook === 'over' && edges.includes(p.inputs?.b?.first));
  const ids = [...lost, ...orphaned.map((part) => ({ part, result: { failed: NO_CLOSE_UP } }))]
    .flatMap(({ part, result }) => part.id.split('+').map((id) => ({ id, message: result.failed })))
    .concat(partly.map((d) => d.result.without));
  log(`footage effects: ${drawn.length} of ${parts.length} part(s) ${hook === 'under' ? 'on your picture' : 'over the change of picture'} drawn in ${Math.round((Date.now() - started) / 1000)}s${drawn.some((d) => d.result.software) ? ' (without the graphics chip)' : ''}`);
  return {
    ...state,
    parts: state.parts.filter((p) => !orphaned.includes(p)),
    changes: (state.changes ?? []).filter((c) => !soft.includes(c) && !orphaned.some((p) => p.inputs.b.first === c)),
    cards: [...(state.cards ?? []), ...drawn.filter((d) => d.part.cardOf && !d.result.without).map((d) => d.part.cardOf)],
    [hook]: drawn.map(({ part, result }) => ({ file: result.file, startFrame: part.startFrame, frames: part.frames })),
    sounds: [...state.sounds, ...drawn.flatMap((d) => d.result.sounds ?? d.part.sounds)],
    notes: [...state.notes.filter((n) => !ids.some((l) => l.id === n.id)), ...ids.map((l) => ({ ...l, drawn: false }))],
    failed: state.failed || lost.length > 0 || partly.length > 0,
    lowMemory: state.lowMemory || results.some((r) => r.lowMemory),
  };
}

/** The notes as the render files them, each with its effect's kind, and one warning line per effect that is left out. */
export function footageNotes(state, pkg, log) {
  const kinds = new Map(effectsOf(pkg).map((e) => [e.id, e.effect]));
  const notes = state.notes.map((n) => ({ id: n.id, effect: kinds.get(n.id), drawn: n.drawn, message: n.message }));
  for (const n of notes.filter((x) => !x.drawn)) log(`effect not drawn (${n.effect}): ${n.message}`, null, 'warn');
  return notes;
}

/** The same with the second of each (render-record.js), as they are when his words cannot be placed: a note never stops a video. */
export function timedNotes(notes, { db, contentId, pkg, asset, tightened }) {
  try {
    return notesInTime(notes, effectsOf(pkg), wordsOnVideo(db, contentId, asset, tightened));
  } catch {
    return notes;
  }
}

/** `times` without the sounds of the page cards a close-up replaced. cardSounds: [{ sceneId, times }], replaced: scene ids. */
export function withoutCardSounds(times, cardSounds, replaced) {
  const gone = new Set(cardSounds.filter((c) => replaced?.includes(c.sceneId)).flatMap((c) => c.times));
  return times.filter((t) => !gone.has(t));
}

/** When the sounds of the drawn effects start, in seconds: { whooshes, softHits: [{ level, times }] }, a hit at each loudness. */
export function footageSoundTimes(state) {
  const of = (cue) => state.sounds.filter((s) => s.cue === cue);
  const seconds = (list) => list.map((s) => s.frame / FPS);
  const hits = of('soft-hit');
  const softHits = [...new Set(hits.map((s) => s.level ?? 1))].map((level) => ({ level, times: seconds(hits.filter((s) => (s.level ?? 1) === level)) }));
  return { whooshes: seconds(of('whoosh')), softHits };
}
