// Where he stands in the player: where the finished video has him, with his own wall going on above him. Held against the numbers of the render (wall-above.js,
// split.js jumpZoom) on a canvas that only remembers what was drawn on it; the pixels of the two are compared in v5-his-place-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawHis, createWall, createHisStage } from '../public/v5/features/edit/his.stage.js';
import { hisPlace, softAt, WALL_SOFTER, wallRows } from '../public/v5/features/edit/place.rule.js';

const FACE = { faceY: 0.4, headTop: 0.24, neck: 0.5 };
const LOW = hisPlace({ iw: 1080, ih: 1920, focusY: 0.4, face: FACE, above: { cards: true, title: false, cutOut: false, hair: 0 } });

/** A page whose canvases keep every drawImage: which rows of what, and the rows of the canvas (0-1 of its height) they land on. */
function page() {
  const sheets = [];
  const canvas = () => {
    let m = [1, 0, 0, 1, 0, 0];
    const kept = [];
    const el = { width: 0, height: 0, drawn: [], className: '', remove() { el.gone = true; }, setAttribute() {} };
    const move = (x, y) => { m = [m[0], m[1], m[2], m[3], m[4] + m[0] * x, m[5] + m[3] * y]; };
    const ctx = {
      canvas: el, setTransform(...next) { m = next; }, translate: move, scale(x, y) { m = [m[0] * x, 0, 0, m[3] * y, m[4], m[5]]; },
      save() { kept.push(m); }, restore() { m = kept.pop(); }, fillRect() {}, clearRect() { el.drawn = []; }, createLinearGradient: () => ({ addColorStop() {} }),
      drawImage(from, ...n) {
        const [sx, sy, sw, sh, dx, dy, dw, dh] = n.length === 8 ? n : [0, 0, from.width, from.height, ...n];
        el.drawn.push({ from, sx, sw, rows: [sy, sy + sh], x: [m[0] * dx + m[4], m[0] * (dx + dw) + m[4]], to: [m[3] * dy + m[5], m[3] * (dy + dh) + m[5]] });
      },
    };
    el.getContext = () => ctx;
    sheets.push(el);
    return el;
  };
  return { sheets, doc: { createElement: (tag) => (tag === 'canvas' ? canvas() : { tag }) } };
}
/** Where row `row` of the picture `from` lies on a canvas, in rows of the finished frame. */
const rowOn = (el, from, row) => el.drawn.filter((d) => d.from === from && row >= Math.min(...d.rows) && row <= Math.max(...d.rows))
  .map((d) => ((d.to[0] + ((row - d.rows[0]) / (d.rows[1] - d.rows[0])) * (d.to[1] - d.to[0])) / el.height) * 1920);
const near = (got, want) => assert.ok(got.some((y) => Math.abs(y - want) < 0.6), `${got.map((y) => y.toFixed(1))} for ${want}`);

test('his picture on a canvas lies where the finished video has it, and the punch-in grows round his face', () => {
  const { doc } = page();
  const video = { videoWidth: 540, videoHeight: 960 }; // the light copy of his take
  const sheet = Object.assign(doc.createElement('canvas'), { width: 540, height: 960 });
  drawHis(sheet.getContext('2d'), video, LOW);
  assert.equal(LOW.shift, 308);
  near(rowOn(sheet, video, 480), 960 + 308); // the middle row of the take
  sheet.drawn = [];
  drawHis(sheet.getContext('2d'), video, LOW, { zoom: 1.12 });
  const face = LOW.faceAt * 1920;
  near(rowOn(sheet, video, 0.4 * 960), face);
  near(rowOn(sheet, video, 480), face + 1.12 * (960 + 308 - face));
  assert.deepEqual(sheet.drawn[0].x.map(Math.round), [-32, 572], 'as wide on both sides');
});

test('a wide take fills the frame with its middle, as the join cuts it', () => {
  const { doc } = page();
  const video = { videoWidth: 1920, videoHeight: 1080 };
  const sheet = Object.assign(doc.createElement('canvas'), { width: 540, height: 960 });
  drawHis(sheet.getContext('2d'), video, { shift: 0, faceAt: 0.5 });
  assert.deepEqual([Math.round(sheet.drawn[0].sx), Math.round(sheet.drawn[0].sw), sheet.drawn[0].rows], [656, 608, [0, 1080]]);
});

test('his wall above him: the rows over his hair mirrored, back and forth where the gap is taller, softer towards the top', () => {
  const video = { videoWidth: 1080, videoHeight: 1920 };
  /** Where row `row` of his picture stands in the wall above him, and how many softer copies lie on it. */
  const wallOf = (place) => {
    const { sheets, doc } = page();
    const sheet = Object.assign(doc.createElement('canvas'), { width: 540, height: 960 });
    drawHis(sheet.getContext('2d'), video, place, { wall: createWall(doc) });
    const wall = sheets.find((el) => el !== sheet && el.drawn.some((d) => d.from === video));
    assert.ok(sheet.drawn.some((d) => d.from === wall && d.to[0] === 0 && Math.abs(d.to[1] - place.shift / 2) < 1), 'over the gap');
    return { at: (row) => rowOn(wall, video, row).map((y) => (y / 1920) * place.shift), softer: wall.drawn.filter((d) => d.from !== video).length };
  };
  assert.deepEqual(wallRows(LOW.shift, LOW.hairAt - LOW.shift), { rows: 308, times: 1 });
  const once = wallOf(LOW);
  near(once.at(0), 308);
  near(once.at(100), 208);
  assert.equal(once.softer, WALL_SOFTER.length);
  // hair near the top edge: fewer rows, up and down again
  const high = wallOf({ ...LOW, hairAt: LOW.shift + 124 });
  near(high.at(0), 308);
  near(high.at(100), 208);
  near(high.at(0), 108);
  near(high.at(100), 8);
});

test('softer towards the top: nothing of the soft copy at his picture, all of it at the edge of the frame', () => {
  for (const step of WALL_SOFTER) {
    const up = Array.from({ length: 11 }, (_, i) => softAt(step, i / 10));
    assert.equal(up[0], 0);
    assert.equal(up[10], 1);
    assert.ok(up.every((v, i) => i === 0 || v >= up[i - 1]));
  }
});

function player({ picture = true } = {}) {
  const { sheets, doc } = page();
  const vars = {};
  const listeners = {};
  const video = { videoWidth: picture ? 1080 : 0, videoHeight: 1920, readyState: picture ? 4 : 1, seeking: false, poster: '', put: [], before(el) { video.put.push(el); el.parentNode = box; },
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); }, requestVideoFrameCallback: (fn) => { video.next = fn; return 1; } };
  const box = { style: { setProperty: (name, value) => { vars[name] = value; } }, ownerDocument: doc };
  const state = { place: null };
  const stage = createHisStage({ box: () => box, video: () => video, place: () => state.place, signal: new AbortController().signal });
  return { stage, state, vars, video, sheets, emit: (type) => (listeners[type] ?? []).forEach((fn) => fn({})) };
}

test('the player moves his picture as far as the video does and grows it round his face; nothing is drawn while nothing is above him', () => {
  const p = player();
  p.stage.draw();
  assert.deepEqual([p.vars['--his-down'], p.vars['--his-face'], p.video.put.length], ['0%', '50%', 0], 'nothing is known of him');
  p.state.place = { shift: 0, faceAt: 0.47, hairAt: 609 };
  p.stage.draw();
  assert.deepEqual([p.vars['--his-down'], p.vars['--his-face'], p.video.put.length], ['0%', '47%', 0]);
  p.state.place = LOW;
  p.stage.draw();
  assert.deepEqual([p.vars['--his-down'], p.vars['--his-face']], ['16.042%', '56.042%']);
  const [wall] = p.video.put;
  assert.equal(wall.className, 'his-wall');
  assert.ok(wall.drawn.length > 0, 'his wall is under it');
  p.state.place = { shift: 0, faceAt: 0.47, hairAt: 609 };
  p.stage.draw();
  assert.equal(wall.gone, true, 'what stood above him is gone, and so is the wall');
});

test('the wall follows the picture: on every frame he plays and on every second he goes to, and not before there is a picture', () => {
  const p = player({ picture: false });
  p.state.place = LOW;
  p.stage.draw();
  const [wall] = p.video.put;
  assert.equal(wall.drawn.length, 0);
  Object.assign(p.video, { videoWidth: 1080, readyState: 4 });
  const drawnBy = (act) => { wall.drawn = []; act(); return wall.drawn.length > 0; };
  assert.ok(drawnBy(() => p.emit('loadeddata')));
  assert.ok(drawnBy(() => p.emit('seeked')));
  assert.ok(drawnBy(() => p.video.next()));
  assert.ok(drawnBy(() => p.video.next()), 'and the frame after it');
});
