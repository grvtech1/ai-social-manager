// "Show over these words": what the player tells the panel about a clip it cannot show (public/v5/features/edit/over.stage.js),
// on a stand-in page. Made-up files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverStage } from '../public/v5/features/edit/over.stage.js';
import { CLIP, LAY } from './v5-over-fixture.js';

const [NETWORK, NOT_SUPPORTED] = [2, 4]; // MediaError

/** The player with his clip over seconds 1 to 3, and every element it makes for a file. */
function player() {
  const made = [];
  const pen = new Proxy({}, { get: () => () => {}, set: () => true });
  const element = (tag) => {
    const listeners = {};
    const el = {
      tag, readyState: 0, videoWidth: 0, error: null, paused: true, currentTime: 0, duration: 30, width: 0, height: 0,
      addEventListener: (type, fn) => { listeners[type] = [...(listeners[type] ?? []), fn]; }, emit: (type) => { for (const fn of listeners[type] ?? []) fn(); },
      setAttribute() {}, removeAttribute() {}, remove() {}, load() {}, pause() {}, play: async () => {}, getContext: () => pen,
    };
    if (tag !== 'canvas') made.push(el);
    return el;
  };
  const said = [];
  const box = { querySelector: () => null, append(el) { el.parentNode = box; } };
  const stage = createOverStage({
    box: () => box, video: () => ({ currentTime: 2, paused: true, videoWidth: 1080, videoHeight: 1920 }), signal: new AbortController().signal,
    win: { document: { createElement: element } }, onTrouble: (id, what) => said.push([id, what]),
  });
  const one = { key: 'k1', item: CLIP, start: 0, place: 'full', from: 1, to: 3 };
  stage.show({ list: [one], lay: LAY, outputAt: (t) => t });
  return { made, said, stage };
}
const plays = (el) => { Object.assign(el, { readyState: 4, videoWidth: 1080, videoHeight: 1920 }); el.emit('loadeddata'); };
const seen = (el) => { Object.assign(el, { complete: true, naturalWidth: 1080, naturalHeight: 1920 }); el.emit('load'); };
const fails = (el, code) => { el.error = code ? { code } : null; el.emit('error'); };

test('a clip whose picture can be read but not the clip: this browser does not play it', () => {
  const { made, said } = player();
  fails(made[0], NOT_SUPPORTED);
  assert.deepEqual(said, [], 'not known before its still has come');
  assert.equal(made[1].tag, 'img');
  seen(made[1]);
  assert.deepEqual(said, [[CLIP.id, 'still']]);
});

test('a file that is missing: neither the clip nor a picture of it comes, and that is what is told', () => {
  const { made, said } = player();
  fails(made[0], NOT_SUPPORTED); // a browser gives this number for a missing file too
  fails(made[1]);
  assert.deepEqual(said, [[CLIP.id, 'unread']]);
});

test('a clip that broke off on the way is not one this browser cannot play', () => {
  const { made, said } = player();
  fails(made[0], NETWORK);
  seen(made[1]);
  assert.deepEqual(said, [[CLIP.id, 'unread']]);
});

test('a clip that loads takes the message back', () => {
  const { made, said } = player();
  plays(made[0]);
  assert.deepEqual(said, [[CLIP.id, '']]);
});
