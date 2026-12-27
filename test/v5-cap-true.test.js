// The caption on the player of the Edit screen is the caption of the finished video: on the same lines, as large and as high, also while his own file lies over
// the words. The real screen (on the stand-in page) is held to what the render writes into the file the video is burned with (src/media/render.js: the captions of
// a face-first video), at every word: short and long captions, before, at the start of, in and at the end of his file, for its three places.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { captionOfAss } from '../src/content/caption-still.js';
import { buildAss, chunkNarration, cueFitter, lineFitter, mergeShortCues, wordTimedCues } from '../src/media/captions.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { measure } from '../src/media/fonts.js';
import { seamCues, seamOf } from '../src/media/over-captions.js';
import { layoutFrame, splitFrame } from '../src/media/slides.js';
import { DROP, EM } from '../public/v5/features/edit/cap.sample.js';
import { insertSpan, outputClock, pauseRules, videoTime } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { fakeVideo, ID, open, place, TAKE_ID } from './v5-edit-route-kit.js';
import { LAY, PICTURE, PLACES } from './v5-over-fixture.js';

const DEFAULTS = JSON.parse(fs.readFileSync(new URL('../config/default-settings.json', import.meta.url), 'utf8'));
const NEAR = 4; // px of the 1920: far inside the 2 % (38 px) at which an eye sees it

/** A made-up talk: [sentence, seconds of a word]. Quick words come together in one caption, long ones take two lines. */
const TALK = [['Every spring I plan my small garden on one page.', 0.24], ['This page shows each bed and what grows in it.', 0.2], ['Greenhouse controllers water tomatoes automatically overnight.', 0.6], ['Peas go in first, beans follow.', 0.45]];
const WORDS = TALK.reduce(({ words, t }, [text, step], k) => {
  const said = text.split(' ').map((word, i) => ({ text: word, start: t + i * step, end: t + i * step + step * 0.85, k }));
  return { words: [...words, ...said], t: said.at(-1).end + 0.5 };
}, { words: [], t: 0 }).words;
const lines = TALK.map(([text], k) => {
  const said = WORDS.filter((w) => w.k === k);
  return { id: `s${k + 1}:1`, sceneId: `s${k + 1}`, takeId: TAKE_ID, status: 'kept', text, start: said[0].start, end: said.at(-1).end };
});

/** The draft: his picture over words `from` to `to`, at `place`; captions: what he set on them. */
const draft = ({ place: where, from, to, captions = {} }) => ({
  scenes: TALK.map(([narration], k) => ({ id: `s${k + 1}`, role: 'context', narration })),
  takePlan: { engine: 'lines', lines },
  presenter: { mode: 'camera', layout: 'face', focusY: 0.4 },
  editSettings: { captions, inserts: [{ takeId: TAKE_ID, by: 'owner', look: 'file', fromWord: from, toWord: to, from: WORDS[from].start, to: WORDS[to].end, file: { assetId: PICTURE.id, start: 0, place: where } }] },
});

/** What the finished video burns: [{ start, end, lines, size, x, bottom }] in its own seconds. face: where the render measured his face, null when it did not. */
function finished(pkg, face, { doc, clock }) {
  const settings = withEditSettings(DEFAULTS, pkg);
  const zone = faceCaptionZone(settings, { face: true, faceMeasured: Boolean(face) }).settings;
  const c = zone.production.captions;
  const frame = layoutFrame(zone);
  const cues = lines.flatMap((_, k) => {
    const said = WORDS.flatMap((w, i) => (w.k === k ? [{ text: w.text, start: clock.starts[i], end: clock.starts[i] + w.end - w.start }] : []));
    const chunks = chunkNarration(said.map((w) => w.text).join(' '), { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine: lineFitter(zone, frame) });
    return mergeShortCues(wordTimedCues(chunks, said, clock.starts[WORDS.findIndex((w) => w.k > k)] ?? Infinity), { fits: cueFitter(zone, frame, c.maxLines) });
  }).map((cue) => ({ ...cue, ...(face ? { faceTop: face.faceTop, faceBottom: face.faceBottom } : {}) }));
  const frames = (s) => Math.round(s * 30) / 30;
  const spans = pkg.editSettings.inserts.filter((x) => x.file.place === 'above').map((x) => insertSpan(doc, clock, x)).map(({ from, to }) => [frames(from), frames(to)]);
  return seamCues(cues, spans, seamOf(settings)).map((cue) => ({ start: cue.start, end: cue.end, ...captionOfAss(buildAss([cue], { settings: zone, frame }).ass) }));
}

/** The caption on the player, read out of what the screen drew. */
function shown(markup) {
  const rows = [...markup.matchAll(/<text x="(\d+)" y="(\d+)"[^>]*font-size="([\d.]+)"[^>]*>(.*?)<\/text>/g)].map(([, x, y, size, text]) => ({ x: Number(x), y: Number(y), size: Number(size) / EM, words: [...text.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]) }));
  const drawn = [...new Map(rows.map((r) => [r.y, r])).values()].sort((a, b) => a.y - b.y); // a line is written twice: its edge, then its letters
  return { lines: drawn.map((r) => r.words), size: drawn[0]?.size, x: drawn[0]?.x, bottom: drawn.length ? drawn.at(-1).y + drawn.at(-1).size * DROP : null };
}
const middle = ({ bottom, size, lines: all }) => bottom - (size * all.length) / 2;

/** The canvas of the page: it measures with the render's own letters, and what is painted on it goes nowhere. */
const pen = new Proxy({ font: '', measureText(text) { return { width: measure(text, Number(pen.font.match(/([\d.]+)px/)[1]), 800) }; } }, { get: (own, key) => own[key] ?? (() => {}) });
const canvas = () => Object.assign(place('canvas'), { getContext: () => pen });
/** At every word: [{ t, page, video }]. */
async function both(t, { face = null, ...his }) {
  const pkg = draft(his);
  const words = WORDS.map(({ text, start, end }) => ({ text, start, end }));
  const doc = buildDoc({ pkg, take: { id: TAKE_ID, words }, rules: pauseRules(1.4) }); // the pause rule of the stand-in server
  const clock = outputClock(doc, { rules: pauseRules(1.4) });
  const video = fakeVideo();
  const lay = { ...LAY, half: { ...LAY.half, captionBottom: splitFrame(withEditSettings(DEFAULTS, pkg), 'clipTop').captionBottom } };
  const page = await open(t, {
    pkg, words, video, canvas, editorExtra: { captionFace: face },
    reads: { '/api/settings': () => ({ settings: DEFAULTS }), [`/api/content/${ID}/editor/over`]: () => ({ taken: null, places: PLACES, lay, used: [PICTURE], files: [PICTURE], next: null }) },
  });
  const burned = finished(pkg, face, { doc, clock });
  const inVideo = videoTime(doc, clock);
  return WORDS.flatMap((w) => [0.3, 0.7].map((part) => w.start + (w.end - w.start) * part)).map((at) => {
    video.currentTime = at;
    for (const type of ['timeupdate', 'seeked']) video.emit(type);
    page.runFrames();
    return { at, page: shown(page.shown('#e-cap')), video: burned.find((c) => inVideo(at) >= c.start && inVideo(at) < c.end) };
  });
}
function assertSame(moments, what) {
  for (const { at, page, video } of moments) {
    const where = `${what}, ${at.toFixed(2)} s: ${JSON.stringify(page)}, the finished video ${JSON.stringify(video)}`;
    assert.deepEqual(page.lines, video.lines, where);
    assert.ok(Math.abs(middle(page) - middle(video)) <= NEAR && Math.abs(page.x - video.x) <= NEAR && Math.abs(page.size - video.size) <= 1, where);
  }
}

const first = (k) => WORDS.findIndex((w) => w.k === k);
/** His file over these words: whole sentences, and from inside one caption into another. */
const STRETCHES = [[first(1), first(2) - 1], [first(1) + 1, first(2) + 3], [first(2) + 1, first(3) + 1]];
const FACES = { 'his face not measured': null, 'his face measured': { safeBottom: 210, faceTop: 640, faceBottom: 1340 }, 'his face close to the camera': { safeBottom: 210, faceTop: 420, faceBottom: 1500 } };

for (const [name, face] of Object.entries(FACES)) {
  for (const place of ['full', 'above', 'print']) {
    test(`${place}, ${name}: the player shows the caption of the finished video, on the same lines and as high`, async (t) => {
      const seen = [];
      for (const [from, to] of STRETCHES) {
        const moments = await both(t, { place, from, to, face });
        assertSame(moments, `words ${from} to ${to}`);
        seen.push(...moments.map((m) => m.video.lines.length));
      }
      if (place !== 'above') assert.ok(seen.includes(1) && seen.includes(2), 'captions of one line and of two');
    });
  }
}

test('the same with the place and the size he chooses: Top, Middle, Bottom, Small, Big', async (t) => {
  const position = (y, scale = 1) => ({ position: { x: 0.5, y, scale } });
  for (const [name, captions] of Object.entries({ top: position(0.34), middle: position(0.6), bottom: position(1), small: { fontSize: 61 }, big: { fontSize: 91 }, 'big at the top': { fontSize: 91, ...position(0.34) } })) {
    for (const face of [FACES['his face not measured'], FACES['his face measured']]) {
      for (const place of ['full', 'above']) assertSame(await both(t, { place, from: STRETCHES[1][0], to: STRETCHES[1][1], captions, face }), `${name}, ${place}, face ${JSON.stringify(face)}`);
    }
  }
});
