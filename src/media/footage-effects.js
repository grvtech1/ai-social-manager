// What a render does with the effects on his footage (editSettings.effects): what counts for the fingerprint, what the
// engine plans from this video's facts, the parts the host draws, the hard edges beside a whip, and why one is not drawn.
import { sha256 } from '../core/util.js';
import { ENGINE_VERSION, planFootage } from '../footage-fx/index.js';
import { effectsOf } from '../content/edit-effects.js';
import { captionClipOf } from '../content/caption-anchor-context.js';
import { placeWords } from '../edit/caption-anchors.js';
import { savedTranscript } from './transcript.js';
import { renderFootageParts } from './footage-render.js';
import { JUMP_ZOOM, punchBoundaries, punchRanges } from './split.js';
import { probe } from './ffmpeg.js';

const FPS = 30;
const EYES_BY_DEFAULT = 0.51; // a little above the face's middle (slides.js FACE_FULL_AT)

/** null unless the switch is on and the video has effects: a video without them keeps the fingerprint it had. */
export function footageState(settings, pkg) {
  const effects = effectsOf(pkg ?? {});
  if (!settings.production.footageEffects || !effects.length) return null;
  return { v: ENGINE_VERSION, effects: effects.map(({ by: _by, why: _why, ...drawn }) => drawn) };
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

/** The frames such pictures hold. A still that only carries on from the one before (a page drawn in steps) is the same picture. */
function pagesOf(overlays) {
  return overlays.filter(fullScreen).sort((a, b) => a.start - b.start).reduce((out, o) => {
    const { first, end } = overlayFrames(o);
    const last = out.at(-1);
    const carriesOn = last && !o.video && !o.slide && !o.fadeIn && first - (last.startFrame + last.frames) <= 1;
    return carriesOn ? [...out.slice(0, -1), range(last.startFrame, end)] : [...out, range(first, end)];
  }, []);
}

/** What no effect may cover: the opening title or hook line (`hook`), and anything standing behind him. */
export function busyOf(overlays, hook) {
  const spans = (what, list) => list.map(overlayFrames).map(({ first, end }) => ({ what, ...range(first, end) }));
  return [...spans('The opening title', hook), ...spans('Something behind you', overlays.filter((o) => o.layer === 'behind' && !hook.includes(o)))];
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
  return placeWords(clip, Object.fromEntries(takeIds.map((id) => {
    const row = db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", id, contentId);
    return [id, (row && savedTranscript(row)?.words) || []];
  })));
}

/** In a section preview an effect outside the section is simply not there: no "its words were cut". */
const inSection = (effects, pkg, words) => effects.filter(({ anchor }) => pkg.scenes.some((s) => s.id === anchor.sceneId)
  && words.some((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord));

const zoomsOf = ({ sceneStarts, cutTimes, total }) => punchRanges(punchBoundaries(sceneStarts, cutTimes), total).map(([a, b]) => (
  { ...range(Math.ceil(Number(a.toFixed(3)) * FPS - 1e-9), Math.floor(Number(b.toFixed(3)) * FPS + 1e-9) + 1), scale: 1 + JUMP_ZOOM }
));

/**
 * What the engine makes of this video's effects. `video`: { total, presenter?, overlays, windows, takeCuts, punch?, busy,
 * sounds, shape, split }. Without `presenter` (the finished presenter.mp4) no part is planned, only the reasons.
 * Returns { parts, notes, changes, sounds: [], under: [], over: [], failed: false }.
 */
export async function planRenderFootage({ db, contentId, pkg, asset, tightened = null, isRange = false, video }) {
  const { total, presenter = null, overlays = [], windows = [], takeCuts = [], punch = null, busy = [], sounds = [], shape = null, split = false } = video;
  const all = Math.ceil(total * FPS - 1e-6);
  const encoded = presenter ? Number((await probe(presenter)).streams.find((s) => s.codec_type === 'video')?.nb_frames) : 0;
  const frames = encoded > 0 ? Math.min(all, encoded) : all;
  const words = wordsOnVideo(db, contentId, asset, tightened);
  const effects = isRange ? inSection(effectsOf(pkg), pkg, words) : effectsOf(pkg);
  const pages = pagesOf(overlays);
  const eyes = shape ? shape.headTop * 0.55 + shape.neck * 0.45 : EYES_BY_DEFAULT;
  const clip = {
    frames,
    presenter: Boolean(presenter) || split,
    cuts: changesOfPicture(takeCuts, pages, frames),
    zooms: punch ? zoomsOf(punch) : [],
    pages,
    splits: split ? [range(0, frames)] : windows.map(([a, b]) => range(Math.floor(a * FPS), Math.ceil(b * FPS))),
    soundFrames: sounds.map((t) => Math.round(t * FPS)),
  };
  const planned = planFootage({ clip, words, effects, face: { x: 0.5, y: eyes }, busy });
  const parts = presenter ? planned.parts : [];
  return { parts, notes: planned.notes, changes: parts.filter((p) => p.hook === 'over').map((p) => p.inputs.b.first), sounds: [], under: [], over: [], failed: false };
}

/**
 * The parts of one hook ('under' | 'over') drawn from `files` into `dir`. A part that could not be drawn leaves plain
 * footage, a reason on each of its effects and `failed`. Returns a new state.
 */
export async function drawFootage(state, hook, files, { dir, log, draw = renderFootageParts }) {
  const parts = state.parts.filter((p) => p.hook === hook);
  if (!parts.length) return state;
  const started = Date.now();
  const results = await draw({ parts, files, dir, log });
  const done = parts.map((part, i) => ({ part, result: results[i] }));
  const drawn = done.filter((d) => !d.result.failed);
  const lost = done.filter((d) => d.result.failed);
  const ids = lost.flatMap(({ part, result }) => part.id.split('+').map((id) => ({ id, message: result.failed })));
  log(`footage effects: ${drawn.length} of ${parts.length} part(s) ${hook === 'under' ? 'on your picture' : 'over the change of picture'} drawn in ${Math.round((Date.now() - started) / 1000)}s${drawn.some((d) => d.result.software) ? ' (without the graphics chip)' : ''}`);
  return {
    ...state,
    [hook]: drawn.map(({ part, result }) => ({ file: result.file, startFrame: part.startFrame, frames: part.frames })),
    sounds: [...state.sounds, ...drawn.flatMap((d) => d.part.sounds)],
    notes: [...state.notes.filter((n) => !ids.some((l) => l.id === n.id)), ...ids.map((l) => ({ ...l, drawn: false }))],
    failed: state.failed || lost.length > 0,
  };
}

/** The notes as the render files them, each with its effect's kind, and one warning line per effect that is left out. */
export function footageNotes(state, pkg, log) {
  const kinds = new Map(effectsOf(pkg).map((e) => [e.id, e.effect]));
  const notes = state.notes.map((n) => ({ id: n.id, effect: kinds.get(n.id), drawn: n.drawn, message: n.message }));
  for (const n of notes.filter((x) => !x.drawn)) log(`effect not drawn (${n.effect}): ${n.message}`, null, 'warn');
  return notes;
}

/** When the sounds of the drawn effects start, in seconds: { whooshes, hits }. */
export function footageSoundTimes(state) {
  const times = (cue) => state.sounds.filter((s) => s.cue === cue).map((s) => s.frame / FPS);
  return { whooshes: times('whoosh'), hits: times('soft-hit') };
}
