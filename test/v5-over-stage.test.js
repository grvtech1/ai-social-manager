// "Show over these words": what the player tells the panel about a clip it cannot show (public/v5/features/edit/over.stage.js),
// on a stand-in page. Made-up files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverStage } from '../public/v5/features/edit/over.stage.js';
import { CLIP, LAY, PICTURE } from './v5-over-fixture.js';

const [NETWORK, NOT_SUPPORTED] = [2, 4]; // MediaError

/** The player at `second` with his clip (or another file) over seconds 1 to 3, every element it makes for a file, and what is written on the canvas. */
function player(item = CLIP, { second = 2, lay = LAY, ...over } = {}) {
  const made = [];
  const pictures = []; // [what, ...where from and to] of each drawImage
  const drawn = []; // ['fillText' | 'roundRect', ...]
  const pills = []; // [colour, how much of it] of each filled shape
  const ink = {};
  const pen = new Proxy({}, { get: (_, name) => (...args) => { if (name === 'drawImage') pictures.push(args); if (name === 'fillText' || name === 'roundRect') drawn.push([name, ...args]); if (name === 'fill') pills.push([ink.fillStyle, ink.globalAlpha]); }, set: (_, name, value) => { ink[name] = value; return true; } });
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
    box: () => box, video: () => ({ currentTime: second, paused: true, videoWidth: 1080, videoHeight: 1920 }), signal: new AbortController().signal,
    win: { document: { createElement: element } }, onTrouble: (id, what) => said.push([id, what]),
  });
  const one = { key: 'k1', item, start: 0, place: 'full', from: 1, to: 3, skip: 0, of: (over.to ?? 3) - (over.from ?? 1), ...over };
  stage.show({ list: [one], lay, outputAt: (t) => t });
  return { made, said, stage, drawn, pictures, pills, ink };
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

test('a picture too tall for the half above him is as wide as the video there, and goes from its top to its end while he talks', () => {
  /** Which rows of the picture (1080 x 1920) stand above him at this second, and where. */
  const above = (second, to = 8, item = PICTURE) => {
    const page = player(item, { second, place: 'above', to });
    (item.moving ? plays : seen)(page.made[0]);
    const [first, ...more] = page.pictures.filter(([what]) => what === page.made[0]);
    return { rows: [first[2], first[2] + first[4]], across: [first[1], first[3]], on: first.slice(5), wash: more.length > 0 };
  };
  const start = above(1.5);
  assert.deepEqual(start, { rows: [0, 728], across: [0, 1080], on: [0, 0, 1080, 728], wash: false });
  assert.deepEqual(above(4.5).rows, [596, 1324], 'halfway at half its time');
  assert.deepEqual(above(7.5).rows, [1192, 1920]);
  const short = above(2, 3);
  assert.ok(short.rows[0] > 0 && short.rows[0] < 20 && short.rows[1] < 728 && !short.wash, `its top, growing slowly: ${short.rows}`);
  assert.equal(above(4.5, 8, { ...PICTURE, ai: true }).wash, true, 'one made with AI is shown whole');
  assert.equal(above(4.5, 8, CLIP).wash, true, 'a clip too');
});

test('above him, a head that makes him much smaller: at his sides the outermost column of his picture goes on, as in the video', () => {
  /** What is drawn of him when his chin is in this row. */
  const drawnOf = (chin) => {
    const page = player({ ...PICTURE }, { place: 'above', lay: { ...LAY, half: { ...LAY.half, hair: 300, chin } } });
    seen(page.made[0]);
    return page.pictures.filter(([what]) => what.videoWidth === 1080);
  };
  const his = drawnOf(1500);
  const sides = his.filter(([, , , sw]) => sw === 1);
  assert.deepEqual(sides.map(([, sx]) => sx), [0, 1079]);
  assert.ok(sides[0][5] <= 0 && sides[1][5] + sides[1][7] >= 1080, 'out to the edges of the frame');
  assert.equal(his.length, 3, 'and he himself once');
  assert.deepEqual(drawnOf(1100).map(([, , , sw]) => sw), [1080, 1080, 1080], 'a little smaller: his picture mirrored');
});

test('the site of a web page is written on it, as wide as the video writes it; a file without such words has none', () => {
  const page = player({ ...PICTURE, id: 'ast_page', kind: 'page_still', label: 'example.org' });
  seen(page.made[0]);
  const { x, y } = LAY.corner;
  assert.deepEqual(page.drawn.slice(0, 2), [['roundRect', x, y, 251, 60, 30], ['fillText', 'example.org', x + 125.5, y + 40]]);
  const plain = player({ ...PICTURE, label: null });
  seen(plain.made[0]);
  assert.deepEqual(plain.drawn, []);
});

test('its colour is the one the video gives it: the ink of this video\'s cards, see-through', () => {
  const page = player({ ...PICTURE, label: 'example.org' });
  seen(page.made[0]);
  assert.deepEqual(page.pills[0], [LAY.ink, 0.72]);
  assert.equal(page.ink.globalAlpha, 1, 'what is drawn after it is whole');
});

test('a file made with AI says so', () => {
  const made = player({ ...PICTURE, ai: true, label: 'AI-generated' });
  seen(made.made[0]);
  assert.deepEqual(made.drawn.slice(0, 2).map(([, ...rest]) => rest[0] === 'AI-generated' ? rest[0] : rest[2]), [268, 'AI-generated']);
});
