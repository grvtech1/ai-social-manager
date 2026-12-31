// The three moving caption looks, held to their rules on the caption file that is burned into the video, frame by frame, over a made-up 20 s clip
// (caption-looks-fixture.js): Paper strip, Slide box and Word pop.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { atFrame, burned, clipCues, eventsOf, extent, FPS, FRAME, settingsFor } from './caption-looks-fixture.js';

import { buildAss, captionKeyTerms } from '../src/media/captions.js';
import { renderSettings } from '../src/media/render.js';
import { packageSchema } from '../src/content/package-schema.js';
import { settingsSchema } from '../src/core/settings.js';
import { importantOf, popIndexes } from '../public/v5/features/edit/capfx/important.js';
import { widthOf } from '../public/v5/features/edit/capfx/layout.js';
import { LOOKS } from '../public/v5/features/edit/capfx/index.js';
import { tornStrip, underEdges } from '../public/v5/features/edit/capfx/shapes.js';

const NEW = ['paper', 'slide', 'pop'];
const PAPER = '#FBF6E9';
const INK = '#15130F';
const clipFrames = (cues) => Array.from({ length: Math.ceil(cues.at(-1).end * FPS) }, (_, k) => k);
const cueAtTime = (cues, t) => cues.find((c) => t >= c.start && t < c.end);
const wordStarts = (cue) => cue.wordTimes.map((w, i) => (i ? w.start : cue.start));

test('the three looks are a highlight style of the video and of Setup, and nothing else is', () => {
  assert.deepEqual(Object.keys(LOOKS).sort(), [...NEW].sort());
  const captions = packageSchema.shape.editSettings.unwrap().shape.captions.unwrap();
  for (const highlightStyle of NEW) {
    assert.ok(captions.safeParse({ highlightStyle }).success, highlightStyle);
    assert.ok(settingsSchema.shape.production.shape.captions.shape.highlightStyle.safeParse(highlightStyle).success, highlightStyle);
  }
  assert.ok(!captions.safeParse({ highlightStyle: 'confetti' }).success);
});

test('each look writes its own drawing into the caption file and no plain caption event', () => {
  for (const style of NEW) {
    const { ass, cues, drawn } = burned(style);
    assert.equal(drawn.length, cues.length, style);
    assert.ok(eventsOf(ass).length >= cues.length, style);
    assert.equal(ass.split('\n').filter((l) => l.startsWith('Dialogue: ') && l.split(',')[3] !== 'Fx').length, 0, style);
  }
});

test('paper strip: never the strips of two captions at once, and the old one is gone when the next one lands', () => {
  const { ass, cues } = burned('paper');
  const sheets = eventsOf(ass).filter((e) => e.path && e.fill === PAPER);
  const captionOf = (e) => cues.findIndex((c) => e.from >= c.start - 0.13 && e.from <= c.start + 0.06);
  assert.ok(sheets.every((s) => captionOf(s) >= 0), 'every strip belongs to a caption');
  for (const k of clipFrames(cues)) {
    const owners = new Set(atFrame(sheets, k).map(captionOf));
    assert.ok(owners.size <= 1, `frame ${k}: ${owners.size} captions`);
    const said = cueAtTime(cues, k / FPS + 0.0001);
    if (said && k / FPS < said.end - 0.1) assert.equal(owners.size, 1, `frame ${k}: the strip of "${said.text}" is there`);
  }
  for (const [i, c] of cues.entries()) {
    const next = cues[i + 1];
    if (next && next.start - c.end < 0.05) assert.ok(Math.max(...sheets.filter((s) => captionOf(s) === i).map((s) => s.to)) <= next.start - 0.069, `"${c.text}" goes 0.07 s before the next`);
  }
});

test('paper strip: strip, marker and words of a line turn by the same angle about the same point', () => {
  const events = eventsOf(burned('paper').ass);
  assert.ok(events.every((e) => e.turn && Math.abs(e.turn) <= 1.31 && e.org), 'all are tilted a little');
  for (const word of events.filter((e) => !e.path)) {
    const sheet = events.find((e) => e.fill === PAPER && e.from === word.from && e.org[1] === word.org[1] && e.org[0] === word.org[0]);
    assert.equal(sheet?.turn, word.turn, word.text);
  }
});

test('paper strip: the marker reaches a word when he says it, at most one frame late', () => {
  const { ass, cues } = burned('paper');
  const marks = eventsOf(ass).filter((e) => e.path && e.layer === 2);
  for (const cue of cues) {
    for (const [i, start] of wordStarts(cue).entries()) {
      const own = marks.filter((m) => m.from >= Math.floor(start * 100) / 100 - 0.001 && m.from <= start + 1 / FPS + 0.01);
      assert.ok(own.length >= 1, `a marker for word ${i} of "${cue.text}"`);
      assert.ok(own.every((m) => m.wipe), 'it runs, it does not jump');
    }
  }
});

/** The words on screen at frame k with whether each is dark, and the box. */
const slideAt = (events, k) => {
  const now = atFrame(events, k);
  return { boxes: now.filter((e) => e.path), words: now.filter((e) => !e.path) };
};
const boxRect = (e) => { const { left, right, top, bottom } = extent(e); return { left, right, top, bottom }; };
const coverOf = (box, word) => {
  const [w, b] = [extent(word), boxRect(box)];
  const middle = (w.top + w.bottom) / 2;
  return middle > b.top && middle < b.bottom ? Math.max(0, Math.min(b.right, w.right) - Math.max(b.left, w.left)) / (w.right - w.left) : 0;
};

test('slide box: in every frame of a caption exactly one box, and it covers the word being said at most one frame late', () => {
  const { ass, cues } = burned('slide');
  const events = eventsOf(ass);
  let frames = 0;
  for (const k of clipFrames(cues)) {
    const cue = cueAtTime(cues, k / FPS);
    if (!cue || k / FPS >= Math.floor(cue.end * 100 + 1e-6) / 100) continue; // at its end a caption is off the screen
    frames += 1;
    const { boxes, words } = slideAt(events, k);
    assert.equal(boxes.length, 1, `frame ${k} "${cue.text}": ${boxes.length} boxes`);
    const starts = wordStarts(cue);
    const said = starts.findLastIndex((s) => s <= (k - 1) / FPS); // said for a frame already
    if (said < 0 || said !== starts.findLastIndex((s) => s <= k / FPS)) continue;
    assert.equal(words.length, cue.wordTimes.length, `frame ${k}: every word stands once`);
    assert.ok(coverOf(boxes[0], words.find((w) => w.text === cue.text.split(' ')[said])) > 0.5, `frame ${k}: the box covers "${cue.text.split(' ')[said]}"`);
  }
  assert.ok(frames > 400, `${frames} frames looked at`);
});

test('slide box: a word is dark exactly while the box covers it, white with its black edge otherwise', () => {
  const { ass, cues } = burned('slide');
  const events = eventsOf(ass);
  for (const k of clipFrames(cues)) {
    const { boxes, words } = slideAt(events, k);
    for (const word of words) {
      const cover = coverOf(boxes[0], word);
      if (Math.abs(cover - 0.5) < 0.06) continue; // on the very edge either is right
      assert.equal(word.fill === INK, cover > 0.5, `frame ${k} "${word.text}": covered ${cover.toFixed(2)}, ${word.fill}`);
      assert.equal(/\\bord7\\shad3/.test(word.raw), word.fill !== INK, `frame ${k} "${word.text}": edge`);
    }
  }
});

test('slide box: the box moves in five frames to the next word on a line, and grows where it is on a new one', () => {
  const two = [{ start: 0, end: 2, text: 'Aaj phir', wordTimes: [{ start: 0, end: 1 }, { start: 1, end: 2 }] }];
  const boxes = eventsOf(burned('slide', { cues: two }).ass).filter((e) => e.path);
  const second = boxes.filter((b) => b.from >= 0.99);
  assert.equal(second.length, 5);
  assert.ok(second[0].x < second[1].x && second[1].x < second.at(-1).x + 40, 'it travels');
  const first = boxes.filter((b) => b.from < 0.99);
  assert.equal(first.length, 5);
  assert.ok(extent(first[0]).right - extent(first[0]).left < extent(first[4]).right - extent(first[4]).left, 'it grows');
});

test('word pop: the other words stand still in the plain look, and at most one or two of a caption spring', () => {
  const { ass, cues } = burned('pop', { important: importantOf({ scenes: [] }) });
  const events = eventsOf(ass);
  assert.ok(events.every((e) => !e.path), 'nothing is drawn but words');
  for (const cue of cues) {
    const own = events.filter((e) => e.from >= cue.start - 0.006 && e.to <= cue.end + 0.006);
    const popped = own.filter((e) => e.spring);
    assert.ok(popped.length <= (cue.wordTimes.length >= 4 ? 2 : 1), `"${cue.text}": ${popped.length}`);
    assert.ok(popped.every((e) => e.fill === '#FFD23F'), 'yellow');
    assert.ok(own.filter((e) => !e.spring).every((e) => e.fill === '#FFFFFF' && !e.rise && !e.turn), 'the rest white and still');
  }
  const words = events.filter((e) => e.spring).map((e) => e.text);
  assert.ok(words.includes('₹500') && words.includes('ChatGPT'), words.join(' '));
  assert.ok(words.length < cues.length + 3, `${words.length} pops in ${cues.length} captions`);
});

test('word pop: a word pops at the moment it is said and keeps the colour', () => {
  const cue = { start: 1, end: 3, text: 'ab ₹500 do', wordTimes: [{ start: 1, end: 1.5 }, { start: 1.5, end: 2.2 }, { start: 2.2, end: 3 }] };
  const events = eventsOf(burned('pop', { cues: [cue] }).ass);
  const price = events.filter((e) => e.text === '₹500').sort((a, b) => a.from - b.from);
  assert.deepEqual(price.map((e) => [e.from, e.to, e.fill, e.spring]), [[1, 1.5, '#FFFFFF', false], [1.5, 3, '#FFD23F', true]]);
  assert.deepEqual(events.filter((e) => e.text !== '₹500').map((e) => [e.from, e.to, e.spring]), [[1, 3, false], [1, 3, false]]);
});

test('word pop: what is important is what the video marks, else a number, a product or a no that carries the sentence', () => {
  const marked = (words, pkg) => [...popIndexes(words.split(' '), importantOf(pkg))].map((i) => words.split(' ')[i]).sort();
  const scene = (cue, beats) => ({ scenes: [{ narration: cue.replaceAll('*', ''), delivery: { cue }, ...(beats ? { beats } : {}) }] });
  assert.deepEqual(marked('ye setting band', scene('ye *setting* band karo.')), ['setting'], 'the stressed word of the delivery cue');
  assert.deepEqual(marked('ye setting band', scene('ye setting band karo.', [{ word: 'band' }])), ['band'], 'a pop-up word of the script');
  assert.deepEqual(marked('pehle dekho phone', scene('*pehle* dekho phone.')), [], 'a pointing word is stressed in speech, not shown');
  assert.deepEqual(marked('pehle 500 rupaye', scene('*pehle* 500 rupaye do.')), ['500']);
  assert.deepEqual(marked('setting mein 500', scene('*setting* mein 500 daalo.')), ['setting'], 'a mark wins over a number');
  assert.deepEqual(marked('open ChatGPT now', {}), ['ChatGPT']);
  assert.deepEqual(marked('Gemini se poochho', {}), ['Gemini']);
  assert.deepEqual(marked('gemini is a sign', {}), [], 'the word, not the product');
  assert.deepEqual(marked('AI se poochho', {}), [], 'a short capital word is not a product');
  assert.deepEqual(marked('link mat kholo', scene('galat link *mat* kholo.')), ['mat']);
  assert.deepEqual(marked('link mat kholo', scene('*link* mat kholo bilkul nahi.')), ['link'], 'the mark stays the word');
  assert.deepEqual(marked('pay 500 to Gemini', {}), ['500', 'Gemini'], 'four words: two');
  assert.deepEqual(marked('500 ya 900', {}), ['500'], 'three words: one, the first');
  assert.deepEqual(marked('theek hai yaar', {}), []);
});

test('the looks keep off his face and off the app buttons, at Small, As made and Big, wherever he put them', () => {
  const places = [undefined, { x: 0.5, y: 0.75, scale: 1 }, { x: 0.15, y: 0.9, scale: 1.4 }];
  let looked = 0;
  for (const style of NEW) for (const fontSize of [61, 76, 91]) for (const position of places) for (const chin of [null, 900, 1180, 1280, 1420]) {
    const face = chin === null ? {} : { faceTop: 420, faceBottom: chin };
    const captions = { fontSize, ...(position ? { position } : {}) };
    const { ass, fallbacks } = burned(style, { captions, cue: face, important: importantOf({ scenes: [] }) });
    const header = fallbacks.some((f) => f.mode === 'header'); // then the whole picture moves under the captions
    const above = fallbacks.some((f) => f.mode === 'above-head');
    for (const e of eventsOf(ass)) {
      const box = extent(e);
      const where = `${style} ${fontSize} ${JSON.stringify(position)} chin ${chin}: ${e.text || e.fill}`;
      assert.ok(box.bottom <= 1920 - 470 + 1, `${where}: bottom ${box.bottom.toFixed(1)}`);
      assert.ok(box.left >= 72 - 1 && box.right <= 1080 - 150 + 1, `${where}: ${box.left.toFixed(1)} to ${box.right.toFixed(1)}`);
      if (chin !== null && !header && !above) assert.ok(box.top >= chin, `${where}: top ${box.top.toFixed(1)}`);
      if (above && !header && box.top < chin) assert.ok(box.bottom <= 420, `${where}: above the head, ${box.bottom.toFixed(1)}`);
      looked += 1;
    }
  }
  assert.ok(looked > 5000, `${looked} parts looked at`);
});

test('on the seam a look is never taller than the plain captions are there', () => {
  for (const style of NEW) {
    const { ass, placements } = burned(style, { cue: { marginV: 900 } });
    for (const e of eventsOf(ass)) assert.ok(extent(e).bottom <= 1920 - 900 + 1, `${style}: ${extent(e).bottom}`);
    assert.ok(placements.every((p) => p.bottom === 1020), style);
    const frame = { w: 858, captionBottom: 1032, captionTop: 889, seamY: 960, order: 'faceTop' };
    const split = burned(style, { frame });
    const tallest = Math.max(...burned('colour', { frame }).placements.map((p) => p.height)); // two lines of the plain captions
    for (const e of eventsOf(split.ass)) {
      assert.ok(extent(e).bottom <= 1033, `${style} split: ${extent(e).bottom}`);
      assert.ok(extent(e).top >= 1032 - tallest - 1, `${style} split: ${extent(e).top}`);
    }
    for (const [i, p] of split.placements.entries()) assert.ok(p.height <= (split.drawn[i].lines.length === 1 ? 1032 - 889 : tallest), `${style} caption ${i}: ${p.height}`);
  }
});

test('Small and Big make the look smaller and larger, and as made is the size of the trial', () => {
  const size = (style, fontSize) => Math.max(...eventsOf(burned(style, { captions: { fontSize } }).ass).filter((e) => !e.path).map((e) => e.size));
  for (const style of NEW) assert.deepEqual([size(style, 61), size(style, 76), size(style, 91)], [79, 98, 117], style);
});

test('the three looks set the same caption in the same letter size, at Small, As made and Big', () => {
  const sizes = (style, fontSize) => burned(style, { captions: { fontSize }, important: importantOf({ scenes: [] }) }).drawn.map((d) => Math.round(d.size * LOOKS[style].scale));
  for (const fontSize of [61, 76, 91]) {
    const [paper, slide, pop] = NEW.map((style) => sizes(style, fontSize));
    assert.equal(pop.length, paper.length);
    // a line too wide for the screen is made smaller in every look; word pop is never made smaller than the smaller of the other two
    for (const [i, size] of pop.entries()) assert.ok(size >= Math.min(paper[i], slide[i]), `${fontSize}, caption ${i}: paper ${paper[i]}, slide ${slide[i]}, pop ${size}`);
  }
});

test('word pop: at its largest the word stays on the screen and clear of the letters beside it and on the other line', () => {
  const plain = importantOf({ scenes: [{ narration: 'x', beats: [{ word: 'extraordinarily' }] }] });
  const lineOf = (w) => (w.anchor === 5 ? w.y + w.size / 2 : w.y); // a word that springs is placed by its middle
  let [looked, beside] = [0, 0];
  for (const important of [plain, importantOf({ scenes: [] })]) {
    for (const fontSize of [61, 76, 91]) {
      for (const position of [undefined, { x: 0.15, y: 0.9, scale: 1.4 }, { x: 0.85, y: 0.3, scale: 1 }]) {
        const words = eventsOf(burned('pop', { captions: { fontSize, ...(position ? { position } : {}) }, important }).ass);
        for (const e of words.filter((w) => w.spring)) {
          const peak = Math.max(...[...e.raw.matchAll(/\\fscx(\d+)/g)].map((m) => Number(m[1]))) / 100;
          const rest = extent(e);
          const [more, tall] = [((peak - 1) * (rest.right - rest.left)) / 2, ((peak - 1) * (rest.bottom - rest.top)) / 2];
          const big = { left: rest.left - more, right: rest.right + more, top: rest.top - tall, bottom: rest.bottom + tall };
          const where = `${fontSize} ${JSON.stringify(position)} "${e.text}" x ${peak}`;
          assert.ok(peak >= 1.05 && peak <= 1.16, where);
          assert.ok(big.left - 7 >= 72 - 1 && big.right + 7 <= 1080 - 150 + 1 && big.bottom <= 1920 - 470 + 1, `${where}: off the safe area, ${big.left.toFixed(0)} to ${big.right.toFixed(0)}, bottom ${big.bottom.toFixed(0)}`);
          // beside it on its line: its black edge may not reach the next word's letters
          const neighbours = words.filter((o) => o !== e && !o.spring && o.from <= e.from + 0.08 && o.to > e.from + 0.08 && Math.abs(lineOf(o) - lineOf(e)) < 2);
          beside += neighbours.length;
          for (const o of neighbours) {
            const other = extent({ ...o, anchor: 1 });
            const gap = other.left >= rest.right - 1 ? other.left - (big.right + 7) : big.left - 7 - other.right;
            assert.ok(gap >= -1, `${where}: ${(-gap).toFixed(1)} px into "${o.text}"`);
          }
          looked += 1;
        }
      }
    }
  }
  assert.ok(looked > 60 && beside > looked, `${looked} pops looked at, ${beside} words beside them`);
});

test('his colours: the box, the marker and the popped word take the active one, the plain words the text and key ones', () => {
  const colors = { text: '#FF0000', active: '#00FF00', key: '#0000FF' };
  const of = (style) => eventsOf(burned(style, { captions: { colors }, keyTerms: new Set(['fine']), important: importantOf({ scenes: [] }) }).ass);
  assert.ok(of('slide').filter((e) => e.path).every((e) => e.fill === '#00FF00'));
  assert.deepEqual([...new Set(of('slide').filter((e) => !e.path).map((e) => e.fill))].sort(), ['#0000FF', '#15130F', '#FF0000']);
  assert.ok(of('paper').filter((e) => e.path && e.layer === 2).every((e) => e.fill === '#00FF00'));
  assert.deepEqual([...new Set(of('paper').filter((e) => !e.path).map((e) => e.fill))], [INK], 'red cannot be read well on cream: ink');
  assert.deepEqual([...new Set(of('pop').map((e) => e.fill))].sort(), ['#0000FF', '#00FF00', '#FF0000']);
});

test('his own caption words and a hidden caption: the look writes what the list holds and nothing else', () => {
  const own = [{ start: 0, end: 1.5, text: 'Mera apna {\\b1}shabd' }];
  for (const style of NEW) {
    const words = eventsOf(burned(style, { cues: own }).ass).filter((e) => !e.path).map((e) => e.text);
    assert.deepEqual([...new Set(words)], ['Mera', 'apna', '＼b1shabd'], `${style}: no tag gets through`);
    assert.equal(eventsOf(burned(style, { cues: [] }).ass).length, 0, style);
  }
});

test('Devanagari captions keep the look captions had before, to the letter', () => {
  const cues = [{ start: 0, end: 1.2, text: 'नमस्ते दोस्तो आज' }, { start: 1.2, end: 2.4, text: 'क्या हुआ' }];
  const plain = burned('colour', { cues }).ass;
  for (const style of NEW) assert.equal(burned(style, { cues }).ass, plain, style);
});

test('moving captions of their own style and captions without a highlight are not taken over', () => {
  for (const captions of [{ style: 'kinetic' }, { highlightWord: false }]) {
    for (const style of NEW) assert.equal(eventsOf(burned(style, { captions }).ass).length, 0, `${style} ${JSON.stringify(captions)}`);
  }
});

test('a video with a new look is made fresh when the look changes; the older looks keep their fingerprint', () => {
  const key = (style) => renderSettings(settingsFor(style), null).captionLooks;
  for (const style of NEW) assert.equal(key(style), 1, style);
  for (const style of ['colour', 'underline', 'highlighter', 'box', 'none']) assert.equal(key(style), undefined, style);
});

test('the script words reach the render: a pop-up word of the script pops', () => {
  const pkg = { scenes: [{ narration: 'Phone mein yeh setting turant band karo.', beats: [{ word: 'setting' }] }] };
  const { ass } = buildAss(clipCues(), { settings: settingsFor('pop'), frame: FRAME, keyTerms: captionKeyTerms(pkg), important: importantOf(pkg) });
  assert.ok(eventsOf(ass).some((e) => e.spring && e.text === 'setting'));
});


test('a blank line in a typed caption is reported, as with the plain looks, and a moving look is still drawn', () => {
  for (const style of ['paper', 'slide', 'pop']) {
    const made = burned(style, { cues: [{ start: 0, end: 2, text: 'Pehla\n\ndoosra' }], important: importantOf({ scenes: [] }) });
    assert.match(made.issues.map((i) => i.reason).join(), /line is empty/, style);
    assert.match(made.ass, /Pehla/, style); // the lines that fit are drawn, as the plain looks draw them; the render refuses the video for the issue
  }
});

test('a sign the caption font does not have gets the room another font draws it in, so no word lands on it', () => {
  // as libass draws them beside this font, of the size: an emoji 1.03, a Chinese letter 0.75
  assert.ok(widthOf('\u{1F680}', 100) >= 103, 'emoji');
  assert.ok(widthOf('\u{1F44D}\u{1F3FD}', 100) <= 104.1, 'a skin tone is drawn into its emoji');
  assert.ok(widthOf('\u2764\uFE0F', 100) <= 104.1, 'the mark after a sign takes no room');
  assert.ok(widthOf('\u{1F1EE}\u{1F1F3}', 100) >= 68, 'a flag');
  assert.ok(widthOf('\u4E2D', 100) >= 75, 'another script');
});

test('a dark marker colour of his is laid as a light tint on the paper, so the dark word on it can be read', () => {
  const seeThrough = (active) => burned('paper', { captions: { colors: { text: '#FFFFFF', active, key: '#22D3EE' } } }).ass.split('\n')
    .filter((l) => l.startsWith('Dialogue: 2,') && l.includes(',Fx,')).map((l) => parseInt(l.match(/\\1a&H([0-9A-F]{2})&/)?.[1] ?? '00', 16));
  assert.ok(seeThrough('#1E3A8A').every((a) => a >= 0x90), 'dark blue');
  assert.ok(seeThrough('#FFD23F').every((a) => a <= 0x10), 'yellow stays solid');
  assert.ok(seeThrough('#FFD23F').length > 10);
});

const outline = (d) => d.map(([, x, y]) => [x, y]);
/** Whether libass would fill this place of a drawn shape (nonzero winding). */
const filled = (points, [x, y]) => points.reduce((turns, [ax, ay], i) => {
  const [bx, by] = points[(i + 1) % points.length];
  if ((ay <= y) === (by <= y) || x >= ax + ((y - ay) * (bx - ax)) / (by - ay)) return turns;
  return turns + (by > ay ? 1 : -1);
}, 0) !== 0;
const boxed = (points) => { const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])]; return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); };

test('paper strip: what shows under the strip is two thin bands, with no gap, never on each other, far smaller than a second strip', () => {
  const [dx, dy, reach] = [5, 11, 18]; // the shadow of the As made size
  for (const [w, h, seed] of [[360, 150, 7], [900, 150, 11], [700, 265, 5], [260, 150, 1234]]) {
    const paper = outline(tornStrip(w, h, seed));
    const whole = paper.map(([x, y]) => [x + dx, y + dy]);
    const bands = underEdges(w, h, seed, { dx, dy, reach }).map(outline);
    let [shows, missed, twice] = [0, 0, 0];
    for (let x = 0.5; x < w + dx; x += 1) {
      for (let y = 0.5; y < h + dy; y += 1) {
        const on = bands.filter((band) => filled(band, [x, y])).length;
        if (on > 1) twice += 1;
        if (filled(whole, [x, y]) && !filled(paper, [x, y])) { shows += 1; missed += on ? 0 : 1; }
      }
    }
    const where = `${w} x ${h}: ${shows} places show, ${missed} have no band, ${twice} have two`;
    assert.ok(shows > 5 * w, where);
    assert.ok(missed <= shows * 0.05, where);
    assert.ok(twice <= 4, where);
    assert.ok(boxed(bands[0]) + boxed(bands[1]) < boxed(paper) / 2, `${where}: the bands cover ${boxed(bands[0]) + boxed(bands[1])} of ${boxed(paper)}`);
  }
  // and it is the bands that are written, not a whole second strip
  const events = eventsOf(burned('paper').ass);
  const paper = events.filter((e) => e.layer === 1 && e.fill === PAPER);
  const under = events.filter((e) => e.layer === 1 && e.fill !== PAPER);
  const shadows = under.filter((e) => e.raw.includes('\\blur'));
  assert.ok(paper.length && shadows.length === paper.length * 2);
  // a soft shape is what costs: none of them may be as large as the paper
  for (const e of shadows) assert.ok(boxed(e.points) < Math.max(...paper.map((p) => boxed(p.points))) / 2, `a soft ${e.fill} shape as large as the paper`);
});

test('paper strip: a marker lies on its own strip from its first frame, it never comes up from under the paper', () => {
  const events = eventsOf(burned('paper').ass);
  /** How far below its resting place a part is at second t. */
  const low = (e, t) => {
    const move = e.raw.match(/\\move\(([^)]*)\)/);
    if (!move) return 0;
    const [, y1, , y2, , ms] = move[1].split(',').map(Number);
    return (y1 - y2) * Math.max(0, 1 - ((t - e.from) * 1000) / ms);
  };
  const strips = events.filter((e) => e.layer === 1 && e.fill === PAPER);
  const markers = events.filter((e) => e.layer === 2);
  let early = 0;
  for (const marker of markers) {
    const strip = strips.find((s) => s.org.join() === marker.org.join() && s.from <= marker.from && marker.from < s.to);
    assert.ok(strip, `a strip under the marker at ${marker.from}`);
    if (marker.from - strip.from < 0.12) early += 1;
    for (const after of [0, 0.033, 0.066, 0.1]) {
      const t = marker.from + after;
      assert.ok(Math.abs(low(marker, t) - low(strip, t)) <= 1.5, `at ${t.toFixed(2)} s the marker is ${low(marker, t).toFixed(1)} px low, its strip ${low(strip, t).toFixed(1)}`);
    }
  }
  assert.ok(early > 0 && markers.length > early, 'both kinds: a word said while the strip lands, and one said later');
});

/** A link: one "word" far wider than the screen, of `n` letters. */
const link = (n) => `https://made-up.example/${'a1b2c3'.repeat(40)}`.slice(0, n);

test('a very long word: the video is made, no header for its sake, letters of 48 px or more, and it is said not to fit', () => {
  for (const style of NEW) {
    for (const n of [44, 90, 140]) {
      for (const face of [{}, { faceTop: 500, faceBottom: 1100 }]) {
        const what = `${style}, ${n} letters, ${face.faceBottom ? 'a measured face' : 'no face'}`;
        const made = burned(style, { cues: [{ start: 0, end: 2, text: link(n) }], cue: face });
        assert.equal(made.headerHeight, 0, `${what}: the picture keeps its size`);
        const sizes = eventsOf(made.ass).filter((e) => !e.path).map((e) => e.size);
        assert.ok(sizes.length && sizes.every((size) => size >= 48), `${what}: letters of ${sizes[0]} px`);
        assert.ok(made.issues.some((i) => i.reason === 'wider than the safe area'), `${what}: it is said`);
      }
    }
  }
});

test('a long word that can fit is made small enough to fit', () => {
  for (const style of NEW) {
    const made = burned(style, { cues: [{ start: 0, end: 2, text: 'responsibilities' }] });
    for (const e of eventsOf(made.ass).filter((x) => !x.path)) {
      const { left, right } = extent(e);
      assert.ok(left >= 72 && right <= 1080 - 150, `${style}: ${e.size} px letters from ${left} to ${right}`);
    }
  }
});

/** His face from `faceTop` to `faceBottom`, a caption of two full lines. */
const TWO_LINES = 'Aaj hum dekhenge ki paise wapas kaise milenge';
const beside = (style, faceTop, faceBottom, text = TWO_LINES) => burned(style, { cues: [{ start: 0, end: 2, text }], cue: { faceTop, faceBottom } });

test('a moving look never makes the picture smaller where the plain captions do not: the video has the plain ones then', () => {
  assert.equal(beside('colour', 300, 1260).headerHeight, 0, 'the plain captions fit under his chin');
  const left = beside('paper', 300, 1260);
  assert.equal(left.headerHeight, 0);
  assert.equal(left.plainForRoom, true);
  assert.equal(left.ass, beside('colour', 300, 1260).ass, 'to the byte');
  let [places, moving, both] = [0, 0, 0];
  for (const text of [TWO_LINES, 'paise wapas']) {
    for (let faceTop = 220; faceTop <= 700; faceTop += 80) {
      for (let faceBottom = faceTop + 400; faceBottom <= 1500; faceBottom += 60) {
        const plain = beside('colour', faceTop, faceBottom, text);
        for (const style of NEW) {
          const made = beside(style, faceTop, faceBottom, text);
          places += 1;
          if (made.headerHeight) assert.ok(plain.headerHeight, `${style}, his face ${faceTop} to ${faceBottom}: a header the plain captions do not need`);
          moving += made.drawn?.length ? 1 : 0;
          both += made.headerHeight ? 1 : 0;
        }
      }
    }
  }
  assert.ok(moving > places * 0.9 && both > 0, `${moving} of ${places} keep their look, ${both} of them under a header the plain ones need too`);
});

test('one caption that would not fit is enough for the whole video', () => {
  const cues = [{ start: 0, end: 2, text: 'paise wapas' }, { start: 2, end: 4, text: TWO_LINES }];
  const made = burned('paper', { cues, cue: { faceTop: 300, faceBottom: 1260 } });
  assert.equal(made.plainForRoom, true);
  assert.ok(!made.drawn && !eventsOf(made.ass).length, 'the short one too: one look for the video');
});
