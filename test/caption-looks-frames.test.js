// The player against the finished video, 12 moments of a made-up clip in each moving look: boxes, strips and words at most 4 px apart on the
// 1080-wide frame. Needs FFmpeg; skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assEscape, assTime, buildAss, captionKeyTerms } from '../src/media/captions.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot } from '../public/v5/features/edit/cap.sample.js';
import { LOOKS } from '../public/v5/features/edit/capfx/index.js';
import { importantOf } from '../public/v5/features/edit/capfx/important.js';
import { breakWidth } from '../public/v5/features/edit/capfx/layout.js';
import { lookTrack } from '../public/v5/features/edit/capfx/preview.js';
import { fxEvents } from '../public/v5/features/edit/capfx/write-ass.js';
import { frameAt, fxSvg } from '../public/v5/features/edit/capfx/write-svg.js';
import { apart, burnedFrames, drawnOf, inkBox, joined } from './caption-looks-frames-helpers.js';
import { clipCues, FRAME, settingsFor } from './caption-looks-fixture.js';

const PKG = { scenes: [{ narration: 'Aaj hum dekhenge.', beats: [{ word: 'paise' }] }] };
const words = (text) => text.split(/\s+/);
const onPage = (cues) => cues.map((c, k) => ({ k, from: c.start, to: c.end, words: c.wordTimes.map((w, i) => ({ k, text: words(c.text)[i], from: w.start, to: w.end })) }));
const PAPER = '#FBF6E9';
const GROWN = 7; // px round a word in which its own ink is looked for
const OWN = 24; // how near a pixel is to a word's own colour: the darkest a strip's shadow gets (44 off the ink) is not the word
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
      let [worstBox, worstWord, compared] = [{ px: 0 }, { px: 0 }, 0];
      const worse = (was, px, what) => (px > was.px ? { px, what } : was);
      for (const n of numbers) {
        const at = n / 30;
        const i = track.indexAt(at);
        const drawn = drawnOf(String(fxSvg(track.frame(i, at).frame, 'check')));
        const frame = frames.get(n);
        for (const fill of new Set(drawn.paths.map((p) => p.fill).filter((f) => f === PAPER || f === look.colours.active))) {
          const wanted = joined(drawn.paths.filter((p) => p.fill === fill).map((p) => p.box));
          const seen = inkBox(frame, fill, { left: wanted.left - 20, top: wanted.top - 20, right: wanted.right + 20, bottom: wanted.bottom + 20 });
          assert.ok(seen, `${style} frame ${n}: nothing of ${fill} in the video`);
          worstBox = worse(worstBox, apart(wanted, seen), `frame ${n}, ${fill}`);
          compared += 1;
        }
        for (const word of drawn.words) {
          const region = { left: word.box.left - GROWN, top: word.box.top - GROWN, right: word.box.right + GROWN, bottom: word.box.bottom + GROWN };
          // the marker's own box is of the same colour: a popped word stands on none
          const seen = inkBox(frame, word.fill, region, OWN);
          assert.ok(seen, `${style} frame ${n}: "${word.text}" is not in the video`);
          worstWord = worse(worstWord, apart(word.box, seen), `frame ${n}, "${word.text}"`);
          compared += 1;
        }
      }
      t.diagnostic(`${style}: boxes and strips at most ${worstBox.px.toFixed(1)} px apart, words ${worstWord.px.toFixed(1)} px, ${compared} boxes of ink compared`);
      assert.ok(worstBox.px <= 4, `boxes ${worstBox.px} (${worstBox.what})`);
      assert.ok(worstWord.px <= 4, `words ${worstWord.px} (${worstWord.what})`);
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

test('paper: while the marker runs, its end stands on the player where it stands in the video', { skip: !ffmpegVersion() && 'no FFmpeg' }, async (t) => {
  const settings = settingsFor('paper');
  const cues = clipCues(settings);
  const track = lookTrack(onPage(cues), { look: captionStyle(PKG, settings), spot: captionSpot(PKG, settings), measure: breakWidth });
  const all = cues.flatMap((_, i) => track.parts(i));
  // the markers alone: the letters on them would hide where an end stands
  const header = buildAss(cues, { settings, frame: FRAME }).ass.split(/\r?\nDialogue:/)[0];
  const ass = `${header}\n${fxEvents(all.filter((p) => p.wipe), { time: assTime, escape: assEscape }).join('\n')}\n`;
  // frames on which the clip, not the marker's own slanted end, is its right edge
  const under = all.filter((p) => p.wipe).flatMap((part) => {
    const end = part.x + Math.max(...part.d.flatMap(([, ...v]) => v.filter((_v, i) => i % 2 === 0)));
    return [1, 2].map((k) => Math.ceil(part.from * 30) + k) // two frames of each run
      .filter((n) => n / 30 - part.from < part.wipe.ms / 1000 && frameAt([part], n / 30).shown[0].reach <= end - 12)
      .map((n) => ({ n, part }));
  }).slice(0, 40); // FFmpeg reads only so long a list of frames
  assert.ok(under.length >= 10, `${under.length} moments of a running marker`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-mark-'));
  try {
    const frames = await burnedFrames(dir, ass, under.map((m) => m.n));
    let worst = { px: 0 };
    for (const { n, part } of under) {
      const [mine] = drawnOf(String(fxSvg(frameAt([part], n / 30), 'mark'))).paths;
      const seen = inkBox(frames.get(n), part.fill, { left: mine.box.left - 4, top: mine.box.top, right: mine.box.right + 20, bottom: mine.box.bottom });
      assert.ok(seen, `frame ${n}: no marker in the video`);
      const px = Math.abs(seen.right - mine.box.right);
      if (px > worst.px) worst = { px, what: `frame ${n}, word ${part.mark}: player ${mine.box.right}, video ${seen.right}` };
    }
    t.diagnostic(`${under.length} moments, the ends at most ${(worst.px).toFixed(1)} px apart`);
    assert.ok(worst.px <= 1, `the marker's end: ${worst.what}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** The area under a normal curve left of z. */
const normal = (z) => {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(z) * erf);
};

test('a soft edge is as soft on the player as in the video, so a shadow is never darker there', { skip: !ffmpegVersion() && 'no FFmpeg' }, async (t) => {
  const settings = settingsFor('paper');
  const cues = clipCues(settings);
  const track = lookTrack(onPage(cues), { look: captionStyle(PKG, settings), spot: captionSpot(PKG, settings), measure: breakWidth });
  const shadows = track.parts(0).filter((p) => p.blur);
  assert.ok(shadows.length, 'the strip has a soft shadow');
  // one straight white edge with the shadow's softness, written by both writers
  const edge = { kind: 'path', layer: 1, from: 0, to: 1, x: 100, y: 200, d: [['M', 0, 0], ['L', 600, 0], ['L', 600, 150], ['L', 0, 150]], fill: '#FFFFFF', alpha: 1, blur: shadows[0].blur };
  const svg = String(fxSvg(frameAt([edge], 0.5), 'soft'));
  assert.ok(!svg.includes('stroke'), 'no drawn line stands in for the softness');
  const sigma = Number(svg.match(/<feGaussianBlur stdDeviation="([\d.]+)"/)?.[1]);
  assert.ok(sigma > 0, 'the player blurs it');
  for (const part of shadows) { // the filter's room (150 % of the shape on each side) holds the whole fade
    const side = (odd) => part.d.flatMap(([, ...v]) => v.filter((_v, i) => i % 2 === odd));
    for (const all of [side(0), side(1)]) assert.ok((Math.max(...all) - Math.min(...all)) * 1.5 >= 3 * sigma, `room for a fade of ${sigma}`);
  }
  const { ass } = buildAss(cues, { settings, frame: FRAME });
  const file = `${ass.split(/\r?\nDialogue:/)[0]}\n${fxEvents([edge], { time: assTime, escape: assEscape }).join('\n')}\n`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-soft-'));
  try {
    const frame = (await burnedFrames(dir, file, [3])).get(3);
    const red = (y) => frame[(y * 1080 + 400) * 3];
    const [ground, full] = [red(100), red(275)];
    let worst = 0;
    for (let d = -15; d <= 15; d += 1) { // d: rows from the lower edge, at y 350
      const video = (red(350 + d) - ground) / (full - ground);
      worst = Math.max(worst, Math.abs(video - normal(-(d + 0.5) / sigma)));
    }
    t.diagnostic(`blur ${edge.blur}: the player's ${sigma} px against the video's edge, at most ${(worst * 100).toFixed(1)} % apart`);
    assert.ok(worst <= 0.025, `the fade differs by ${(worst * 100).toFixed(1)} %`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
