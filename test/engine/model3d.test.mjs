// model3d.test.mjs - E1 step R1, the PURE half of templates/model3d.js (one real CC0 model in studio light) and its place in the shot rules: the camera fit, the pose, the lint of
// params.object / params.bg and the /models route of the server. Nothing here renders; the pixels are browser.model3d.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { specifiers } from '../../src/reels/engine/lib/importgraph.mjs';
import { TEMPLATES, templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { matchesShotTemplate } from '../../src/reels/engine/lib/shot-profile.mjs';
import { OBJECT_IDS } from '../../src/reels/engine/lib/object-pick.mjs';
import { loadTemplate, templateText, code, PURE } from './helpers/template.mjs';
import { shotCopy } from './helpers/shot.mjs';

let loaded;
const load = () => (loaded ??= loadTemplate('model3d'));
const BOXES = { wide: [400, 160, 300], tall: [150, 400, 150], cube: [300, 300, 300], flat: [400, 60, 260] };   // a laptop, a lamp, a crate, a clipboard
const lint = (S) => lintSpec(S, { range: [0, 8] }).errors.map((e) => `${e.code}`);
const withParams = (params) => (r) => { r.beats[0].params = params; delete r.beats[0].hero; return r; };

test('the camera fit: at the worst point of the orbit the box fills 84 % of the frame width or 62 % of its height, and never more; never under 55 % of width on a wide object', async () => {
  const m = await load();
  for (const [name, size] of Object.entries(BOXES)) {
    const d = m.fitDistance(size), ty = size[1] * 0.45;
    let worst = 0, narrow = 1;
    for (let i = 0; i <= 60; i++) {
      const u = i / 60, e = m.extent(size, m.SWING.az[0] + (m.SWING.az[1] - m.SWING.az[0]) * u, m.SWING.elev[0] + (m.SWING.elev[1] - m.SWING.elev[0]) * u, d, ty);
      worst = Math.max(worst, e.x / m.FILL.x, e.y / m.FILL.y); narrow = Math.min(narrow, e.x);
    }
    assert.ok(worst <= 1.0005 && worst >= 0.95, `${name}: worst ${worst}`);          // at most the frame share, and close to it (a tight fit, not a tiny object)
    if (name === 'wide' || name === 'cube') assert.ok(narrow >= 0.55, `${name}: narrowest width ${narrow}`);
  }
});

test('the pose: the landing is over before frame 0, the camera moves on every frame of the beat, and an event pops the object by at most 4 %', async () => {
  const m = await load(), DUR = 5, F = 1 / 30;
  const p0 = m.pose(0, DUR);
  assert.ok(Math.abs(p0.drop) < 1 && Math.abs(p0.scale - 1) < 0.01, `frame 0 drop ${p0.drop} scale ${p0.scale}`);
  for (let i = 0; i < DUR * 30; i++) {
    const a = m.pose(i * F, DUR), b = m.pose((i + 1) * F, DUR);
    assert.ok(Math.abs(b.az - a.az) > 1e-5, `still camera at frame ${i}`);
  }
  assert.equal(m.pose(0, DUR).az, m.pose(0, DUR, []).az);
  let top = 1;
  for (let t = 1; t < 1.6; t += 0.01) top = Math.max(top, m.pose(t, DUR, [1]).scale);
  assert.ok(top > 1.005 && top <= 1.04 + 1e-9, `pop peak ${top}`);
  assert.deepEqual(m.pose(2.2, DUR, [1]), m.pose(2.2, DUR, [1]), 'a pure function of t');
});

test('the scene: paper theme, own name, pure source, only engine/ imports and the two loaders, and the shot lint knows it', async () => {
  const m = await load(), src = templateText('model3d'), pages = new Set(fs.readdirSync(PAGE_DIR).map((f) => `engine/${f}`));
  assert.equal(m.default.id, 'model3d'); assert.equal(m.default.theme, 'paper');
  for (const re of PURE) assert.ok(!re.test(code(src)), String(re));
  const ok = new Set([...pages, 'three/addons/loaders/GLTFLoader.js', 'three/addons/loaders/RGBELoader.js']);
  for (const s of specifiers(src)) assert.ok(ok.has(s), s);
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|eval\s*\(|new Function/.test(code(src)), 'no network or code from text');
  assert.ok(TEMPLATES.includes('model3d'));
  assert.deepEqual(templateSource('model3d', { beatId: 'm-1' }).match(/id: '[a-z0-9-]+'/g), ["id: 'm-1'"]);
  assert.equal(matchesShotTemplate(templateSource('model3d', { beatId: 'x9' })), 'model3d');
});

test('shot lint: a known object passes; an unknown object, no object, a path, or a bad bg is SHOT-PARAMS', (t) => {
  const scene = () => templateSource('model3d', { beatId: 'b1' });
  const go = (params) => lint(shotCopy(t, withParams(params), () => scene()));
  assert.deepEqual(go({ object: 'classic_laptop' }), []);
  assert.deepEqual(go({ object: 'fire_alarm', bg: 'white' }), []);
  for (const bad of [{}, { object: 'no_such_model' }, { object: '../x' }, { object: 7 }, { object: 'classic_laptop', bg: 'black' }, { object: 'classic_laptop', bg: 3 }, 'classic_laptop']) {
    assert.deepEqual(go(bad), ['SHOT-PARAMS'], JSON.stringify(bad));
  }
  assert.ok(OBJECT_IDS.length >= 16);
});

test('the server serves /models/<id>/... from the models folder only, with the right types, and refuses anything that escapes it', async () => {
  const { startServer } = await import('../../src/reels/engine/lib/server.mjs');
  const { MODELS_DIR } = await import('../../src/reels/engine/lib/paths.mjs');
  assert.ok(fs.existsSync(`${MODELS_DIR}/classic_laptop/classic_laptop_1k.gltf`));
  const S = { dir: MODELS_DIR, raw: {}, allowOutside: false, rel: (p) => p };
  const { port, close } = await startServer({ S, pageSpec: {}, cache: {} });
  try {
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`);
    const g = await get('/models/classic_laptop/classic_laptop_1k.gltf');
    assert.equal(g.status, 200); assert.match(g.headers.get('content-type'), /gltf/);
    assert.equal((await get('/models/classic_laptop/classic_laptop.bin')).status, 200);
    assert.equal((await get('/models/classic_laptop/textures/nothing.jpg')).status, 404);
    for (const p of ['/models/../manifest.json', '/models/%2e%2e/%2e%2e/package.json', '/models/classic_laptop/..%5c..%5cmanifest.json']) assert.notEqual((await get(p)).status, 200, p);
    assert.equal((await get('/models/manifest.json')).status, 200);                 // data of the same folder: fine, it is the licence record
  } finally { close(); }
});

test('the crop rectangle: inside the frame, holds the object on every point of the orbit, and is much smaller than the frame (what a desk crops the clip to)', async () => {
  const m = await load();
  for (const [name, size] of Object.entries(BOXES)) {
    const d = m.fitDistance(size), c = m.cropRect(size, d), ty = size[1] * 0.45;
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1080 && c.y + c.h <= 1920 && c.w > 0 && c.h > 0, `${name}: ${JSON.stringify(c)}`);
    for (let i = 0; i <= 30; i++) {
      const u = i / 30, e = m.extent(size, m.SWING.az[0] + (m.SWING.az[1] - m.SWING.az[0]) * u, m.SWING.elev[0] + (m.SWING.elev[1] - m.SWING.elev[0]) * u, d, ty);
      const L = ((e.x0 + 1) / 2) * 1080, R = ((e.x1 + 1) / 2) * 1080, T = ((1 - e.y1) / 2) * 1920, B = ((1 - e.y0) / 2) * 1920;
      assert.ok(L >= c.x && R <= c.x + c.w && T >= c.y && B <= c.y + c.h, `${name} u=${u}`);
    }
    assert.ok(c.w * c.h < 0.6 * 1080 * 1920, `${name}: crop ${c.w}x${c.h}`);
  }
});

test('glass in a model is drawn as clear glass (the glTF colour map has no alpha: it was a black disc on the alarm clock and the cameras)', () => {
  const src = templateText('model3d');
  assert.ok(/\/glass\/i\.test\(m\.name/.test(src) && /m\.map = null/.test(src) && /m\.opacity = 0\.12/.test(src) && /m\.depthWrite = false/.test(src));
});

test('the shadow is the soft one of compare3d / gauge3d with a contact shadow, and it stays inside the frame: the shadow reach is 8 % of the height, the worst boxes still end inside 0.99 of the half-frame on the whole orbit', async () => {
  const m = await load(), src = templateText('model3d');
  for (const re of [/VSMShadowMap/, /shadow\.radius = 8/, /contactShadow\(size\[0\]/, /hero\.add\(contact\)/, /key\.position\.set\(KEY\.x, KEY\.y, KEY\.z\)/]) assert.ok(re.test(src), String(re));
  assert.ok(m.shadowPad(300) <= 31 && m.KEY.y > 4 * Math.abs(m.KEY.x), 'a high key, a short sideways reach');
  for (const size of [[400, 300, 300], [400, 200, 250], [300, 400, 200], [400, 400, 400], [250, 400, 250]]) {
    const dist = m.fitDistance(size), ty = size[1] * 0.45;
    for (let i = 0; i <= 24; i++) {
      const u = i / 24, e = m.extent(size, m.SWING.az[0] + (m.SWING.az[1] - m.SWING.az[0]) * u, m.SWING.elev[0] + (m.SWING.elev[1] - m.SWING.elev[0]) * u, dist, ty, { pad: m.shadowPad(size[1]) });
      assert.ok(e.x1 <= 0.99 && e.x0 >= -0.99, `${size}: the shadow reaches ${e.x1.toFixed(3)} / ${e.x0.toFixed(3)} at step ${i}`);
    }
  }
});

test('the cut-out view: a small calm turn seen from above, higher for a thing that lies flat; the other backgrounds keep their orbit', async () => {
  const m = await load();
  assert.equal(m.swingFor('white', BOXES.wide), m.SWING);
  assert.equal(m.swingFor('paper', BOXES.flat), m.SWING);
  assert.deepEqual(m.swingFor('none', BOXES.wide), { az: [-0.18, 0.12], elev: [0.45, 0.45] });
  assert.deepEqual(m.swingFor('none', [400, 40, 260]).elev, [0.95, 0.95]);
  const sw = m.swingFor('none', BOXES.wide);
  assert.equal(m.pose(0, 4, [], sw).elev, 0.45);
  assert.ok(m.pose(4, 4, [], sw).az - m.pose(0, 4, [], sw).az < 0.31, 'no turntable');
  assert.ok(m.CUT_KEY.x < 0 && m.CUT_KEY.y > Math.abs(m.CUT_KEY.x), 'the light comes from the upper left');
});

test('the cut-out view fits and crops like the orbit does', async () => {
  const m = await load();
  for (const size of Object.values(BOXES)) {
    const swing = m.swingFor('none', size), d = m.fitDistance(size, { swing }), c = m.cropRect(size, d, swing), ty = size[1] * 0.45;
    for (const az of swing.az) {
      const e = m.extent(size, az, swing.elev[0], d, ty);
      assert.ok(e.x <= m.FILL.x + 0.001 && e.y <= m.FILL.y + 0.001, `${size}: ${e.x} ${e.y}`);
      assert.ok(((e.x0 + 1) / 2) * 1080 >= c.x && ((e.x1 + 1) / 2) * 1080 <= c.x + c.w, `${size}: crop ${JSON.stringify(c)}`);
    }
  }
});

test('see-through: no background and no floor; wall things have no floor on any background; the binder is drawn once; the camera looks at the object\'s middle', () => {
  const src = templateText('model3d');
  assert.ok(/if \(!cut\) scene\.background =/.test(src), 'no background when see-through');
  assert.ok(/if \(!cut && !WALL\.includes\(object\)\) \{[\s\S]{0,200}contactShadow/.test(src), 'blob and ground only for things that stand, and never in a cut-out');
  assert.ok(/WALL = \['security_camera_01', 'fire_alarm'\]/.test(src));
  assert.ok(/binder_notebook: 'binder_notebook_closed'/.test(src));
  assert.ok(/cam\.lookAt\(0, 0, 0\)/.test(src), 'the object was moved down by ty: looking at (0, ty, 0) drew it lower than cropRect says');
});

test('shot lint: bg "none" passes', (t) => {
  assert.deepEqual(lint(shotCopy(t, withParams({ object: 'classic_laptop', bg: 'none' }), () => templateSource('model3d', { beatId: 'b1' }))), []);
});
