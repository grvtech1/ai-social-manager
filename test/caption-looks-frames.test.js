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
