// "Show something real over the words": how a file fills its place and how large a print hangs above his head
// (public/v5/features/edit/over.shape.js, read by the video and by the player). Only measures, nothing is encoded here; the real
// pieces: over-words-piece.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { insertCardBox } from '../src/media/insert-overlay.js';
import { fillAbove, fillOf, printOf } from '../public/v5/features/edit/over.shape.js';

const zone = insertCardBox({ safeTop: defaultSettings().production.safeArea.top, headTopY: 745 });

test('how a file fills its place: cut when little is lost, else whole; a long page from its top; an AI file never cut', () => {
  const full = { w: 1080, h: 1920 };
  assert.deepEqual(fillOf({ iw: 1080, ih: 1920 }, full), { fit: false, focus: 0.5 });
  assert.deepEqual(fillOf({ iw: 1080, ih: 2400 }, full), { fit: false, focus: 0.5 }, 'a phone screen, 20:9');
  assert.deepEqual(fillOf({ iw: 1920, ih: 1080 }, full), { fit: true });
  assert.deepEqual(fillOf({ iw: 1000, ih: 1000 }, full), { fit: true });
  assert.deepEqual(fillOf({ iw: 1080, ih: 5200 }, full), { fit: false, focus: 0 });
  assert.deepEqual(fillOf({ iw: 1080, ih: 1920 }, full, true), { fit: true });
  assert.deepEqual(fillOf({ iw: 1080, ih: 5200 }, full, true), { fit: true });
});

test('in the half above him a picture too tall for it is as wide as the video and goes once from its top to its end', () => {
  const half = { w: 1080, h: 1100 };
  for (const [iw, ih, way] of [[1080, 1920, 820], [720, 1600, 1300], [900, 1200, 340]]) {
    const at = (seconds, t) => fillAbove({ iw, ih }, half, { seconds, at: t });
    const all = Array.from({ length: 8 * 30 + 1 }, (_, k) => at(8, k / 30));
    assert.ok(all.every((f) => f.fit === false && f.glide.way === way), `${iw}x${ih}: never whole as a strip`);
    const down = all.map((f) => f.focus * way);
    assert.deepEqual([down[0], down[24], down[8 * 30 - 24], down.at(-1)], [0, 0, way, way], 'it stands still at its top and at its end');
    const steps = down.slice(1).map((y, k) => y - down[k]);
    assert.ok(Math.min(...steps) >= 0 && Math.max(...steps) <= 12, `down only, and never quicker than he can read: ${Math.max(...steps)} px a frame`);
  }
  assert.deepEqual(fillAbove({ iw: 1080, ih: 1920 }, half, { seconds: 4, at: 2 }), { fit: false, focus: 0 }, 'too short to be read on the way: its top');
  assert.deepEqual(fillAbove({ iw: 1080, ih: 1920 }, half, { seconds: 1, at: 1 }), { fit: false, focus: 0 });
  assert.deepEqual(fillAbove({ iw: 1080, ih: 5200 }, half, { seconds: 8, at: 7 }), { fit: false, focus: 0 }, 'a long page: its top');
});

test('what fits the part above him at the width of the video stands whole, no side of it is cut; what plays or was made with AI is never moved', () => {
  const half = { w: 1080, h: 1100 };
  for (const [iw, ih] of [[1920, 1080], [1000, 1000]]) assert.deepEqual(fillAbove({ iw, ih }, half, { seconds: 8, at: 4 }), { fit: true });
  for (const [iw, ih] of [[1000, 1250]]) assert.deepEqual(fillAbove({ iw, ih }, half, { seconds: 8, at: 4 }), fillOf({ iw, ih }, half));
  const phone = { iw: 1080, ih: 1920 };
  assert.deepEqual(fillAbove(phone, half, { seconds: 8, moving: true }), { fit: true }, 'on a clip two things would move at once');
  assert.deepEqual(fillAbove(phone, half, { seconds: 8, whole: true }), { fit: true }, 'the mark of its maker stays in the picture');
});

test('the print is as large as the free space above his head allows, and never leaves it, turned as it hangs', () => {
  const turned = ({ hole }) => ({ w: (hole.w + 44) * Math.cos(Math.PI / 90) + (hole.h + 44) * Math.sin(Math.PI / 90), h: (hole.w + 44) * Math.sin(Math.PI / 90) + (hole.h + 44) * Math.cos(Math.PI / 90) });
  for (const size of [{ iw: 1920, ih: 1080 }, { iw: 1000, ih: 1000 }, { iw: 1080, ih: 1920 }, { iw: 4000, ih: 700 }]) {
    const print = printOf(zone, size);
    const outer = turned(print);
    assert.ok(outer.w <= zone.w + 3 && outer.h <= zone.h + 3, `${JSON.stringify(size)}: ${JSON.stringify(outer)}`);
    assert.ok(outer.w > zone.w - 6 || outer.h > zone.h - 6, 'as large as it fits');
    assert.ok(Math.abs(print.hole.h - print.hole.w / Math.max(0.8, size.iw / size.ih)) <= 1.1, 'its own shape, to the even pixel');
  }
  assert.ok(Math.abs(printOf(zone, { iw: 1080, ih: 1920 }, true).hole.w / printOf(zone, { iw: 1080, ih: 1920 }, true).hole.h - 0.5625) < 0.02, 'an AI file keeps its shape');
});

test('what stands on the picture itself: "AI-generated", the site of a web page, else nothing', async () => {
  const { labelOf } = await import('../src/content/line-facts.js');
  assert.equal(labelOf({ kind: 'generated_image', origin: 'generated' }), 'AI-generated');
  assert.equal(labelOf({ kind: 'page_still', origin: 'web_capture', attribution: 'The Example Times — https://www.example-times.org/2026/a-long-story' }), 'example-times.org');
  assert.equal(labelOf({ kind: 'page_still', origin: 'web_capture', attribution: `example.org — https://example.org/${'x'.repeat(170)}…` }), 'example.org', 'a cut-off address still has its site');
  assert.equal(labelOf({ kind: 'page_still', origin: 'web_capture', attribution: '' }), null);
  assert.equal(labelOf({ kind: 'screenshot', origin: 'user_upload', attribution: 'Me — https://example.org' }), null);
  assert.equal(labelOf(null), null);
});
