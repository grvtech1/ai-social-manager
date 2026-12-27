// The caption over the player of the Edit screen is the caption of the video: the same words together, for the same time, wrapped the same way, in letters of the
// same size, with the same words coloured. Held here to the render's own functions, on made-up sentences.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor, withCaptions as withCaptionsOf } from '../src/content/caption-lines.js';
import { besideHidden, moveShifted, onScreenWords, quietIn } from '../src/edit/captions.js';
import { markUnsaid } from '../src/edit/cut-captions.js';
import { captionKeyTerms, captionLineWidth, chunkNarration, cueFitter, lineFitter, mergeShortCues, wordTimedCues } from '../src/media/captions.js';
import { measure, wrapText } from '../src/media/fonts.js';
import { captionCues, cueAt, linesOf, wordAt } from '../public/v5/features/edit/cap.cues.js';
import { captionRows, captionStyle, hideCommand } from '../public/v5/features/edit/cap.model.js';
import { captionSpot, DROP, EM } from '../public/v5/features/edit/cap.sample.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

const DEFAULTS = JSON.parse(fs.readFileSync(new URL('../config/default-settings.json', import.meta.url), 'utf8'));
const withCaptions = (captions) => ({ ...DEFAULTS, production: { ...DEFAULTS.production, captions: { ...DEFAULTS.production.captions, ...captions } } });
const textOf = (words) => words.map((w) => w.text).join(' ');

/** The same made-up numbers every time. */
function dice(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}
const SHORT = ['Seeds', 'aur', 'ye', '3.5', 'lakh', 'water', 'in', 'the', 'roots', 'grow'];
const LONG = ['photosynthesis', 'greenhouse-controller', 'automatically', 'extraordinarily-long-words-here'];

/** One point of a recording: sentences of made-up words with their times. */
function point(roll) {
  let t = 0;
  let i = 0;
  return Array.from({ length: 2 + Math.floor(roll() * 4) }, () => {
    const many = 1 + Math.floor(roll() * 8);
    const words = Array.from({ length: many }, (_, n) => {
      const word = (roll() < 0.18 ? LONG : SHORT)[Math.floor(roll() * 4)];
      const mark = n === many - 1 ? (roll() < 0.25 ? '' : '.') : roll() < 0.15 ? ',' : '';
      const start = t;
      const end = start + 0.12 + roll() * 0.4;
      t = end + roll() * 0.15;
      return { i: i++, text: `${word}${mark}`, start, end, kept: true };
    });
    t += 0.1 + roll() * 0.7;
    return words;
  });
}

/** What the render puts on screen for one point (src/media/render.js). */
function rendered(said, hidden, settings) {
  const c = settings.production.captions;
  const frame = { w: 1080 };
  const chunks = besideHidden(said, hidden).flatMap((part) => chunkNarration(textOf(part), { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine: lineFitter(settings, frame) }));
  return mergeShortCues(quietIn(wordTimedCues(chunks, said, Infinity), hidden), { fits: cueFitter(settings, frame, c.maxLines) });
}

test('the same words stand together for the same time as in the video, long words, commas, quick words and a hidden sentence too', () => {
  const roll = dice(7);
  let joined = 0;
  for (let n = 0; n < 160; n += 1) {
    const settings = withCaptions({ maxWordsPerChunk: 2 + (n % 2), fontSize: [76, 61, 91][n % 3], ...(n % 4 === 3 ? { position: { x: 0.5, y: 1, scale: 1 } } : {}) });
    const pkg = { editSettings: { captions: settings.production.captions.position === 'lower' ? {} : { position: settings.production.captions.position } } };
    const look = captionStyle(pkg, settings);
    const { room } = captionSpot(pkg, settings);
    assert.equal(room, captionLineWidth(settings, { w: 1080 }));
    const sentences = point(roll);
    const words = sentences.flat();
    const off = sentences.findIndex((s, k) => n % 5 === 0 && k > 0 && s.at(-1).end - s[0].start > 0.5);
    const doc = { words, lines: sentences.map((s, k) => ({ k, words: s.map((w) => w.i) })) };
    const rows = sentences.map((s, k) => ({ k, id: `a:${k + 1}`, text: textOf(s), ...(k === off ? { hide: true } : {}) }));
    const cues = captionCues(doc, rows, look, { clock: { starts: words.map((w) => w.start), rates: words.map(() => 1) }, width: (text) => measure(text, look.size, 800), room }).filter((c) => c.words.length);
    const said = sentences.filter((_, k) => k !== off).flat();
    const hidden = off < 0 ? [] : [{ start: sentences[off][0].start, end: sentences[off].at(-1).end, words: [] }];
    const video = rendered(said, hidden, settings);
    assert.deepEqual(cues.map((c) => textOf(c.words)), video.map((c) => c.text), `point ${n}`);
    for (const [j, c] of cues.entries()) {
      assert.ok(Math.abs(c.from - video[j].start) < 1e-6 && Math.abs(c.to - video[j].end) < 1e-6, `point ${n}, caption ${j}: ${c.from} to ${c.to}, in the video ${video[j].start} to ${video[j].end}`);
      const lines = wrapText(video[j].text, { size: look.size, weight: 800, maxWidth: room }).lines;
      assert.deepEqual(linesOf(c.words, (text) => measure(text, look.size, 800), room).map(textOf), lines, 'on the same lines');
    }
    joined += video.filter((c) => c.text.split(' ').length > settings.production.captions.maxWordsPerChunk + 1).length;
  }
  assert.ok(joined > 40, `captions of quick words that were joined: ${joined}`);
});

const SCRIPT = ['Claude ne police ko ek fake tip bhej di.', 'Ye 3.5 lakh logon ne dekha.', 'Aapka phone bhi sunta hai na?', 'Comment mein batao kya karna chahiye.'];
/** The sentences as a recogniser writes them: two words for one, one for two, a word it did not hear, another spelling. */
const HEARD = ['Claude ne police ko ek fake tip bhej di', 'ye saadhe teen lakh logon ne dekha', 'aap ka phone bhi sunta hai', 'comment me bata do kya karna chahiye'];

test('his own words, and words heard another way, are coloured when the video colours them; also with a cut and a long pause between', () => {
  const roll = dice(11);
  for (let n = 0; n < 60; n += 1) {
    let t = 0.4;
    const spoken = HEARD.map((s) => { t += 0.2 + roll(); return s.split(' ').map((text) => { const w = { text, start: t, end: t + 0.15 + roll() * 0.4 }; t = w.end + roll() * 0.12; return w; }); });
    const said = spoken.flat();
    const lines = SCRIPT.map((text, k) => ({ id: `a:${k + 1}`, sceneId: 'a', text, status: 'kept', takeId: 'tk', start: spoken[k][0].start, end: spoken[k].at(-1).end }));
    const cut = n % 3 === 0 ? [{ firstWord: 3, lastWord: 3 + (n % 2), from: said[3].start, to: said[3 + (n % 2)].end }] : [];
    const typed = SCRIPT.map((text) => { const list = text.split(' '); const at = Math.floor(roll() * list.length); return [[...list.slice(0, at), 'bilkul', 'naya', ...list.slice(at)], list.filter((_, i) => i !== at), list.map((w, i) => (i === at ? '1' : w))][Math.floor(roll() * 3)].join(' '); });
    const pkg = {
      scenes: [{ id: 'a', narration: SCRIPT.join(' ') }],
      takePlan: { engine: 'lines', lines, wordCuts: cut.length ? [{ takeId: 'tk', ranges: cut }] : [] },
      editSettings: { captions: { lines: lines.filter((_, k) => (n + k) % 2).map((l) => ({ lineId: l.id, was: l.text, from: l.text, text: typed[Number(l.id.slice(2)) - 1] })) } },
    };
    const doc = buildDoc({ pkg, take: { id: 'tk', words: said }, rules: pauseRules(1) });
    const clock = outputClock(doc);
    const look = captionStyle(pkg, withCaptions({}));
    const mine = captionCues(doc, captionRows(doc, captionLinesFor(pkg, { tk: said })), look, { clock, width: (text) => measure(text, look.size, 800), room: 1047 }).flatMap((c) => c.words);
    // the clip the render reads: its words, and where each sentence landed
    const inClip = doc.words.filter((w) => w.kept).map((w) => ({ line: w.line, text: w.text, start: clock.starts[w.i], end: clock.starts[w.i] + w.end - w.start }));
    const landed = lines.map((l, k) => { const its = inClip.filter((w) => doc.lines[w.line].id === l.id); return { id: l.id, sceneId: 'a', text: SCRIPT[k], start: its[0].start, end: its.at(-1).end }; });
    const mark = (list) => markUnsaid(list, { told: lines, wordCuts: pkg.takePlan.wordCuts, wordsByTake: { tk: said }, segments: [{ takeId: '', in: 0, out: 0 }] });
    const video = onScreenWords({ scenes: pkg.scenes, lines: withCaptionsOf(mark(landed), pkg, mark), words: inClip })[0].words;
    assert.deepEqual(mine.map((w) => w.text), video.map((w) => w.text), `script ${n}`);
    mine.forEach((w, i) => assert.ok(Math.abs(w.from - video[i].start) < 0.002 && Math.abs(w.to - video[i].end) < 0.002, `script ${n}, "${w.text}": ${w.from.toFixed(3)} to ${w.to.toFixed(3)}, in the video ${video[i].start} to ${video[i].end}`));
  }
});

test('the words the video colours by itself are the same ones, and none when Setup has it off', () => {
  const pkg = { scenes: [{ narration: 'A tree of 3.5 lakh leaves, (12) of them red.', beats: [{ word: 'Leaves' }, { word: 'on' }] }, { narration: 'No number here.' }] };
  assert.deepEqual(captionStyle(pkg, DEFAULTS).keys, captionKeyTerms(pkg));
  assert.ok(captionStyle(pkg, DEFAULTS).keys.has('35'));
  assert.equal(captionStyle(pkg, withCaptions({ keyTerms: false })).keys.size, 0);
  assert.equal(captionStyle(pkg, DEFAULTS).colours.key, DEFAULTS.production.captions.colors.key);
});

test('the letters are as large, and stand as high, as the renderer sets them: by the full height the font file names', () => {
  const file = fs.readFileSync(new URL('../public/fonts/Inter_800ExtraBold.ttf', import.meta.url));
  const table = (name) => { for (let i = 0; i < file.readUInt16BE(4); i += 1) if (file.toString('latin1', 12 + i * 16, 16 + i * 16) === name) return file.readUInt32BE(20 + i * 16); return -1; };
  const [up, down] = [file.readUInt16BE(table('OS/2') + 74), file.readUInt16BE(table('OS/2') + 76)];
  assert.equal(EM, file.readUInt16BE(table('head') + 18) / (up + down));
  assert.equal(DROP, down / (up + down));
});

const words = takeWords(48);
const run = (pkg, command) => applyEditorCommand({ package: pkg }, command, { takeWords: words, takeLimit: 30 }).project.package;
const docOf = (pkg) => buildDoc({ pkg, take: { id: 'tk_a', words }, rules: pauseRules(1) });
function cuesOf(pkg, opts) {
  const doc = docOf(pkg);
  const look = captionStyle(pkg, withCaptions({}));
  return captionCues(doc, captionRows(doc, captionLinesFor(pkg, { tk_a: words }), opts), look, { clock: outputClock(doc), width: (text) => measure(text, look.size, 800), room: 1047 });
}

test('at a time: the caption and the word being said; between two sentences a still player shows the next one, in a sentence without a caption none', () => {
  const pkg = baseProject().package;
  const cues = cuesOf(pkg);
  assert.ok(cues.every((c, i) => c.to > c.from && (i === 0 || c.from >= cues[i - 1].to - 1e-9)), 'in order, one at a time');
  const heard = cuesOf(pkg, { heard: true });
  const at = words[3].start + 0.01;
  const cue = cueAt(heard, at);
  assert.equal(cue.words[wordAt(cue, at)].text, 'w3', 'word for word when the words are his');
  assert.equal(cueAt(heard, 9999), null);
  assert.equal(cueAt(heard, 9999, { near: true }), heard.at(-1));
  const row = captionRows(docOf(pkg), captionLinesFor(pkg, { tk_a: words }))[0];
  const quiet = cuesOf(run(pkg, hideCommand(row)));
  assert.equal(cueAt(cues, words[1].start).k, 0);
  for (const near of [false, true]) assert.equal(cueAt(quiet, words[1].start, { near }), null);
  assert.equal(cueAt(quiet, -1, { near: true }).k, 1, 'the next one that has words');
  const cut = cuesOf(run(pkg, { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 0, lastWord: 1 }], cut: true }));
  assert.equal(cut[0].from, words[2].start, 'it starts with the first word he keeps');
});

test('a caption he moved: it and its neighbours stand as long, and colour each word at the same moment, as in the video', () => {
  const roll = dice(23);
  const look = captionStyle({ editSettings: { captions: {} } }, withCaptions({}));
  let squeezed = 0;
  for (let n = 0; n < 200; n += 1) {
    const sentences = point(roll);
    const said = sentences.flat();
    const doc = { words: said, lines: sentences.map((s, k) => ({ k, words: s.map((w) => w.i) })) };
    const shifts = sentences.map(() => (roll() < 0.5 ? 0 : Math.round(roll() * 30 - 15)));
    const cuesWith = (shiftOf) => captionCues(doc, sentences.map((s, k) => ({ k, id: `p${k}:1`, text: textOf(s), shift: shiftOf(k) })), look, { clock: { starts: said.map((w) => w.start), rates: said.map(() => 1) }, width: (text) => measure(text, look.size, 800), room: 1047 });
    const still = cuesWith(() => 0);
    const ms = (t) => Math.round(t * 1000) / 1000; // the clip's words come in whole milliseconds (src/edit/plan.js)
    const video = moveShifted(still.map((c) => ({ start: ms(c.from), end: ms(c.to), shift: shifts[c.k], wordTimes: c.words.map((w) => ({ start: ms(w.at), end: ms(w.end) })) })));
    const mine = cuesWith((k) => shifts[k]);
    assert.deepEqual(mine.map((c) => textOf(c.words)), still.map((c) => textOf(c.words)), `recording ${n}: the same words together`);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.004, `recording ${n}, ${what}: ${a}, in the video ${b}`);
    mine.forEach((c, j) => {
      near(c.from, video[j].start, `caption ${j} comes`);
      near(c.to, video[j].end, `caption ${j} goes`);
      c.words.forEach((w, i) => { near(w.at, video[j].wordTimes[i].start, `caption ${j}, word ${i} starts`); near(w.end, video[j].wordTimes[i].end, `caption ${j}, word ${i} ends`); });
      if (c.words.some((w, i) => Math.abs(w.at - still[j].words[i].at - (shifts[c.k] / 10)) > 0.01)) squeezed += 1;
    });
  }
  assert.ok(squeezed > 50, `captions whose words had to be drawn inside: ${squeezed}`);
});
