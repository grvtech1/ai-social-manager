// The moving caption looks on the app's screens (capfx/preview.js, cap.stage.js): the player draws the very parts the video's caption file is written
// from, stands still where less motion is asked for, and does no work when nothing moves. Made-up words; nothing is read from disk but the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assEscape, assTime, buildAss, captionKeyTerms } from '../src/media/captions.js';
import { defaultSettings } from '../src/core/settings.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot, captionSvg } from '../public/v5/features/edit/cap.sample.js';
import { createCaptionStage } from '../public/v5/features/edit/cap.stage.js';
import { LOOKS } from '../public/v5/features/edit/capfx/index.js';
import { breakWidth } from '../public/v5/features/edit/capfx/layout.js';
import { crowds, lookTrack } from '../public/v5/features/edit/capfx/preview.js';
import { fxEvents } from '../public/v5/features/edit/capfx/write-ass.js';
import { clipCues, FRAME, settingsFor } from './caption-looks-fixture.js';
import { sampleMarkup } from '../public/v5/features/settings/sample.page.js';
import { lookPrint } from '../public/v5/features/captions/captions.draw.js';
import { captionsSheet } from '../public/v5/features/captions/captions.view.js';
import { sampleView } from '../public/v5/features/edit/cap.sample.js';
import { CS } from '../public/v5/strings/en.capsound.js';
import { drawnOf } from './caption-looks-frames-helpers.js';

const PKG = { scenes: [{ narration: 'Aaj hum dekhenge.', beats: [{ word: 'paise' }] }] };
const words = (text) => text.split(/\s+/);
/** The render's cues as the page has them (cap.cues.js captionCues): the same words, each with its time. */
const onPage = (cues) => cues.map((c, k) => ({ k, from: c.start, to: c.end, words: c.wordTimes.map((w, i) => ({ k, text: words(c.text)[i], from: w.start, to: w.end })), ...(c.marginV ? { marginV: c.marginV } : {}) }));
/** The font's own widths, as the page's canvas measures them. */
const measure = (text, em) => breakWidth(text, em);

function both(style, { cue = {}, face = null, captions = {} } = {}) {
  const settings = settingsFor(style, captions);
  const cues = clipCues(settings).map((c) => ({ ...c, ...cue }));
  const look = captionStyle(PKG, settings);
  const spot = captionSpot(PKG, settings, face);
  const made = buildAss(cues.map((c) => ({ ...c, ...face })), { settings, frame: FRAME, keyTerms: captionKeyTerms(PKG), important: look.important });
  return { cues, look, spot, made };
}
const fileLines = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue: '));

test('what the player draws from is what the file is written from: the same lines, to the byte', () => {
  for (const style of Object.keys(LOOKS)) {
    for (const [name, given] of [['usual', {}], ['face', { face: { safeBottom: 470, faceTop: 300, faceBottom: 900 } }], ['seam', { cue: { marginV: 900 } }], ['moved and big', { captions: { fontSize: 91, position: { x: 0.5, y: 0.6, scale: 1 } } }]]) {
      const { cues, look, spot, made } = both(style, given);
      const track = lookTrack(onPage(cues), { look, spot, measure });
      const page = cues.flatMap((_, i) => fxEvents(track.parts(i), { time: assTime, escape: assEscape }));
      assert.deepEqual(page, fileLines(made.ass), `${style} ${name}`);
    }
  }
});

test('where less motion is asked for, a look stands at rest: nothing rises, wipes, springs or slides', () => {
  for (const style of Object.keys(LOOKS)) {
    const { cues, look, spot } = both(style);
    const track = lookTrack(onPage(cues), { look, spot, measure, motion: false });
    for (let i = 0; i < cues.length; i += 1) {
      assert.ok(track.parts(i).every((p) => !p.rise && !p.wipe && !p.spring), `${style} ${i}`);
    }
    if (style !== 'slide') continue;
    const boxes = track.parts(0).filter((p) => p.box);
    assert.equal(boxes.length, cues[0].wordTimes.length, 'one box a word: it goes there at once');
  }
});

/** The stage over a stand-in for the page: every write of the picture is counted. */
function staged(style, { reduced = false, near = false, cues: given = null, texts = null, bare = [] } = {}) {
  const settings = settingsFor(style);
  const cues = given ?? clipCues(settings);
  let inner = '';
  let writes = 0;
  const svg = { set innerHTML(v) { inner = v; writes += 1; }, get innerHTML() { return inner; } };
  const stage = createCaptionStage({ slot: () => svg, say: () => null, measure, reduced: () => reduced });
  const page = onPage(cues).map((c) => (texts ? { ...c, words: c.words.map((w, i) => ({ ...w, text: texts[i % texts.length] })) } : c));
  stage.show({ cues: [...page, ...bare], inVideo: (t) => t, look: captionStyle(PKG, settings), spot: captionSpot(PKG, settings), near });
  return { stage, cues, inner: () => inner, writes: () => writes };
}

test('the player at 60 frames a second writes the picture only when it changes', (t) => {
  for (const style of Object.keys(LOOKS)) {
    const s = staged(style);
    const before = s.writes();
    let parts = 0;
    const began = process.hrtime.bigint();
    for (let k = 0; k < 20 * 60; k += 1) {
      s.stage.at(k / 60);
      parts = Math.max(parts, (s.inner().match(/<(path|text)\b/g) ?? []).length);
    }
    const writes = s.writes() - before;
    const each = Number(process.hrtime.bigint() - began) / 1e6 / 1200; // its own counting of the pieces is in this too
    t.diagnostic(`${style}: ${writes} writes in 1200 frames, at most ${parts} drawn pieces, ${each.toFixed(3)} ms a frame`);
    // most frames change nothing: only the short moves (a rise, the marker, a spring, the box) are drawn frame by frame
    assert.ok(writes < 1200 * 0.6, `${style}: ${writes} writes`);
    assert.ok(parts > 0 && parts <= 60, `${style}: ${parts} pieces`);
  }
});

test('the stage: the paper is down before the first word, a still player between captions shows the next one at rest', () => {
  const s = staged('paper', { cues: [{ start: 1, end: 3, text: 'Aaj hum', wordTimes: [{ start: 1, end: 1.5 }, { start: 1.5, end: 3 }] }] });
  s.stage.at(0.5);
  assert.equal(s.inner(), '');
  s.stage.at(0.95);
  assert.match(s.inner(), /#FBF6E9/);
  const still = staged('paper', { near: true, cues: [{ start: 5, end: 7, text: 'Aaj hum', wordTimes: [{ start: 5, end: 5.5 }, { start: 5.5, end: 7 }] }] });
  still.stage.at(1);
  assert.match(still.inner(), /#FBF6E9/);
  assert.match(still.inner(), /data-capline="0"/);
});

test('a still player in a sentence whose caption is hidden shows none, not the one after it', () => {
  const two = [{ start: 1, end: 3, text: 'Aaj hum', wordTimes: [{ start: 1, end: 2 }, { start: 2, end: 3 }] }, { start: 5, end: 7, text: 'phir milenge', wordTimes: [{ start: 5, end: 6 }, { start: 6, end: 7 }] }];
  const s = staged('paper', { near: true, cues: two, bare: [{ k: 1, from: 3, to: 5, words: [] }] });
  s.stage.at(4);
  assert.equal(s.inner(), '');
  s.stage.at(2);
  assert.match(s.inner(), /Aaj/);
});

test('over Devanagari words the player draws the plain colour look, as the video does', () => {
  const s = staged('paper', { texts: ['नमस्ते', 'दोस्तों'] });
  s.stage.at(1);
  assert.match(s.inner(), /<tspan/);
  assert.doesNotMatch(s.inner(), /#FBF6E9/);
});

test('the still pictures of the panel: each look is drawn at rest, with its own shape', () => {
  const two = [{ text: 'paise' }, { text: 'wapas' }];
  const of = (style) => String(captionSvg({ words: two, on: 1, look: captionStyle(PKG, settingsFor(style)), spot: captionSpot(null, defaultSettings()), measure }));
  assert.match(of('paper'), /#FBF6E9/);
  assert.match(of('paper'), /#FFD23F/);
  assert.match(of('slide'), /<path[^>]*fill="#FFD23F"/);
  assert.doesNotMatch(of('pop'), /<path/);
  assert.match(of('pop'), /#FFD23F/, 'the word the script puts on screen');
});

test('the small pictures of Settings and of the caption panel set the three looks in the same letter size, inside their frame', () => {
  const letters = (markup) => [...new Set([...markup.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1])))];
  const inside = (markup, where) => {
    const [x, y, w, h] = markup.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
    const words = drawnOf(markup).words;
    assert.ok(words.length, `${where}: no words`);
    for (const { text, box } of words) assert.ok(box.left >= x && box.right <= x + w && box.top >= y && box.bottom <= y + h, `${where}: "${text}" is cut off`);
  };
  for (const fontSize of [61, 76, 91]) {
    const seen = Object.keys(LOOKS).map((style) => {
      const captions = { ...settingsFor(style, { fontSize }).production.captions, maxWordsPerChunk: 4 };
      const settings = { ...settingsFor(style), production: { ...settingsFor(style).production, captions } };
      const panel = String(sampleMarkup(captions));
      const print = String(lookPrint({ picture: null, caption: { lines: [['Phone', 'mein'], ['extraordinary', '₹500']], x: 501, bottom: 1450, size: fontSize }, look: captionStyle({}, settings) }));
      inside(panel, `${style} ${fontSize} Settings`);
      inside(print, `${style} ${fontSize} caption panel`);
      return [letters(panel).join(), letters(print).join()];
    });
    assert.deepEqual(seen, [seen[0], seen[0], seen[0]], `at ${fontSize}: ${JSON.stringify(seen)}`);
  }
});

/** A Hinglish video with Hindi letters in two of its three captions; the middle one is all Latin. */
const MIXED = ['नमस्ते दोस्तों', 'ChatGPT open', 'करो अभी'];
const mixedPkg = (editSettings) => ({ scenes: MIXED.map((narration, i) => ({ id: `s${i}`, narration })), ...(editSettings ? { editSettings } : {}) });
const timedCues = (texts) => texts.map((text, i) => ({ start: i * 2, end: i * 2 + 2, text, wordTimes: words(text).map((_, n) => ({ start: i * 2 + n * 0.6, end: i * 2 + n * 0.6 + 0.6 })) }));
/** A moving look draws paths (strips, boxes) or sets every letter at its own x; the plain look does neither. */
const moves = (markup) => /<path d="M|<text x="[\d.]+ [\d.]+ /.test(String(markup));

function playerAt(look, spot, texts, at) {
  let inner = '';
  const svg = { set innerHTML(v) { inner = v; }, get innerHTML() { return inner; } };
  const stage = createCaptionStage({ slot: () => svg, say: () => null, measure });
  stage.show({ cues: onPage(timedCues(texts)), inVideo: (t) => t, look, spot, near: false });
  stage.at(at);
  return inner;
}

test('one Hindi word anywhere in the video: player, sample and panel show the plain look the video has', () => {
  const settings = settingsFor('paper');
  const [look, spot] = [captionStyle(mixedPkg(), settings), captionSpot(mixedPkg(), settings)];
  const { ass } = buildAss(timedCues(MIXED), { settings, frame: FRAME });
  assert.ok(!ass.includes(',Fx,,'), 'the video draws no moving look');
  const latin = words(MIXED[1]).map((text) => ({ text }));
  const caption = { lines: [words(MIXED[1])], size: 76, x: 501, bottom: 1450 }; // the still shows the Latin caption
  const drawn = {
    player: playerAt(look, spot, MIXED, 2.7),
    sample: captionSvg({ words: latin, on: 1, look, spot, measure }),
    button: sampleView({ words: latin, look, spot, measure }),
    print: lookPrint({ caption, look, measure }),
  };
  for (const [where, markup] of Object.entries(drawn)) {
    assert.match(String(markup), /ChatGPT|>C</, `${where} shows the caption`);
    assert.ok(!moves(markup), `${where} shows no moving look`);
  }
  assert.ok(String(captionsSheet({ look, place: 'usual', still: { caption }, measure })).includes(CS.hindiKeeps), 'and the panel says why');
});

test('the player decides from every caption it has, also where the script itself has no Hindi letter', () => {
  const settings = settingsFor('paper');
  const [look, spot] = [captionStyle(PKG, settings), captionSpot(PKG, settings)];
  assert.ok(!moves(playerAt(look, spot, MIXED, 2.7)), 'words he was heard saying count too');
  assert.ok(moves(playerAt(look, spot, ['Hello friends', MIXED[1], 'do it now'], 2.7)), 'and with none the look moves');
});

test('Hindi letters that the video does not show take no look away', () => {
  const settings = settingsFor('paper');
  const corrected = mixedPkg({ captions: { lines: [{ lineId: 'a', was: MIXED[0], text: 'Namaste dosto' }, { lineId: 'b', was: MIXED[2], hide: true }] } });
  const byHand = mixedPkg({ captions: { cues: [{ start: 0, end: 2, text: 'ChatGPT open' }] } });
  for (const pkg of [corrected, byHand]) {
    const look = captionStyle(pkg, settings);
    assert.ok(moves(captionSvg({ words: [{ text: 'ChatGPT' }], look, spot: captionSpot(pkg, settings), measure })));
  }
  const typed = captionStyle(mixedPkg({ captions: { cues: [{ start: 0, end: 2, text: 'करो' }] } }), settings);
  assert.ok(!moves(captionSvg({ words: [{ text: 'ChatGPT' }], look: typed, spot: captionSpot(PKG, settings), measure })), 'typed Hindi letters do');
});

test('where his face leaves too little room: player, sample and panel show the plain look, and the panel says why', () => {
  const settings = settingsFor('paper');
  const text = 'Remember everything';
  const face = { faceTop: 300, faceBottom: 1270 };
  const spot = captionSpot(PKG, settings, face);
  const cues = onPage(timedCues([text]));
  const base = captionStyle(PKG, settings);
  const crowded = Object.keys(LOOKS).filter((style) => crowds(cues, { ...base, style }, spot, measure));
  assert.deepEqual(crowded, ['paper'], 'as the video decides');
  assert.equal(buildAss(timedCues([text]).map((c) => ({ ...c, ...face })), { settings, frame: FRAME }).plainForRoom, true);
  const look = { ...base, crowded };
  const said = words(text).map((t) => ({ text: t }));
  for (const [where, markup] of Object.entries({
    player: playerAt(look, spot, [text], 0.5),
    sample: captionSvg({ words: said, on: 1, look, spot, measure }),
    button: sampleView({ words: said, look, spot, measure }),
  })) assert.ok(!moves(markup), `${where} shows no moving look`);
  assert.ok(moves(captionSvg({ words: said, on: 1, look: { ...look, style: 'slide' }, spot, measure })), 'another look that fits is drawn');
  const caption = { lines: [['Remember', 'everything']], size: 76, x: 501, bottom: 1450 };
  const sheet = String(captionsSheet({ look, place: 'usual', still: { caption }, measure }));
  assert.ok(sheet.includes(CS.roomKeeps) && !sheet.includes(CS.hindiKeeps), 'the panel says why');
  assert.ok(!String(captionsSheet({ look: { ...look, style: 'slide' }, place: 'usual', still: { caption }, measure })).includes(CS.roomKeeps));
});
