// Words + effects + the facts of a video -> parts on exact whole frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { frameAt, stressFrame, wordFrames } from '../src/footage-fx/core/frames.js';
import { planFootage as planInPage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { PICK_AGAIN } from '../src/footage-fx/core/rules.js';
import { WORDS, anchor, clip, snap, push, whip, zoom } from './footage-fx-helpers.js';

const plan = (effects, extra = {}, more = {}) => planFootage({ clip: clip(extra), words: WORDS, effects, ...more });
const only = (result) => { assert.deepEqual(result.notes, []); assert.equal(result.parts.length, 1); return result.parts[0]; };
const refused = (result) => { assert.deepEqual(result.parts, []); assert.equal(result.notes[0].drawn, false); return result.notes[0].message; };
const range = (startFrame, frames) => ({ startFrame, frames });
/** The video frame on which the first camera move has arrived. */
const arrival = (part) => part.startFrame + part.scene.camera[0].rise.at + part.scene.camera[0].rise.frames;

test('the frame rule: a moment is on frame round(t * 30), a word covers at least one frame', () => {
  assert.equal(frameAt(1), 30);
  assert.equal(frameAt(0.299), 9);
  assert.deepEqual(wordFrames({ start: 3, end: 3.2 }), { start: 90, end: 96 });
  assert.deepEqual(wordFrames({ start: 3, end: 3.001 }), { start: 90, end: 91 });
});

test('the stress of a word: as measured, else a third into it', () => {
  assert.equal(stressFrame({ start: 3, end: 3.2 }), 92);
  assert.equal(stressFrame({ start: 3, end: 5 }), 95);
  assert.equal(stressFrame({ start: 3, end: 3.4, stress: 3.3 }), 99);
  assert.equal(stressFrame({ start: 3, end: 3.4, stress: 9 }), 101);
});

test('the worked example at the top of index.js', () => {
  const { parts, sounds } = plan([zoom('fx1', 10), whip('fx2', 33)]);
  const shown = parts.map(({ scene: _scene, ...part }) => part);
  assert.deepEqual(shown, [
    { id: 'fx1', hook: 'under', startFrame: 82, frames: 48, moments: 32, sounds: [], notes: [], inputs: { a: { role: 'presenter', first: 82, count: 48, holdLast: false } } },
    {
      id: 'fx2', hook: 'over', startFrame: 294, frames: 12, moments: 64, sounds: [{ cue: 'whoosh', frame: 300, level: 1 }], notes: [],
      inputs: { a: { role: 'joined', first: 294, count: 6, holdLast: true }, b: { role: 'joined', first: 300, count: 6, holdFirst: true } },
    },
  ]);
  assert.deepEqual(sounds, [{ id: 'fx2', cue: 'whoosh', frame: 300, level: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(parts)), parts, 'a part is plain JSON');
});

test('zoom: it lands on the stress of the word, whatever the feel', () => {
  for (const feel of ['soft', 'snappy', 'springy']) {
    assert.equal(arrival(only(plan([zoom('fx1', 10, 10, 'medium', { feel })]))), 92, feel);
  }
  const measured = planFootage({ clip: clip(), effects: [zoom('fx1', 10)], words: WORDS.map((w) => (w.index === 10 ? { ...w, stress: 3.15 } : w)) });
  assert.equal(arrival(only(measured)), 95);
});

test('zoom: it starts 8 frames before its word, or sooner when the ease is long; a long run of words is held to its end', () => {
  assert.equal(only(plan([zoom('fx1', 10)])).startFrame, 82);
  assert.equal(only(plan([zoom('fx1', 10, 10, 'medium', { feel: 'springy' })])).startFrame, 82);
  assert.equal(only(plan([zoom('fx1', 10, 10, 'medium', { feel: 'soft' })])).startFrame, 77);
  const long = only(plan([zoom('fx1', 10, 20)]));
  assert.equal(long.startFrame + long.scene.camera[0].fall.at, 185, 'the return starts on the last frame of the last word');
  const held = only(plan([zoom('fx1', 10, 10, 'medium', { hold: 3 })]));
  assert.equal(held.scene.camera[0].fall.at - (arrival(held) - held.startFrame), 90);
});

test('zoom: it holds with a drift under 1 % a second, and two uses differ a little but each is the same every time', () => {
  const parts = Array.from({ length: 8 }, (_, i) => only(plan([zoom(`fx${i + 1}`, 10, 16)])));
  assert.ok(parts.every((p) => Math.abs(p.scene.camera[0].drift.perFrame) * 30 < 0.01));
  assert.deepEqual([...new Set(parts.map((p) => Math.sign(p.scene.camera[0].drift.perFrame)))].sort(), [-1, 1], 'some drift in, some out');
  assert.ok(new Set(parts.map((p) => p.scene.camera[0].fall.frames)).size > 1);
  assert.ok(parts.every((p) => p.scene.camera[0].fall.frames >= 11 && p.scene.camera[0].fall.frames <= 14));
  assert.deepEqual(only(plan([zoom('fx1', 10, 16)])), parts[0]);
});

test('zoom: it is over before the next change of picture or of the automatic zoom, whichever comes first', () => {
  const end = (extra) => { const part = only(plan([zoom('fx1', 10, 16)], extra)); return part.startFrame + part.frames; };
  assert.equal(end({ cuts: [130] }), 130);
  assert.equal(end({ cuts: [150], zooms: [{ ...range(125, 60), scale: 1.12 }] }), 125);
  assert.equal(end({ pages: [range(128, 30)] }), 128);
});

test('zoom: a change just before the word starts it there; too soon after the word, it is not drawn', () => {
  const late = only(plan([zoom('fx1', 10)], { cuts: [88] }));
  assert.equal(late.startFrame, 88);
  assert.ok(arrival(late) <= 90 + 5, 'full at most five frames after its word');
  assert.equal(refused(plan([zoom('fx1', 10)], { cuts: [96] })), 'The picture changes too soon after this word to zoom and come back.');
  assert.equal(refused(plan([zoom('fx1', 10)], { frames: 96, cuts: [] })), 'This is too close to the end of the video to zoom and come back.');
});

test('zoom: the automatic zoom already there and the effect together are at most 1.3', () => {
  const scaled = (size, scale, feel) => plan([zoom('fx1', 10, 10, size, feel ? { feel } : {})], scale ? { zooms: [{ ...range(0, 300), scale }] } : {});
  const layer = (result) => result.parts[0].scene.camera[0];
  assert.deepEqual(['small', 'medium', 'big'].map((size) => layer(scaled(size)).peak), [1.08, 1.15, 1.25]);
  assert.equal(layer(scaled('medium', 1.12)).peak, 1.15);
  assert.deepEqual(scaled('medium', 1.12).notes, []);
  const capped = scaled('big', 1.12);
  assert.ok(Math.abs(layer(capped).peak - 1.3 / 1.12) < 1e-9);
  assert.deepEqual(capped.notes, [{ id: 'fx1', effect: 'zoom', drawn: true, message: 'This shot is already zoomed in, so the zoom is smaller here.' }]);
  assert.deepEqual(capped.parts[0].notes, ['This shot is already zoomed in, so the zoom is smaller here.']);
  assert.ok(layer(scaled('big', 1.12, 'springy')).peak < 1.3 / 1.12, 'room is left for the spring to go past');
  assert.equal(refused(scaled('small', 1.3)), 'This shot is already zoomed in as far as it can go.');
});

test('zoom: his eyes are the centre, and a point he chose wins', () => {
  const focus = (params, face) => only(plan([zoom('fx1', 10, 10, 'medium', params)], {}, face ? { face } : {})).scene.camera[0].focus;
  assert.deepEqual(focus({}, { x: 0.25, y: 0.3 }), [0.25, 0.3]);
  assert.deepEqual(focus({}), [0.5, 0.4]);
  assert.deepEqual(focus({ focus: { x: 0.7, y: 0.6 } }, { x: 0.25, y: 0.3 }), [0.7, 0.6]);
});

test('slow push takes the whole run of words, at least 2 s; snap zoom gets there in four frames', () => {
  const slow = only(plan([push('fx1', 10)]));
  assert.ok(slow.scene.camera[0].rise.frames >= 60);
  const long = only(plan([push('fx1', 10, 20)]));
  assert.equal(arrival(long), 185);
  const fast = only(plan([snap('fx1', 10)]));
  assert.ok(fast.scene.camera[0].rise.frames <= 4);
  assert.ok(arrival(fast) <= 93);
});

test('sound: a zoom is silent until he turns it on, then it sounds on the stress', () => {
  assert.deepEqual(plan([zoom('fx1', 10)]).sounds, []);
  assert.deepEqual(plan([zoom('fx1', 10, 10, 'medium', { sound: true })]).sounds, [{ id: 'fx1', cue: 'soft-hit', frame: 92, level: 0.5 }]);
  assert.deepEqual(plan([whip('fx1', 33, 33, { sound: false })]).sounds, []);
});

test('whip: 12 frames centred on the change of picture, over the joined picture, with one sound on the change', () => {
  const result = plan([whip('fx1', 33)]);
  const part = only(result);
  assert.deepEqual([part.hook, part.startFrame, part.frames, part.inputs.b.first], ['over', 294, 12, 300]);
  assert.deepEqual(part.scene.join, { at: 0.5, frames: 10, k: 3.2, axis: [1, 0] });
  assert.deepEqual(result.sounds, [{ id: 'fx1', cue: 'whoosh', frame: 300, level: 1 }]);
  assert.deepEqual(plan([whip('fx1', 33)], { soundFrames: [301] }).sounds, [], 'no second whoosh');
  assert.deepEqual(only(plan([whip('fx1', 33, 33, { direction: 'up', feel: 'soft' })])).scene.join, { at: 0.5, frames: 10, k: 2.2, axis: [0, 1] });
});

test('whip: a change up to 15 frames from the words is used; further away it is named with the nearest one', () => {
  assert.equal(only(plan([whip('fx1', 31)])).startFrame, 294); // word 31 ends at frame 285
  assert.deepEqual(plan([whip('fx1', 20)]).notes, [{ id: 'fx1', effect: 'whip', drawn: false, message: 'No change of picture here', nearestCut: 300 }]);
  const none = plan([whip('fx1', 33)], { cuts: [] });
  assert.deepEqual([refused(none), none.notes[0].nearestCut], ['No change of picture here', null]);
});

test('whip: 10 frames when another change is 5 frames away, not drawn when it is closer', () => {
  const part = only(plan([whip('fx1', 33)], { cuts: [300, 305] }));
  assert.deepEqual([part.startFrame, part.frames, part.scene.join.frames], [295, 10, 8]);
  assert.equal(refused(plan([whip('fx1', 33)], { cuts: [300, 303] })), 'Two changes of picture are too close together for a whip.');
});

test('effects on screen together share one part; their zooms multiply up to the limit', () => {
  const result = plan([zoom('fx1', 10, 16, 'big'), snap('fx2', 12, 12, 'big')]);
  assert.equal(result.parts.length, 1);
  const [part] = result.parts;
  assert.equal(part.id, 'fx1+fx2');
  assert.equal(part.scene.camera.length, 2);
  assert.equal(part.scene.room, 1.3);
  assert.deepEqual(part.inputs.a, { role: 'presenter', first: part.startFrame, count: part.frames, holdLast: false });
  assert.ok(part.notes.includes('Together these zoom more than the limit, so the zoom is held at the limit.'));
  assert.ok(result.notes.some((n) => n.message === 'Two big effects are on screen at once.'));
});

test('two whips at changes so close that their slides would meet: the later one is not drawn', () => {
  const result = plan([whip('fx1', 33), whip('fx2', 34)], { cuts: [300, 310] });
  assert.deepEqual(result.parts.map((p) => p.id), ['fx1']);
  assert.deepEqual(result.notes.filter((n) => !n.drawn).map((n) => [n.id, n.message]), [['fx2', 'Another effect is already changing the picture here.']]);
});

test('no place for a part: split picture, no presenter, under a full-screen page, no word timing', () => {
  assert.equal(refused(plan([zoom('fx1', 10)], { splits: [range(60, 90)] })), 'This part uses a split picture, so the effect is not drawn.');
  assert.equal(refused(plan([whip('fx1', 33)], { splits: [range(300, 90)] })), 'This part uses a split picture, so the effect is not drawn.');
  assert.equal(refused(plan([zoom('fx1', 10)], { presenter: false })), 'This video has no presenter picture, so the effect is not drawn.');
  assert.equal(refused(plan([zoom('fx1', 10)], { pages: [range(60, 90)] })), 'A full-screen page covers this, so the effect is not drawn.');
  assert.equal(refused(planFootage({ clip: clip(), words: [], effects: [zoom('fx1', 10)] })), 'This clip has no word timing, so the effect is not drawn.');
});

test('words that are cut, lost or unknown effects say why', () => {
  assert.equal(refused(plan([zoom('fx1', 60)])), 'Its words were cut');
  const lost = { ...zoom('fx1', 60), anchor: { ...zoom('fx1', 60).anchor, review: true, why: 'Pick the words again' } };
  assert.equal(refused(plan([lost])), 'Pick the words again');
  assert.equal(refused(plan([{ ...zoom('fx1', 10), effect: 'sparkle' }])), 'This app does not know this effect, so it is not drawn.');
  assert.equal(refused(plan([{ ...zoom('fx1', 10), params: { size: 'huge' } }])), 'The settings of this effect cannot be read, so it is not drawn.');
});

test('whip near the start of the video: the shorter length is used so that it does not start on the first frame', () => {
  const part = only(plan([whip('fx1', 1)], { cuts: [6] }));
  assert.deepEqual([part.startFrame, part.frames], [1, 10]);
});

test('whip: a full-screen page that comes or goes inside the slide counts as a change of picture', () => {
  assert.equal(only(plan([whip('fx1', 33)], { pages: [range(305, 60)] })).frames, 10);
  assert.equal(refused(plan([whip('fx1', 33)], { pages: [range(303, 60)] })), 'Two changes of picture are too close together for a whip.');
  assert.equal(only(plan([whip('fx1', 33)], { pages: [range(300, 60)] })).frames, 12, 'a page that starts on the change is the new picture');
});

test('the limit is only mentioned when two zooms are really on top of each other', () => {
  const result = plan([zoom('fx1', 10, 10, 'big'), zoom('fx2', 15, 15, 'big')]);
  assert.equal(result.parts.length, 1, 'they share a part');
  assert.ok(!result.notes.some((n) => n.message.includes('more than the limit')), JSON.stringify(result.notes));
});

test('the Edit page plans with core/ and recipes/ alone and gets the same parts as the render', () => {
  const input = { clip: clip(), words: WORDS, effects: [zoom('fx1', 10), whip('fx2', 33)] };
  assert.deepEqual(planInPage(input, effectsFrom(RECIPES)), planFootage(input));
});

test('after a retake the old word numbers are not trusted: refused although they exist in the new take', () => {
  const stale = { ...zoom('fx1', 10, 10), anchor: { ...anchor(10, 10), review: true, why: PICK_AGAIN } };
  const { parts, notes } = planFootage({ clip: clip(), words: WORDS, effects: [stale] });
  assert.deepEqual(parts, []);
  assert.deepEqual(notes.map((n) => [n.id, n.drawn, n.message]), [['fx1', false, PICK_AGAIN]]);
});

test('an effect on the very first word starts on the second frame, not before the video', () => {
  for (const effect of [zoom, snap, push]) {
    const part = only(plan([effect('fx', 0)]));
    assert.equal(part.startFrame, 1, part.id);
  }
});
