// browser.repair.test.mjs - P06 C2 (plan section 4 "Tests FIRST (KIT)", the BROWSER half, step S5): the repair3d scene in a real page. Takes the render lock, one chrome at a time
// (the lead runs it; nothing else in the suite starts a browser for this scene). The pure half (pose, geometry, contact frame) is repair3d.test.mjs.
//  1. stills around the contact: 1 s and 1 frame before, the contact frame, 1 frame and 1 s after. They are the pictures the creator reviews (set REPAIR_STILLS_DIR to keep them).
//     The page boots clean, the frame is light (theme paper: never a dark frame) and every still is a different picture.
//  2. seek-safety: the md5 of the decoded pixels of a window of frames rendered forward, in one session, equals the md5 of the same frames rendered in REVERSE order with a
//     jump to the end of the reel before each seek (random access), in a fresh session.
// Fixture: one 5 s paper beat on the repair3d template (neutral part, no brand, no face), contact at 2.5 s = frame 75 (on the 30 fps grid; contactFrame() is pinned in repair3d.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { frameRgb, mad } from './helpers/range-fixture.mjs';

const FPS = 30, SEAT = 2.5, DUR = 5, CONTACT = Math.round(SEAT * FPS);       // 75
const MOUTH = path.join(HERE, 'fixtures', 'mouth.json');
const STILLS = [['seat-1s', CONTACT - FPS], ['seat-1f', CONTACT - 1], ['seat', CONTACT], ['seat+1f', CONTACT + 1], ['seat+1s', CONTACT + FPS]];
const WINDOW = [CONTACT - 30, ...Array.from({ length: 13 }, (_, i) => CONTACT - 6 + i), CONTACT + 30];   // a far frame, 6 either side of the contact, a far frame after
const MIN_LUMA = 110;                                                          // a cream paper frame is ~230; a dark frame is ~30
const run = (S, fn) => withSession(S, { gpu: 'swiftshader', mouthFile: path.join(work, 'mouth.json'), owner: 'reel engine runner (tests)' }, fn);   // the copy inside the spec folder: the server refuses a mouth file outside it

const work = makeTmp(test, 'repair-fx-');
const specFile = (() => {
  fs.mkdirSync(path.join(work, 'scenes'));
  fs.writeFileSync(path.join(work, 'scenes', 'rp.js'), templateSource('repair3d', { beatId: 'rp' }));
  fs.copyFileSync(MOUTH, path.join(work, 'mouth.json'));
  const spec = {
    version: 1, title: 'repair3d fixture', fps: FPS, duration: DUR, size: [1080, 1920],
    mouth: { schedule: 'mouth.json' },
    scenes: { rp: 'scenes/rp.js' },
    chapters: [{ id: 'one', a: 0, b: DUR, label: '// 01 - repair' }],
    counter: [{ t: 0, text: 'REPAIR 1' }],
    transition: { type: 'cut', dur: 0 },
    beats: [{ id: 'r1', a: 0, b: DUR, theme: 'paper', scene: 'rp', params: { seatT: SEAT, color: '#E8590C' }, events: [SEAT],
      headline: { words: [{ w: 'slide', t: 0.1, key: true }, { w: 'and', t: 0.5 }, { w: 'latch', t: 0.9 }] }, pose: 'point_viewer', poseEvents: [[0.5, 'thumbs_up'], [1.0, 'count_1']] }],
  };
  const f = path.join(work, 'repair.spec.json');
  fs.writeFileSync(f, JSON.stringify(spec));
  return f;
})();
const S = loadSpec(specFile);

const stillsDir = process.env.REPAIR_STILLS_DIR ? path.resolve(process.env.REPAIR_STILLS_DIR) : path.join(work, 'stills');
fs.mkdirSync(stillsDir, { recursive: true });

const pngPath = (name) => path.join(stillsDir, `repair-${name}.png`);
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
const meanLuma = (rgb) => { let s = 0, n = 0; for (let i = 0; i + 2 < rgb.length; i += 3 * 97) { s += 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]; n++; } return s / n; };
/** seek to frame f and write its png; returns the md5 of the decoded pixels */
async function grab(s, f, name) {
  await s.seek(f / FPS);
  const file = pngPath(name);
  fs.writeFileSync(file, await s.shot());
  return { file, md5: md5(frameRgb(file, 0)) };
}

test('stills at seat-1 s / seat-1 frame / seat / seat+1 frame / seat+1 s: the page is clean, the frame is light paper, every still differs, the part moves before the contact', async () => {
  const got = {};
  await run(S, async (s) => {
    for (const [name, f] of STILLS) got[name] = await grab(s, f, name);
    await s.seek(CONTACT / FPS);
    const r = await s.report();
    assert.equal(r.id, 'r1'); assert.equal(r.theme, 'paper', 'the repair beat is a paper frame');
    assert.deepEqual(s.logs.filter((l) => /PAGEERROR|HTTP 4/.test(l)), [], 'page errors or 404s');
  });
  for (const [name] of STILLS) assert.ok(meanLuma(frameRgb(got[name].file, 0)) >= MIN_LUMA, `${name}: a dark frame (mean luma ${meanLuma(frameRgb(got[name].file, 0)).toFixed(0)} < ${MIN_LUMA})`);
  assert.equal(new Set(STILLS.map(([name]) => got[name].md5)).size, STILLS.length, 'two stills are the same picture');
  const before = mad(frameRgb(got['seat-1s'].file, 0), frameRgb(got['seat'].file, 0));
  assert.ok(before > 0.3, `the part barely moves between 1 s before and the contact (mad ${before.toFixed(3)})`);
});

test('seek-safety: the pixel md5 of a window around the contact, rendered forward, equals the same frames rendered in reverse order with a jump to the end before each seek', async () => {
  const fwd = new Map(), rev = new Map();
  await run(S, async (s) => { for (const f of WINDOW) fwd.set(f, (await grab(s, f, `fwd-${f}`)).md5); });
  await run(S, async (s) => {
    for (const f of [...WINDOW].reverse()) { await s.seek((DUR * FPS - 1) / FPS); rev.set(f, (await grab(s, f, `rev-${f}`)).md5); }
  });
  for (const f of WINDOW) assert.equal(rev.get(f), fwd.get(f), `frame ${f}: reverse random-access differs from forward`);
  assert.ok(new Set(fwd.values()).size >= WINDOW.length - 1, 'the window must be a window of different pictures, or the equality proves nothing');
});
