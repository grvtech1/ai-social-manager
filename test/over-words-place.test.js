// "Show something real over the words": how a file fills its place and how large a print hangs above his head
// (public/v5/features/edit/over.shape.js, read by the video and by the player). Only measures, nothing is encoded here; the real
// pieces: over-words-piece.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { insertCardBox } from '../src/media/insert-overlay.js';
import { fillOf, printOf } from '../public/v5/features/edit/over.shape.js';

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
