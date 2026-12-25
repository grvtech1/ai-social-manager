// The planner: which whole frames each effect covers, and the plain sentence when one cannot be drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_VERSION, planFootage } from '../src/footage-fx/index.js';
import { frameAt, wordFrames } from '../src/footage-fx/frames.js';
import { WORDS, anchor, clip, whip, zoom } from './footage-fx-helpers.js';

const plan = (effects, extra = {}) => planFootage({ clip: clip(extra), words: WORDS, effects });
const only = (result) => { assert.deepEqual(result.notes, []); assert.equal(result.parts.length, 1); return result.parts[0]; };
const refused = (result) => { assert.deepEqual(result.parts, []); assert.equal(result.notes[0].drawn, false); return result.notes[0].message; };
const range = (startFrame, frames) => ({ startFrame, frames });

test('the frame rule: a moment is on frame round(t * 30), a word covers at least one frame', () => {
  assert.equal(frameAt(1), 30);
  assert.equal(frameAt(0.299), 9);
  assert.deepEqual(wordFrames({ start: 3, end: 3.2 }), { start: 90, end: 96 });
  assert.deepEqual(wordFrames({ start: 3, end: 3.001 }), { start: 90, end: 91 });
});

test('zoom: full size on the word\'s first frame, 8 frames in, held at least 0.8 s, 12 frames back', () => {
  const part = only(plan([zoom('fx1', 10)])); // word 10 = frames 90..96
  assert.deepEqual([part.id, part.effect, part.hook, part.startFrame], ['fx1', 'zoom', 'under', 82]);
  assert.equal(part.frames, 8 + 23 + 12 + 1, 'in, full from frame 90 to 113 (24 frames), out');
  assert.equal(part.steps.length, 1);
  assert.equal(part.steps[0].tool, 'ffmpeg');
  assert.match(part.steps[0].graph, /^\[0:v\].*\[v\]$/);
});

test('zoom: a long run of words holds until the last word ends', () => {
  const part = only(plan([zoom('fx1', 10, 20)])); // word 20 = frames 180..186
  assert.equal(part.startFrame, 82);
  assert.equal(part.startFrame + part.frames - 1 - 12, 185, 'the last full frame is the last frame of the last word');
});

test('zoom: it is over before the next change of picture or of the automatic zoom, whichever comes first', () => {
  const end = (extra) => { const p = only(plan([zoom('fx1', 10, 20)], extra)); return p.startFrame + p.frames; };
  assert.equal(end({ cuts: [150] }), 150);
  assert.equal(end({ cuts: [150], zooms: [{ ...range(130, 60), scale: 1.12 }] }), 130);
  assert.equal(end({ pages: [range(140, 30)] }), 140);
});

test('zoom: a change just before the word starts the ease there; too soon after the word, it is not drawn', () => {
  const late = only(plan([zoom('fx1', 10)], { cuts: [88] }));
  assert.equal(late.startFrame, 88);
  assert.equal(late.startFrame + late.frames - 1, 88 + 4 + 23 + 12, 'full at 4 frames, at most 4 frames after its word');
  const short = only(plan([zoom('fx1', 10)], { cuts: [100] }));
  assert.equal(short.startFrame + short.frames, 100, 'a shorter way back');
  assert.equal(refused(plan([zoom('fx1', 10)], { cuts: [93] })), 'The picture changes too soon after this word to zoom and come back.');
  assert.equal(refused(plan([zoom('fx1', 10)], { frames: 93, cuts: [] })), 'This is too close to the end of the video to zoom and come back.');
});

test('zoom: the automatic zoom already there and the effect together are at most 1.3', () => {
  const scaled = (size, auto) => plan([zoom('fx1', 10, 10, size)], { zooms: auto ? [{ ...range(60, 90), scale: auto }] : [] });
  const added = (result) => Number(/(0\.\d+)\*ld\(0\)/.exec(result.parts[0].steps[0].graph)[1]);
  assert.equal(added(scaled('small')), 0.08);
  assert.equal(added(scaled('medium')), 0.15);
  assert.equal(added(scaled('big')), 0.25);
  assert.equal(added(scaled('medium', 1.12)), 0.15);
  assert.deepEqual(scaled('medium', 1.12).notes, []);
  const capped = scaled('big', 1.12);
  assert.equal(added(capped), 0.1607);
  assert.deepEqual(capped.notes, [{ id: 'fx1', effect: 'zoom', drawn: true, message: 'This shot is already zoomed in, so the zoom is smaller here.' }]);
  assert.equal(refused(scaled('small', 1.3)), 'This shot is already zoomed in as far as it can go.');
});

test('zoom: the face point is the centre of the zoom', () => {
  const graph = (face) => planFootage({ clip: clip(), words: WORDS, effects: [zoom('fx1', 10)], face }).parts[0].steps[0].graph;
  assert.match(graph({ x: 0.25, y: 0.3 }), /;0\.25\*W\*\(1-1\/ld\(1\)\)/);
  assert.match(graph({ x: 0.25, y: 0.3 }), /;0\.3\*H\*\(1-1\/ld\(1\)\)/);
  assert.match(graph(undefined), /;0\.5\*W\*/);
});

test('whip: 12 frames centred on the change of picture, over the finished picture, with one sound on the change', () => {
  const result = plan([whip('fx1', 33)]); // word 33 = frames 297..303, the change is at 300
  const part = only(result);
  assert.deepEqual([part.hook, part.startFrame, part.frames, part.change, part.hardEdge], ['over', 294, 12, 300, null]);
  assert.deepEqual(result.sounds, [{ id: 'fx1', frame: 300, name: 'whoosh' }]);
});

test('whip: it says which side of a full-screen page needs a hard edge, and adds no second whoosh', () => {
  const edge = (pages) => only(plan([whip('fx1', 33)], { pages })).hardEdge;
  assert.equal(edge([range(300, 60)]), 'start');
  assert.equal(edge([range(240, 60)]), 'end');
  assert.equal(edge([range(240, 60), range(300, 60)]), 'both');
  assert.deepEqual(plan([whip('fx1', 33)], { soundFrames: [301] }).sounds, []);
});

test('whip: a change up to 15 frames from the words is used; further away it is named with the nearest one', () => {
  assert.equal(only(plan([whip('fx1', 31)])).startFrame, 294); // word 31 ends at frame 285
  assert.deepEqual(plan([whip('fx1', 20)]).notes, [{ id: 'fx1', effect: 'whip', drawn: false, message: 'No change of picture here', nearestCut: 300 }]);
  const none = plan([whip('fx1', 33)], { cuts: [] });
  assert.deepEqual([refused(none), none.notes[0].nearestCut], ['No change of picture here', null]);
});

test('whip: 10 frames when another change is 5 frames away, not drawn when it is closer', () => {
  const part = only(plan([whip('fx1', 33)], { cuts: [300, 305] }));
  assert.deepEqual([part.startFrame, part.frames], [295, 10]);
  assert.equal(refused(plan([whip('fx1', 33)], { cuts: [300, 303] })), 'Two changes of picture are too close together for a whip.');
});

test('no place for a part: split picture, no presenter, under a full-screen page, no word timing', () => {
  assert.equal(refused(plan([zoom('fx1', 10)], { splits: [range(60, 90)] })), 'This part uses a split picture, so the effect is not drawn.');
  assert.equal(refused(plan([whip('fx1', 33)], { splits: [range(300, 90)] })), 'This part uses a split picture, so the effect is not drawn.');
  assert.equal(refused(plan([zoom('fx1', 10)], { presenter: false })), 'This video has no presenter picture, so the effect is not drawn.');
  assert.equal(refused(plan([zoom('fx1', 10)], { pages: [range(60, 90)] })), 'A full-screen page covers this, so the effect is not drawn.');
  assert.equal(refused(planFootage({ clip: clip(), words: [], effects: [zoom('fx1', 10)] })), 'This clip has no word timing, so the effect is not drawn.');
});

test('words: the effect stands on the words still played; with none it says why', () => {
  const left = WORDS.filter((w) => w.index !== 10);
  const some = planFootage({ clip: clip(), words: left, effects: [zoom('fx1', 10, 11)] });
  assert.equal(some.parts[0].startFrame, 99 - 8, 'it starts on word 11 now');
  const gone = planFootage({ clip: clip(), words: left, effects: [zoom('fx1', 10)] });
  assert.deepEqual(gone.notes, [{ id: 'fx1', effect: 'zoom', drawn: false, message: 'Its words were cut' }]);
  const lost = { ...zoom('fx2', 10), anchor: anchor(10, 10, { takeId: 'tk_gone', review: true, why: 'Pick the words again' }) };
  assert.equal(planFootage({ clip: clip(), words: WORDS, effects: [lost] }).notes[0].message, 'Pick the words again');
});

test('words of another point with the same numbers are not used', () => {
  const two = [...WORDS, { takeId: 'tk_a', index: 10, sceneId: 's2', start: 12, end: 12.2 }];
  const copy = { ...zoom('fx1', 10), anchor: anchor(10, 10, { sceneId: 's2' }) };
  assert.equal(planFootage({ clip: clip(), words: two, effects: [copy] }).parts[0].startFrame, 360 - 8);
});

test('two effects give exact whole frames, in time order, and nothing is changed in the input', () => {
  const input = { clip: clip(), words: WORDS, effects: [whip('fx2', 33), zoom('fx1', 5)] };
  const before = structuredClone(input);
  const { parts } = planFootage(input);
  assert.deepEqual(parts.map((p) => p.id), ['fx1', 'fx2']);
  for (const p of parts) assert.ok(Number.isInteger(p.startFrame) && Number.isInteger(p.frames) && p.frames > 0);
  assert.deepEqual(input, before);
});

test('no effects: no parts, no sounds, no notes; an effect this app does not know becomes a note', () => {
  assert.deepEqual(planFootage({ clip: clip(), words: WORDS }), { parts: [], sounds: [], notes: [] });
  assert.equal(refused(plan([{ ...zoom('fx1', 10), effect: 'sparkle' }])), 'This app does not know this effect, so it is not drawn.');
});

test('the engine version is one short string for the fingerprint and the cache keys', () => {
  assert.match(ENGINE_VERSION, /^[0-9a-f]{16}$/);
});
