// Stamp: where it may land, when it touches, how it moves. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { pressAt, stampPose } from '../src/footage-fx/blocks/ink.js';
import { viewAt } from '../src/footage-fx/runtime/state.js';
import { stressFrame } from '../src/footage-fx/core/frames.js';
import { cameraAt } from '../src/footage-fx/blocks/camera.js';
import { WORDS, anchor, clip } from './footage-fx-helpers.js';

const stamp = (params, id = 'fx1') => ({ id, effect: 'stamp', v: 1, anchor: anchor(10, 11), params });
const plan = (params = { word: 'NEVER' }, extra = {}, more = {}) => planFootage({ clip: clip(extra), words: WORDS, effects: [stamp(params)], ...more });
const only = (result) => { assert.deepEqual(result.notes, []); return result.parts[0]; };
/** Everywhere the slip really is, over all its poses: the box around it, turned and raised as drawn. */
function reach(made) {
  const { box } = made;
  const all = Array.from({ length: 10 }, (_, j) => {
    const { scale, turn, rise } = stampPose(made, made.at + j);
    const w = (box.w * Math.cos(turn) + box.h * Math.abs(Math.sin(turn))) * scale;
    const h = (box.h * Math.cos(turn) + box.w * Math.abs(Math.sin(turn))) * scale;
    const [x, y] = [box.x + box.w / 2 - w / 2, box.y + box.h / 2 - rise - h / 2];
    return [x, y, x + w, y + h];
  });
  const [x, y] = [Math.min(...all.map((a) => a[0])), Math.min(...all.map((a) => a[1]))];
  return { x, y, w: Math.max(...all.map((a) => a[2])) - x, h: Math.max(...all.map((a) => a[3])) - y };
}
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test('the stamp touches on the stress of the word, with its sound, after four held poses', () => {
  const part = only(plan());
  const stress = stressFrame(WORDS[10]);
  const [made] = part.scene.stamps;
  assert.equal(part.startFrame + made.at + 4, stress);
  assert.deepEqual(part.sounds, [{ cue: 'soft-hit', frame: stress, level: 0.6 }]);
  assert.equal(made.text, 'NEVER');
  const poses = Array.from({ length: 12 }, (_, j) => JSON.stringify(stampPose(made, made.at + j)));
  assert.equal(new Set(poses).size, 4);
  assert.equal(poses[0], poses[1], 'a pose is held');
  assert.equal(poses.at(-1), poses[8]);
  assert.equal(stampPose(made, made.at - 1), null);
});

test('the picture is pressed a little on contact and only then', () => {
  const part = only(plan());
  const [made] = part.scene.stamps;
  const zoom = Array.from({ length: part.frames }, (_, k) => 1 / viewAt(part.scene, k)[0]);
  assert.equal(zoom[made.at + 3], 1);
  assert.ok(zoom[made.at + 4] > 1.004 && zoom[made.at + 4] <= 1.008, 'felt, never a jolt: under 16 px at the far corner');
  assert.equal(zoom[made.at + 8], 1);
  assert.equal(pressAt([made], made.at + 8), 1);
});

test('it never lands on the face, the body below it, the captions or the buttons', () => {
  const zones = [{ name: 'captions', x: 0, y: 1230, w: 1080, h: 300 }, { name: 'buttons', x: 930, y: 700, w: 150, h: 1000 }];
  let placed = 0;
  for (const x of [0.3, 0.42, 0.5, 0.6, 0.7]) {
    for (const y of [0.3, 0.4, 0.5]) {
      for (const word of ['NO', 'NEVER', 'FOURTEEN CHARS']) {
        const result = plan({ word }, { zones }, { face: { x, y } });
        if (!result.parts.length) { assert.match(result.notes[0].message, /no free place/); continue; }
        placed += 1;
        const [made] = result.parts[0].scene.stamps;
        const box = reach(made);
        const face = { x: x * 1080 - 250, y: y * 1920 - 330, w: 500, h: 680 }; // hair, with room for his head to move
        const body = { x: x * 1080 - 330, y: y * 1920 + 350, w: 660, h: 1920 };
        for (const keep of [face, body, ...zones]) assert.ok(apart(box, keep), `${word} at ${x},${y} covers ${JSON.stringify(keep)}`);
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1080 && box.y + box.h <= 1230);
        assert.ok(made.box.y >= 205 && made.box.y + made.box.h <= 1200, `rests at ${made.box.y}`);
      }
    }
  }
  assert.ok(placed >= 27, `placed ${placed}`);
});

test('the app\'s own boxes of him take the place of the guess, and a full picture is refused in words', () => {
  const him = { boxes: [{ x: 0, y: 200, w: 1080, h: 1000 }] };
  assert.match(plan({ word: 'NEVER' }, { him }).notes[0].message, /no free place/);
  const low = { boxes: [{ x: 0, y: 200, w: 1080, h: 450 }] };
  const [made] = only(plan({ word: 'NEVER' }, { him: low })).scene.stamps;
  assert.ok(made.box.y > 650);
});

test('it needs a word, in letters the stamp can print', () => {
  assert.match(plan({}).notes[0].message, /Type the word/);
  assert.match(plan({ word: '   ' }).notes[0].message, /Type the word/);
  assert.match(plan({ word: 'नहीं' }).notes[0].message, /English letters/);
  assert.match(plan({ word: 'FAR TOO LONG A WORD' }).notes[0].message, /settings/);
});

test('the way down counts too: the turn and the rise of the first pose stay clear of him', () => {
  const him = { boxes: [{ x: 0, y: 100, w: 1080, h: 115 }, { x: 340, y: 498, w: 400, h: 1400 }] };
  for (const id of 'abcdefgh') {
    const result = planFootage({ clip: clip({ him }), words: WORDS, effects: [stamp({ word: 'NEVER' }, id)] });
    if (!result.parts.length) continue;
    for (const keep of him.boxes) assert.ok(apart(reach(result.parts[0].scene.stamps[0]), keep), `${id} covers ${keep.y}`);
  }
});

test('one stamp at a time: a second one on top of it is refused, a later one is drawn', () => {
  const two = (firstWord) => planFootage({ clip: clip(), words: WORDS, effects: [
    stamp({ word: 'NEVER' }), { id: 'fx2', effect: 'stamp', v: 1, anchor: anchor(firstWord), params: { word: 'ALWAYS' } }] });
  assert.deepEqual(two(12).notes.map((n) => [n.id, n.drawn, n.message]), [['fx2', false, 'Another stamp is on screen here.']]);
  assert.deepEqual([two(20).notes, two(20).parts.length], [[], 2]);
});

test('a zoom or snap on the same words never brings his head under the slip', () => {
  let placed = 0;
  for (const name of ['zoom', 'snap']) {
    for (const y of [0.4, 0.45, 0.5, 0.55]) {
      const effects = [stamp({ word: 'NEVER' }, 'fx2'), { id: 'fx1', effect: name, v: 1, anchor: anchor(10, 11), params: { size: 'big' } }];
      const result = planFootage({ clip: clip(), words: WORDS, effects, face: { x: 0.5, y } });
      const part = result.parts.find((p) => p.scene.stamps);
      if (!part) continue;
      placed += 1;
      const [made] = part.scene.stamps;
      const slip = reach(made);
      const head = { x: 540 - 250, y: y * 1920 - 330, w: 500, h: 680 };
      for (let k = made.at; k < part.frames; k += 1) {
        const [s, tx, ty] = cameraAt(part.scene.camera, k, part.scene.room);
        const shown = { x: (head.x - tx * 1080) / s, y: (head.y - ty * 1920) / s, w: head.w / s, h: head.h / s };
        assert.ok(apart(slip, shown), `${name} at ${y}, frame ${k}: slip to ${Math.round(slip.y + slip.h)}, head from ${Math.round(shown.y)}`);
      }
    }
  }
  assert.ok(placed >= 6, `placed ${placed}`);
});

test('it keeps off the words a marker is marking on the picture', () => {
  const box = { words: [{ x: 300, y: 400, w: 480, h: 80 }] };
  const marker = { id: 'fx2', effect: 'marker', v: 1, anchor: anchor(10, 11), params: {}, box };
  const result = planFootage({ clip: clip(), words: WORDS, effects: [stamp({ word: 'NEVER' }), marker] });
  const made = result.parts.flatMap((p) => p.scene.stamps ?? [])[0];
  if (made) assert.ok(apart(reach(made), box.words[0]), `slip at ${Math.round(made.box.y)}`);
  else assert.match(result.notes[0].message, /no free place/);
  assert.equal(result.parts.flatMap((p) => p.scene.marks ?? []).length, 1);
});

test('the press is around the stamp that is pressing', () => {
  const made = (at, x) => ({ at, frames: 20, box: { x, y: 300, w: 200, h: 100 } });
  const scene = { camera: [], room: 1, join: null, stamps: [made(0, 100), made(40, 700)] };
  const [s, tx, ty] = viewAt(scene, 44);
  assert.ok(s < 1);
  assert.ok(Math.abs((800 / 1080) * s + tx - 800 / 1080) < 1e-9 && Math.abs((350 / 1920) * s + ty - 350 / 1920) < 1e-9);
});

test('with little room over his head the slip is smaller, never on his hair and never unreadable', () => {
  const full = only(plan({ word: 'NEVER' }, {}, { face: { x: 0.5, y: 0.5 } })).scene.stamps[0];
  const tight = only(plan({ word: 'NEVER' }, {}, { face: { x: 0.5, y: 0.4 } })).scene.stamps[0];
  assert.ok(tight.box.h < full.box.h);
  assert.ok(tight.box.h / 1.55 >= 60, `text of ${Math.round(tight.box.h / 1.55)} px`);
  assert.ok(reach(tight).y + reach(tight).h <= 0.4 * 1920 - 330);
});

test('it keeps off a pop-up while the pop-up is up, and not before or after', () => {
  const alone = only(plan()).scene.stamps[0].box;
  // over the left end of where it would land: room is left to its right
  const popup = (startFrame, frames) => ({ name: 'popups', x: 0, y: alone.y - 20, w: alone.x + 40, h: alone.h + 40, startFrame, frames });
  const during = only(plan(undefined, { zones: [popup(60, 90)] })).scene.stamps[0].box;
  assert.ok(apart(during, popup(60, 90)), `still under the pop-up: ${JSON.stringify(during)}`);
  for (const zone of [popup(0, 60), popup(300, 90)]) assert.deepEqual(only(plan(undefined, { zones: [zone] })).scene.stamps[0].box, alone);
});

test('with no place left beside the pop-ups it is left out and says why', () => {
  const all = { name: 'popups', x: 0, y: 0, w: 1080, h: 1920, startFrame: 0, frames: 450 };
  assert.match(plan(undefined, { zones: [all] }).notes[0].message, /no free place.*pop-up/);
});
