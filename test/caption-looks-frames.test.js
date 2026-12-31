// The player against the finished video, 12 moments of a made-up clip in each moving look: boxes, strips and words at most 4 px apart on the
// 1080-wide frame. Needs FFmpeg; skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAss, captionKeyTerms } from '../src/media/captions.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot } from '../public/v5/features/edit/cap.sample.js';
import { LOOKS } from '../public/v5/features/edit/capfx/index.js';
import { importantOf } from '../public/v5/features/edit/capfx/important.js';
import { breakWidth } from '../public/v5/features/edit/capfx/layout.js';
import { lookTrack } from '../public/v5/features/edit/capfx/preview.js';
import { fxSvg } from '../public/v5/features/edit/capfx/write-svg.js';
import { apart, burnedFrames, drawnOf, inkBox, joined } from './caption-looks-frames-helpers.js';
import { clipCues, FRAME, settingsFor } from './caption-looks-fixture.js';

const PKG = { scenes: [{ narration: 'Aaj hum dekhenge.', beats: [{ word: 'paise' }] }] };
const words = (text) => text.split(/\s+/);
const onPage = (cues) => cues.map((c, k) => ({ k, from: c.start, to: c.end, words: c.wordTimes.map((w, i) => ({ k, text: words(c.text)[i], from: w.start, to: w.end })) }));
const PAPER = '#FBF6E9';
const GROWN = 7; // px round a word in which its own ink is looked for
/** 12 moments: in each of the six captions one while its first word comes in and one well into it. */
const moments = (cues) => cues.flatMap((c) => [c.start + 0.07, c.start + (c.end - c.start) * 0.62]).map((t) => Math.round(t * 30));

for (const style of Object.keys(LOOKS)) {
  test(`${style}: the player and the video are at most 4 px apart at 12 moments`, { skip: !ffmpegVersion() && 'no FFmpeg' }, async (t) => {
    const settings = settingsFor(style);
    const cues = clipCues(settings);
    const look = captionStyle(PKG, settings);
    const spot = captionSpot(PKG, settings);
    const { ass } = buildAss(cues, { settings, frame: FRAME, keyTerms: captionKeyTerms(PKG), important: look.important });
    const track = lookTrack(onPage(cues), { look, spot, measure: breakWidth });
    const numbers = moments(cues);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-'));
    try {
      const frames = await burnedFrames(dir, ass, numbers);
      let [worstBox, worstWord, compared] = [0, 0, 0];
      for (const n of numbers) {
        const at = n / 30;
        const i = track.indexAt(at);
        const drawn = drawnOf(String(fxSvg(track.frame(i, at).frame, 'check')));
        const frame = frames.get(n);
        for (const fill of new Set(drawn.paths.map((p) => p.fill).filter((f) => f === PAPER || f === look.colours.active))) {
          const wanted = joined(drawn.paths.filter((p) => p.fill === fill).map((p) => p.box));
          const seen = inkBox(frame, fill, { left: wanted.left - 20, top: wanted.top - 20, right: wanted.right + 20, bottom: wanted.bottom + 20 });
          assert.ok(seen, `${style} frame ${n}: nothing of ${fill} in the video`);
          worstBox = Math.max(worstBox, apart(wanted, seen));
          compared += 1;
        }
        for (const word of drawn.words) {
          const region = { left: word.box.left - GROWN, top: word.box.top - GROWN, right: word.box.right + GROWN, bottom: word.box.bottom + GROWN };
          // the marker's own box is of the same colour: a popped word stands on none
          const seen = inkBox(frame, word.fill, region);
          assert.ok(seen, `${style} frame ${n}: "${word.text}" is not in the video`);
          worstWord = Math.max(worstWord, apart(word.box, seen));
          compared += 1;
        }
      }
      t.diagnostic(`${style}: boxes and strips at most ${worstBox.toFixed(1)} px apart, words ${worstWord.toFixed(1)} px, ${compared} boxes of ink compared`);
      assert.ok(worstBox <= 4, `boxes ${worstBox}`);
      assert.ok(worstWord <= 4, `words ${worstWord}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

/** How many pixels of this colour stand in the box. */
function inkCount(frame, hex, { left, top, right, bottom }) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let count = 0;
  for (let y = Math.floor(top); y < Math.ceil(bottom); y += 1) {
    for (let x = Math.floor(left); x < Math.ceil(right); x += 1) {
      const i = (y * 1080 + x) * 3;
      count += Math.abs(frame[i] - rgb[0]) + Math.abs(frame[i + 1] - rgb[1]) + Math.abs(frame[i + 2] - rgb[2]) <= 40 ? 1 : 0;
    }
  }
  return count;
}

test('pop: while a word springs no other word moves or loses a pixel, on its line or the other, and it comes to rest where it stood', { skip: !ffmpegVersion() && 'no FFmpeg' }, async (t) => {
  const text = 'Ye extraordinary ₹2,00,000 offer'; // two lines at every size, a long word over an amount
  const important = importantOf({ scenes: [{ narration: 'x', beats: [{ word: 'extraordinary' }, { word: '₹2,00,000' }] }] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-pop-'));
  try {
    let checked = 0;
    for (const fontSize of [61, 76, 91]) {
      const settings = settingsFor('pop', { fontSize });
      const cue = { start: 0, end: 4, text, wordTimes: words(text).map((_, i) => ({ start: 0.2 + i * 0.5, end: 0.2 + (i + 1) * 0.5 })) };
      const { ass, issues } = buildAss([cue], { settings, frame: FRAME, important });
      assert.deepEqual(issues.filter((i) => i.severity !== 'warn'), []);
      const look = captionStyle(PKG, settings);
      const track = lookTrack(onPage([cue]), { look: { ...look, important }, spot: captionSpot(PKG, settings), measure: breakWidth });
      const places = drawnOf(String(fxSvg(track.frame(0, 0.1).frame, 'rest'))).words;
      assert.equal(places.length, 4);
      const popped = [1, 2]; // the long word and the amount
      const said = popped.map((n) => cue.wordTimes[n].start);
      const moment = (s) => Math.round(s * 30);
      const frames = await burnedFrames(dir, ass, [moment(0.1), ...said.flatMap((s) => [moment(s + 0.08), moment(s + 0.4)])]);
      const rest = frames.get(moment(0.1));
      for (const [k, n] of popped.entries()) {
        const peak = frames.get(moment(said[k] + 0.08));
        const settled = frames.get(moment(said[k] + 0.4));
        for (const [m, word] of places.entries()) {
          if (popped.includes(m)) continue;
          const region = { left: word.box.left - 2, top: word.box.top - 2, right: word.box.right + 2, bottom: word.box.bottom + 2 };
          const [before, now] = [inkCount(rest, word.fill, region), inkCount(peak, word.fill, region)];
          assert.ok(before > 200, `${fontSize}: "${word.text}" is not where the player draws it`);
          assert.ok(now >= before * 0.995, `${fontSize}: "${word.text}" loses ${before - now} of ${before} pixels while word ${n} springs`);
          assert.deepEqual(inkBox(peak, word.fill, region), inkBox(rest, word.fill, region), `${fontSize}: "${word.text}" moves`);
          checked += 1;
        }
        const own = places[n].box;
        const region = { left: own.left - 6, top: own.top - 6, right: own.right + 6, bottom: own.bottom + 6 };
        const [stood, stands] = [inkBox(rest, places[n].fill, region), inkBox(settled, look.colours.active, region)];
        assert.ok(stands && apart(stood, stands) <= 2, `${fontSize}: the popped word jumps, ${JSON.stringify(stood)} to ${JSON.stringify(stands)}`);
        const grown = inkBox(peak, look.colours.active, { left: own.left - 40, top: own.top - 30, right: own.right + 40, bottom: own.bottom + 30 });
        assert.ok(grown.right - grown.left > (stands.right - stands.left) * 1.04, `${fontSize}: it does grow, ${grown.right - grown.left} against ${stands.right - stands.left}`);
      }
    }
    t.diagnostic(`${checked} words stood still and whole beside a springing one`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
