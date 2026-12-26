// Words, effects and the facts of the video -> parts, sounds and notes. Pure: it runs in Node (the render) and in the
// browser (the live preview) alike. Effects of one hook that are on screen together become one part with one scene.
import { zoomOf } from '../blocks/camera.js';
import { onSheet } from './compile-paper.js';
import { compileEffect } from './compile.js';
import { readEffect } from './controls.js';
import { holds, overlaps, stressFrame, wordFrames } from './frames.js';
import { HOLD, POSES, ringOf } from '../blocks/circle.js';
import { markSegments } from './marks.js';
import { ONE_BEHIND, cannotShare } from './places.js';
import { GRAIN, PICK_AGAIN, WORDS_CUT, noPlace, oneSoundAtATime, refusal, warnings, zoomRoom } from './rules.js';

const FACE = Object.freeze({ x: 0.5, y: 0.4 }); // where his eyes are, as fractions of the picture
const SWITCHED_OFF = 'Effects that put things behind you are switched off, so this is left out.';
// the sentence the video gives for a studio or a softened room (media/cutout/him.js), said before the video is made
const OTHER_ROOM = 'This effect needs your own wall in the picture. Choose the plain background for this video and make it again.';
// nobody there: what goes behind him is laid out before the Edit screen has his outline
const NOBODY = Object.freeze([Object.freeze({ x: 540, y: 1920, w: 0, h: 0 }), Object.freeze({ x: 540, y: 1920, w: 0, h: 0 })]);
const TOO_MUCH = 'Together these zoom more than the limit, so the zoom is held at the limit.';
const NO_PAGE = 'The marker is on a page: add the Page close-up on these words.';
const NOT_THERE = 'A marked word is not in the passage on the page.';
const COVERED = 'The page close-up covers the picture here.';
const TOO_LATE = 'This word is said too late on the page for its mark to be drawn.';
const READ = 12; // frames a finished mark can still be read before the page goes
const CIRCLE_DRAW = POSES.length * HOLD;
// the least room where the page cannot wait longer: a whole loop and a moment; a line is hurried, but not into a flash
const LEAST_ROOM = { circle: CIRCLE_DRAW + 6, line: 15 };
const COLOURS = Object.freeze({ red: '#C0342B', navy: '#1F2A5C', yellow: '#FFD23F', white: '#F4F1E8' });

/** His brand's ink colours over the defaults; anything that is not #RRGGBB keeps the default. */
const inks = (given) => Object.fromEntries(Object.entries(COLOURS).map(([name, hex]) => [name, /^#[0-9a-f]{6}$/i.test(given?.[name] ?? '') ? given[name] : hex]));

/** The frames the effect's words cover in this video, or null when none of them is played in its point. */
function spanOf(anchor, words) {
  const mine = words.filter((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord)
    .sort((a, b) => a.start - b.start);
  if (!mine.length) return null;
  const frames = mine.map(wordFrames);
  return { start: frames[0].start, end: Math.max(...frames.map((f) => f.end)), stress: stressFrame(mine[0]), words: frames };
}

const isBig = ({ big }, params) => (typeof big === 'boolean' ? big : !Object.entries(big.unless).every(([name, value]) => params[name] === value));

/** One effect alone: { drawn } or { refuse, nearestCut? }. */
function planOne(effect, { clip, words, face, around, effects, holdTo }) {
  const { def, params, refuse } = readEffect(effect, effects);
  if (refuse) return { refuse };
  const { recipe } = def;
  if (!clip.presenter) return { refuse: 'This video has no presenter picture, so the effect is not drawn.' };
  if (recipe.needs.includes('him') && !clip.cutOut) return { refuse: SWITCHED_OFF };
  if (recipe.needs.includes('him') && clip.ownRoom === false) return { refuse: OTHER_ROOM };
  if (!words.length) return { refuse: 'This clip has no word timing, so the effect is not drawn.' };
  // after a retake the stored word numbers can name other words of the new take: they are not looked up at all
  if (effect.anchor.why === PICK_AGAIN) return { refuse: PICK_AGAIN };
  const span = spanOf(effect.anchor, words);
  if (!span) return { refuse: WORDS_CUT };
  const blocked = noPlace(recipe.hook, span.start, clip);
  if (blocked) return { refuse: blocked };
  const key = `${effect.id}|${effect.anchor.takeId}|${effect.anchor.firstWord}`;
  const made = compileEffect(recipe, params, { span, clip, face, key, given: { page: effect.page, box: effect.box, around, until: holdTo?.[effect.id], outline: clip.outlines && (clip.outlines[effect.id] ?? NOBODY) } });
  if (made.refuse) return made;
  return { drawn: { ...made, id: effect.id, effect: effect.effect, hook: recipe.hook, big: isBig(recipe, params) } };
}

const end = (item) => item.startFrame + item.frames;

/** Effects in time order -> groups that share a part: only 'under' effects merge, when they are on screen together. */
const isBehind = (item) => item.tracks.some((t) => t.place === 'wall' || t.place === 'print');

/** A part carries one wall or print: of those that a chain of other effects joins into one, only the first stays. */
function oneInAPart(drawn) {
  const extra = new Set(grouped(drawn).flatMap((group) => group.filter(isBehind).slice(1)));
  return { drawn: drawn.filter((item) => !extra.has(item)), notes: [...extra].map((item) => noteOf(item, false, ONE_BEHIND)) };
}

const grouped = (drawn) => drawn.reduce((groups, item) => {
  const last = groups.findLast((g) => g[0].hook === item.hook);
  if (item.hook === 'under' && last && item.startFrame < Math.max(...last.map(end))) return groups.map((g) => (g === last ? [...g, item] : g));
  return [...groups, [item]];
}, []);

const shifted = (move, by) => ({ ...move, at: move.at - by });

const AROUND_IT = 40; // px of shadow, tape and swing round what lies on his wall

/** Where the word or the sheet lies, in px of his picture: the cut-out is checked there. */
function placeOfIt({ sheet, letters }) {
  const spots = sheet ? [sheet] : letters;
  const left = Math.max(0, Math.min(...spots.map((s) => s.x)) - AROUND_IT);
  const top = Math.max(0, Math.min(...spots.map((s) => s.y)) - AROUND_IT);
  const right = Math.min(1080, Math.max(...spots.map((s) => s.x + s.w)) + AROUND_IT);
  const bottom = Math.min(1920, Math.max(...spots.map((s) => s.y + s.h)) + AROUND_IT);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * A cut-out of him in every frame of the part, with the place of the effect, or in the one the picture stops on, which
 * shows all of him (the render picks the sharpest of `among`).
 */
const himOf = ({ behind, stop }) => (behind ? { him: { frames: 'part', wall: true, box: placeOfIt(behind) } } : stop ? { him: { frames: [stop.still], among: [...stop.among], wall: true } } : {});

function inputsOf(hook, { startFrame, frames, change, sheet, behind, stop }) {
  if (hook === 'under') {
    const a = { role: 'presenter', first: startFrame, count: frames, holdLast: false };
    const printed = sheet ?? (behind?.kind === 'sheet' ? behind : null);
    return { a, ...(printed ? { page: { role: 'page', ref: printed.ref, box: printed.passage } } : {}), ...himOf({ behind, stop }) };
  }
  return {
    a: { role: 'joined', first: startFrame, count: change - startFrame, holdLast: true },
    b: { role: 'joined', first: change, count: startFrame + frames - change, holdFirst: true },
  };
}

/** The printed things of a group, in frames of the part: { page?, marks?, stamps? } of the scene. */
function printedOf(tracks, startFrame, frames, colours) {
  const sheet = tracks.find((t) => t.place === 'page');
  const marks = tracks.filter((t) => t.place === 'front').map((t) => ({
    on: t.on,
    colour: colours[t.colour],
    seed: t.seed,
    until: t.until - startFrame,
    // a loop is drawn from his first word on; a line grows word by word
    ...(t.shape === 'circle'
      ? { ring: ringOf(t.boxes, t.seed, t.on), at: t.words[0].start - startFrame }
      : { stroke: t.stroke, segments: markSegments({ boxes: t.boxes, words: t.words, startFrame, step: t.step, stroke: t.stroke, end: Math.min(frames, t.until - startFrame) }) }),
  }));
  const stamps = tracks.filter((t) => t.place === 'stamp').map(({ place: _place, at, colour, ...rest }) => ({ ...rest, at: at - startFrame, colour: colours[colour] }));
  const tags = tracks.filter((t) => t.place === 'tag').map(({ place: _place, at, colour, ...rest }) => ({ ...rest, at: at - startFrame, colour: colours[colour] }));
  const { place: _place, ref: _ref, source: _source, words: _words, reflowed: _reflowed, at, ...shown } = sheet ?? {};
  const printed = { ...(sheet ? { page: { ...shown, at: at - startFrame } } : {}), ...(marks.length ? { marks } : {}), ...(stamps.length ? { stamps } : {}), ...(tags.length ? { tags } : {}) };
  return { sheet, printed: { ...printed, ...behindOf(tracks, startFrame, colours) } };
}

/** What lies behind him, or the stop, of a group: { behind? , print? } of the scene, in frames of the part. */
function behindOf(tracks, startFrame, colours) {
  const wall = tracks.find((t) => t.place === 'wall');
  const stop = tracks.find((t) => t.place === 'print');
  const behind = () => {
    const { place: _place, at, until, ref: _ref, colour, ups, standing, ...rest } = wall; // the page itself is an input of the part
    return { ...rest, at: at - startFrame, frames: until - at, standing, ...(colour ? { colour: colours[colour] } : {}), ...(ups ? { ups: ups.map((up) => Math.max(0, up - startFrame)) } : {}) };
  };
  const print = () => {
    const { place: _place, at, until, among: _among, ...rest } = stop;
    return { ...rest, at: at - startFrame, frames: until - at, still: at - startFrame };
  };
  return { ...(wall ? { behind: behind() } : {}), ...(stop ? { print: print() } : {}) };
}

const joinOf = ({ place: _place, at, axis, ...rest }, startFrame) => ({ at: at - startFrame, ...rest, axis: [...axis] });

const cardOf = ({ place: _place, at, back, away, ...rest }, startFrame) => ({ at: at - startFrame, back: back - startFrame, frames: away, ...rest });

function partOf(group, { clip, sounds, colours }) {
  const { hook, change } = group[0];
  const startFrame = Math.min(...group.map((p) => p.startFrame));
  const frames = Math.max(...group.map(end)) - startFrame;
  // the automatic zoom leaves less room: each camera layer keeps the room of its own frames
  const roomAt = (frame) => (hook === 'under' ? zoomRoom(clip.zooms.find((r) => holds(r, frame))?.scale ?? 1) : 1);
  const tracks = group.flatMap((p) => p.tracks);
  const layers = group.flatMap((p) => p.tracks.filter((t) => t.place === 'camera').map(({ place: _place, rise, drift, fall, ...rest }) => (
    { ...rest, room: roomAt(p.startFrame), rise: shifted(rise, startFrame), drift: shifted(drift, startFrame), fall: shifted(fall, startFrame) }
  )));
  const room = layers.length ? Math.max(...layers.map((l) => l.room)) : roomAt(startFrame);
  const slide = tracks.find((t) => t.place === 'join');
  const cards = tracks.filter((t) => t.place === 'ground');
  // whether the zooms, frame by frame, really multiply past the limit (sharing a part does not mean they are up together)
  const over = layers.length > 1 && Array.from({ length: frames }, (_, k) => {
    const up = layers.map((l) => [zoomOf(l, k), l.room]).filter(([z]) => z > 1);
    return up.reduce((product, [z]) => product * z, 1) > Math.min(room, ...up.map(([, r]) => r)) + 1e-9;
  }).some(Boolean);
  const scene = {
    v: 1,
    shutter: Math.max(...group.map((p) => p.shutter)),
    fringe: Math.max(...group.map((p) => p.fringe)),
    room,
    grain: clip.grain ?? GRAIN,
    seed: startFrame,
    camera: layers,
    join: slide ? joinOf(slide, startFrame) : null,
    ...(cards.length ? { cards: cards.map((card) => cardOf(card, startFrame)) } : {}),
  };
  const { sheet, printed } = printedOf(tracks, startFrame, frames, colours);
  const behind = tracks.find((t) => t.place === 'wall');
  const stop = tracks.find((t) => t.place === 'print');
  const ids = group.map((p) => p.id);
  const of = group.find(isBehind)?.id;
  return {
    part: {
      id: ids.join('+'),
      hook,
      startFrame,
      frames,
      inputs: inputsOf(hook, { startFrame, frames, change, sheet, behind, stop: stop && { ...stop, still: stop.at } }),
      ...(of ? { behindId: of } : {}), // which of its effects goes behind him
      scene: { ...scene, ...printed },
      moments: Math.max(...group.map((p) => p.moments)),
      sounds: sounds.filter((s) => ids.includes(s.id)).map(({ cue, frame, level, id }) => ({ cue, frame, level, ...(id === of ? { behind: true } : {}) })),
      notes: [...group.flatMap((p) => (p.note ? [p.note] : [])), ...(over ? [TOO_MUCH] : [])],
    },
    together: over ? { id: group.at(-1).id, effect: group.at(-1).effect, drawn: true, message: TOO_MUCH } : null,
  };
}

const noteOf = ({ id, effect }, drawn, message, extra = {}) => ({ id, effect, drawn, message, ...extra });

const placeOf = (effect, registry) => (Object.hasOwn(registry, effect.effect) ? registry[effect.effect].recipe.tracks[0].place : null);

/** The first frame of his last stroke: a loop is drawn from his first word on, a line grows word by word. */
const lastStart = ({ shape, words }) => words[shape === 'circle' ? 0 : words.length - 1].start;
const leastRoom = ({ shape }) => (shape === 'circle' ? LEAST_ROOM.circle : LEAST_ROOM.line);

/** The frame each page has to stay to, so that the marks said late on it are drawn and read: { [page id]: frame }. */
function holdsFor(marks, pages, given) {
  return marks.reduce((holds, effect) => {
    const { drawn } = planOne(effect, { ...given, around: pages, effects: given.registry });
    const track = drawn?.tracks[0];
    if (track?.on !== 'page' || lastStart(track) + leastRoom(track) > given.clip.frames) return holds;
    const up = pages.find((p) => overlaps(p, drawn) && p.tracks[0].ref === track.ref);
    const until = lastStart(track) + (track.shape === 'circle' ? CIRCLE_DRAW : track.step) + READ;
    if (!up || until <= end(up)) return holds;
    return { ...holds, [up.id]: Math.max(until, holds[up.id] ?? 0) };
  }, {});
}

/** The pages, each held long enough for its marks where the video has the room. */
function admitPages(pages, marks, given) {
  const asked = admit(pages, [], given);
  const holdTo = holdsFor(marks, asked.drawn, given);
  if (!Object.keys(holdTo).length) return asked;
  const held = admit(pages, [], { ...given, holdTo });
  return held.drawn.length === asked.drawn.length ? held : asked; // a longer page that would not fit stays short
}

/** A marker on a page follows the page that is up when it is drawn: its boxes move to where those words lie there. */
function linked(item, pages) {
  const [track] = item.tracks;
  if (track.place !== 'front') return { item };
  if (track.on === 'screen') return pages.some((p) => overlaps(p, item)) ? { why: COVERED } : { item };
  const up = pages.find((p) => overlaps(p, item) && p.tracks[0].ref === track.ref);
  const sheet = up?.tracks[0];
  if (!sheet) return { why: NO_PAGE };
  const boxes = onSheet(sheet, track.boxes);
  if (!boxes) return { why: NOT_THERE };
  if (up.startFrame + up.frames - lastStart(track) < leastRoom(track)) return { why: TOO_LATE };
  const startFrame = Math.max(item.startFrame, up.startFrame); // the strokes then stay as long as the page
  return { item: { ...item, startFrame, frames: up.startFrame + up.frames - startFrame, tracks: [{ ...track, boxes, until: up.startFrame + up.frames }] } };
}

/** Plans these effects and adds them to the ones already drawn: { drawn, notes }. */
function admit(effects, before, { clip, words, face, busy, registry, holdTo }) {
  const planned = effects.map((effect) => ({ effect, ...planOne(effect, { clip, words, face, around: before, effects: registry, holdTo }) }));
  const notes = planned.filter((p) => p.refuse).map((p) => noteOf(p.effect, false, p.refuse, p.nearestCut === undefined ? {} : { nearestCut: p.nearestCut }));
  const drawn = [...before];
  for (const made of planned.flatMap((p) => (p.drawn ? [p.drawn] : [])).sort((a, b) => a.startFrame - b.startFrame)) {
    const { item = made, why: unlinked } = linked(made, before);
    const why = unlinked ?? refusal(item, { clip, busy }) ?? cannotShare(item, drawn);
    if (why) notes.push(noteOf(item, false, why));
    else drawn.push(item);
  }
  return { drawn, notes };
}

export function planFootage({ clip, words, effects = [], face = FACE, busy = [], colours }, registry) {
  const facts = { presenter: true, cuts: [], zooms: [], pages: [], splits: [], soundFrames: [], ...clip };
  const given = { words, face, busy, registry };
  // pages first: where one begins and ends the picture changes, for every other effect
  // what hangs on the picture or on his wall is laid out last, round what is already there
  const hangs = (place) => place === 'stamp' || place === 'tag' || place === 'wall';
  const [pages, pinned, others] = [(p) => p === 'page', hangs, (p) => p !== 'page' && !hangs(p)]
    .map((is) => effects.filter((e) => is(placeOf(e, registry))));
  const marks = others.filter((e) => placeOf(e, registry) === 'front');
  const first = admitPages(pages, marks, { ...given, clip: facts });
  const edges = first.drawn.flatMap((p) => [p.startFrame, p.startFrame + p.frames]).filter((f) => f < facts.frames);
  const cuts = [...new Set([...facts.cuts, ...edges])].sort((a, b) => a - b);
  const then = admit(others, first.drawn, { ...given, clip: { ...facts, cuts } });
  // stamps and tags last, one by one as he says them: each is placed around what is already on screen with it
  const said = (effect) => spanOf(effect.anchor, words)?.start ?? 0;
  const last = [...pinned].sort((a, b) => said(a) - said(b)).reduce((so, effect) => {
    const next = admit([effect], so.drawn, { ...given, clip: { ...facts, cuts } });
    return { drawn: next.drawn, notes: [...so.notes, ...next.notes] };
  }, { drawn: then.drawn, notes: [] });
  const { drawn, notes: seconds } = oneInAPart([...last.drawn].sort((a, b) => a.startFrame - b.startFrame));

  const sounds = oneSoundAtATime(drawn.flatMap((p) => p.sounds.map((s) => ({ id: p.id, ...s }))), facts.soundFrames);
  const built = grouped(drawn).map((group) => partOf(group, { clip: facts, sounds, colours: inks(colours) }));
  const notes = [
    ...first.notes,
    ...then.notes,
    ...last.notes,
    ...seconds,
    ...drawn.filter((p) => p.note).map((p) => noteOf(p, true, p.note)),
    ...built.flatMap((b) => (b.together ? [b.together] : [])),
    ...warnings(drawn, busy).map((w) => noteOf(drawn.find((p) => p.id === w.id), true, w.message)),
  ];
  return { parts: built.map((b) => b.part).sort((a, b) => a.startFrame - b.startFrame), sounds, notes };
}
