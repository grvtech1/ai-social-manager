// Typing and clicking drawn on the page clip: the text appears letter by letter inside the real
// field, the camera frames the field and then the button, the cursor clicks, the button's stamp
// lands beside it, key ticks and clicks are heard, and the clip is tagged "Re-creation".
import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { createPageScene, resolvePageSpec, toScreen } from '../src/media/page-motion.js';

const COLORS = { background: '#0B1020', surface: '#161E3A', primary: '#7C5CFF', accent: '#22D3EE', text: '#F5F7FF', muted: '#A9B1D6', warning: '#FBBF24', success: '#34D399', danger: '#F87171' };
const TIP = 'I may have information regarding this case.';
const WORDS = [['Submit', 40, 40, 70, 24, 0], ['a', 116, 40, 14, 24, 0], ['tip', 136, 40, 36, 24, 0]];
const META = {
  url: 'https://example.org/forms/tip', finalUrl: 'https://example.org/forms/tip', title: 'Submit a tip',
  css: { w: 450, h: 400 }, scale: 2, words: WORDS, blocks: [[30, 30, 300, 40]], images: [], pii: [],
  fields: [[40, 100, 360, 120, 'textarea', false]],
  buttons: [[40, 240, 100, 40, 'Submit']],
};

function still() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="800"><rect width="900" height="800" fill="#fff"/>`
    + WORDS.map(([, x, y, w, h]) => `<rect x="${x * 2}" y="${(y + 5) * 2}" width="${w * 2}" height="${(h - 10) * 2}" fill="#111"/>`).join('')
    + '<rect x="80" y="200" width="720" height="240" fill="#fff" stroke="#9aa0a6" stroke-width="2"/>'
    + '<rect x="80" y="480" width="200" height="80" rx="8" fill="#1a73e8"/></svg>';
  const img = new Resvg(svg).render();
  return { rgba: Buffer.from(img.pixels), w: img.width, h: img.height };
}

const FRAME = { w: 540, h: 960, safe: { x: 36, y: 60, w: 430, h: 780 } };

function scene(spec, duration = 8) {
  const resolved = resolvePageSpec({ meta: META, spec, sceneWords: null, duration });
  return { resolved, s: createPageScene({ still: still(), meta: META, resolved, frame: FRAME, duration, colors: COLORS }) };
}

/** Near-black pixels (typed text, caret) inside a page box on the frame at t. */
function darkIn(s, t, [x, y, w, h]) {
  const out = s.frameAt(t);
  const cam = s.cameraAt(t);
  const g = s.geometry;
  const [x0, y0] = toScreen(cam, g.focus, x, y);
  const [x1, y1] = toScreen(cam, g.focus, x + w, y + h);
  let n = 0;
  for (let py = Math.max(0, Math.round(g.view.y + y0)); py < Math.min(FRAME.h, Math.round(g.view.y + y1)); py += 1) {
    for (let px = Math.max(0, Math.round(g.view.x + x0)); px < Math.min(FRAME.w, Math.round(g.view.x + x1)); px += 1) {
      const o = (py * FRAME.w + px) * 4;
      if (out[o] < 90 && out[o + 1] < 90 && out[o + 2] < 90) n += 1;
    }
  }
  return n;
}

test('resolvePageSpec: the typing and the click on the page, framed by the camera, heard, and stamped beside the button', () => {
  const { resolved } = scene({ marks: [{ text: 'Submit a tip' }], type: { field: 0, text: TIP }, click: { text: 'Submit', stamp: { text: 'Submitted', kind: 'warn' } } });
  assert.deepEqual(resolved.missing, []);
  assert.ok(resolved.interaction.type && resolved.interaction.click);
  assert.ok(resolved.interaction.type.at > resolved.marks[0].at + resolved.marks[0].dur, 'typed after the highlight');
  assert.equal(resolved.cameraMarks.length, 3, 'the line, the field, the button');
  const stamp = resolved.stamps.find((s) => s.text === 'Submitted');
  assert.equal(stamp.side, 'right');
  assert.deepEqual(stamp.anchor, [40, 240, 100, 40]);
  const missing = scene({ type: { field: 4, text: TIP }, click: { text: 'Pay now' } }).resolved;
  assert.deepEqual(missing.missing, ['form field 5', 'Pay now']);
});

test('the typing (or a stamp) he names before the highlight\'s word still starts on its own word', () => {
  const sceneWords = [{ text: 'form', startRel: 1.0 }, { text: 'bhara', startRel: 1.4 }, { text: 'spam', startRel: 2.2 }, { text: 'Submit', startRel: 3.0 }, { text: 'tip', startRel: 4.0 }];
  const r = resolvePageSpec({ meta: META, spec: { marks: [{ text: 'Submit a tip', word: 'tip' }], stamps: [{ text: 'Spam', kind: 'ok', word: 'spam' }], type: { field: 0, text: TIP, word: 'bhara' } }, sceneWords, duration: 8 });
  assert.ok(Math.abs(r.marks[0].at - 3.95) < 1e-9, `the highlight on "tip" (${r.marks[0].at})`);
  assert.ok(Math.abs(r.interaction.type.at - 1.35) < 1e-9, `typing on "bhara", said earlier (${r.interaction.type.at})`);
  assert.ok(Math.abs(r.stamps[0].at - 2.15) < 1e-9, `the stamp on "spam", said earlier (${r.stamps[0].at})`);
  // The camera still frames them in the order they happen.
  assert.deepEqual(r.cameraMarks.map((m) => m.at), [...r.cameraMarks.map((m) => m.at)].sort((a, b) => a - b));
});

test('the text appears letter by letter inside the field; the cursor and the tag are drawn', () => {
  const { resolved, s } = scene({ type: { field: 0, text: TIP } });
  const type = resolved.interaction.type;
  const box = [40, 100, 360, 120];
  const a = darkIn(s, type.at + 0.4, box);
  const b = darkIn(s, type.at + 1.2, box);
  const c = darkIn(s, type.end + 0.3, box);
  assert.ok(a < b && b < c, `more of the text each time (${a}, ${b}, ${c})`);
  // The camera has the field in view while it is typed.
  const cam = s.cameraAt(type.at + 1);
  const [fx0, fy0] = toScreen(cam, s.geometry.focus, 40, 100);
  const [fx1, fy1] = toScreen(cam, s.geometry.focus, 400, 220);
  assert.ok(fx0 >= 0 && fy0 >= 0 && fx1 <= s.geometry.view.w && fy1 <= s.geometry.view.h, 'the field in view');
  // The tag, at the right end of the browser bar (never over the page): its dark pill on the light bar.
  const out = s.frameAt(2);
  const { card, sf } = s.geometry;
  const px = Math.round(card.x + card.w - 14 * sf - 5);
  const py = Math.round(card.y + card.bar / 2);
  const o = (py * FRAME.w + px) * 4;
  assert.ok(out[o] < 80 && out[o + 1] < 80 && out[o + 2] < 90, `the Re-creation tag is drawn (${out[o]},${out[o + 1]},${out[o + 2]})`);
  // Sounds: a click and the key ticks.
  assert.ok(s.sounds.some((x) => x.kind === 'click'));
  assert.ok(s.sounds.filter((x) => x.kind === 'key').length > 10);
});

test('without typing or a click the clip is as before: no cursor, no tag, no key ticks', () => {
  const { resolved, s } = scene({ marks: [{ text: 'Submit a tip' }] }, 4);
  assert.equal(resolved.interaction.type, null);
  assert.equal(resolved.interaction.click, null);
  assert.ok(!s.sounds.some((x) => x.kind === 'key' || x.kind === 'click'));
});

test('a highlight can be a glowing box (a button or link): drawn round the words in the brand colour, with a pop', () => {
  const { resolved, s } = scene({ marks: [{ text: 'Submit a tip', style: 'box' }] }, 4);
  assert.equal(resolved.marks[0].style, 'box');
  assert.ok(s.sounds.some((x) => x.kind === 'pop' && Math.abs(x.t - resolved.marks[0].at) < 1e-9), 'a pop as the box lands');
  const t = resolved.marks[0].at + 0.8;
  const out = s.frameAt(t);
  const cam = s.cameraAt(t);
  const g = s.geometry;
  // Just above the words' top edge (inside the box's border), the primary violet shows.
  const [x0, y0] = toScreen(cam, g.focus, 40, 40);
  const [x1] = toScreen(cam, g.focus, 172, 40);
  const px = Math.round(g.view.x + (x0 + x1) / 2);
  let violet = false;
  for (let dyy = 2; dyy < 22; dyy += 1) {
    const o = ((Math.round(g.view.y + y0) - dyy) * FRAME.w + px) * 4;
    if (out[o + 2] > 150 && out[o] < 200 && out[o + 1] < 150) violet = true;
  }
  assert.ok(violet, 'the box border shows above the words');
});
