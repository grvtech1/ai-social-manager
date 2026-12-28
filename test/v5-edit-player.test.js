// Play on Edit plays the edit (public/v5/features/edit/player.route.js): it goes from part to part of the join's own plan, the time beside it is the video's, and the word
// that is spoken is marked. The real route on a stand-in page and a stand-in video (v5-edit-route-kit.js), made-up words of half a second each.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TAKE_ID, WORDS, fakeVideo, open } from './v5-edit-route-kit.js';

/** What plays of the recording: seconds 10 to 16, then 2 to 6 at 1.25 (a point he moved to the front): 9.2 s of video. */
const PARTS = [{ in: 10, out: 16, at: 0, rate: 1 }, { in: 2, out: 6, at: 6, rate: 1.25 }].map((p) => ({ takeId: TAKE_ID, ...p }));
const inVideo = (second) => { const p = PARTS.find((x) => second >= x.in && second < x.out); return p ? p.at + (second - p.in) / p.rate : null; };
const plan = ({ rev }) => ({
  rev, seconds: 9.2, pace: 1, lines: [], pieces: PARTS,
  takes: [{ id: TAKE_ID, starts: WORDS.map((w) => inVideo(w.start)), ends: WORDS.map((w) => inVideo(w.start) === null ? null : inVideo(w.start) + (w.end - w.start)) }],
});
/** The words that carry the mark, as the page has it. */
function marks(page) {
  const on = new Set();
  for (const w of WORDS.keys()) page.node(`.tx [data-w="${w}"]`).classList = { add: (c) => { if (c === 'now') on.add(w); }, remove: (c) => { if (c === 'now') on.delete(w); }, toggle() {}, contains: () => false };
  return () => [...on];
}
const wordAt = (second) => WORDS.findLastIndex((w) => w.start <= second + 1e-6);

test('Play goes through the parts of the plan in their order, each at its rate, and stops at the end of the last one', async (t) => {
  const video = fakeVideo();
  const page = await open(t, { video, plan });
  const time = () => page.text('#e-vt');
  assert.equal(time(), '0:00 / 0:09');
  await page.click({}, { id: 'e-play' });
  assert.deepEqual([video.paused, video.currentTime, video.playbackRate], [false, 10, 1]);
  video.currentTime = 13.2;
  page.runFrames();
  assert.equal(time(), '0:03 / 0:09');
  assert.equal(Math.round(parseFloat(page.node('#e-ph').attrs.x1)), 55, 'the timeline shows the recording');
  assert.ok(Math.abs(parseFloat(page.node('#e-pg').attrs.width) - (3.2 / 9.2) * 100) < 0.01);
  video.currentTime = 15.99;
  page.runFrames();
  assert.deepEqual([video.currentTime, video.playbackRate], [2, 1.25], 'over what is left out, to the part that comes next in the video');
  video.currentTime = 4.5;
  page.runFrames();
  assert.equal(time(), '0:08 / 0:09');
  video.currentTime = 6.01;
  page.runFrames();
  assert.equal(video.paused, true);
  assert.equal(time(), '0:09 / 0:09');
  await page.click({}, { id: 'e-play' });
  assert.equal(video.currentTime, 10, 'from the top again');
});

test('the word that is spoken is marked in the text, and keeps its mark when the text is drawn again', async (t) => {
  const video = fakeVideo();
  const page = await open(t, { video, plan });
  const marked = marks(page);
  await page.click({ tab: 'cuts' });
  await page.click({ tab: 'all' });
  assert.deepEqual(marked(), [], 'nothing before Play');
  await page.click({}, { id: 'e-play' });
  for (const second of [10.1, 11.3, 12.6]) {
    video.currentTime = second;
    page.runFrames();
    assert.deepEqual(marked(), [wordAt(second)]);
  }
  page.node(`.tx [data-w="${wordAt(12.6)}"]`).classList.remove('now'); // drawn anew: a fresh word has no mark
  await page.click({ tab: 'cuts' });
  await page.click({ tab: 'all' });
  assert.deepEqual(marked(), [wordAt(12.6)]);
});

test('the line on the timeline stays where he is when the timeline is drawn again', async (t) => {
  const video = fakeVideo();
  const page = await open(t, { video, plan });
  video.currentTime = 12;
  delete page.node('#e-ph').attrs.x1; // drawn anew: a fresh line stands at the start
  await page.click({ w: '3' });
  assert.equal(Math.round(parseFloat(page.node('#e-ph').attrs.x1)), 50);
});

test('while the times are an estimate the length beside Play says so', async (t) => {
  const page = await open(t, { video: fakeVideo() });
  assert.match(page.text('#e-vt'), /^0:00 \/ about 0:2\d$/);
});
