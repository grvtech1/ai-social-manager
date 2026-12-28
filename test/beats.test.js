// Word-timed pop-ups: what pops (own beats, else the visual, numbers and stressed words), when
// (on the spoken word, never crowded, never under a card) and how it is drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { defaultSettings } from '../src/core/settings.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { decodeRgba } from '../src/media/page-pixels.js';
import { fingerprintFixes, renderSettings } from '../src/media/render.js';
import { svgToPng } from '../src/media/slides.js';
import { autoBeats, beatFrames, parseFigure, placeBeats, pointAsShown, sceneBeats, standingBeats, stressedWords } from '../src/media/beats.js';
import { sceneSchema } from '../src/content/package-schema.js';
import { measure } from '../src/media/fonts.js';

const scene = (narration, visual, cue = null, role = 'explanation') => ({ id: 's1', role, narration, visual, claimIds: [], ...(cue ? { delivery: { cue } } : {}) });
const colors = { accent: '#22d3ee', success: '#34D399', warning: '#FBBF24' };

test('stressed words come from the cue, each with the word after it', () => {
  assert.deepEqual(stressedWords('Seedha pip install *mat* karna. / *Ruko*, // ye *80* se'), [
    { word: 'mat', next: 'karna' }, { word: 'Ruko', next: null }, { word: '80', next: 'se' },
  ]);
  assert.deepEqual(stressedWords(null), []);
});

test('a stat counts up on the number said, steps tick off, a short title pops', () => {
  const stat = autoBeats(scene('Format chuno, 80 se zyada languages milti hain.', { type: 'stat', value: '80+', label: 'languages' }));
  assert.deepEqual(stat[0], { word: '80', text: '80+', kind: 'number', label: 'languages' });
  const flow = autoBeats(scene('Settings kholo, phir Personalization pe jao.', { type: 'flow', steps: ['Settings', 'Personalization'] }));
  assert.deepEqual(flow.map((b) => [b.kind, b.text]), [['check', 'Settings'], ['check', 'Personalization']]);
  const title = autoBeats(scene('Iska naam hai Custom Instructions.', { type: 'title', headline: 'Custom Instructions' }));
  assert.equal(title[0].text, 'Custom Instructions');
});

test('stressed words pop, but never verbs, reactions, question words or the hook', () => {
  const s = scene('Rule simple hai, test pass karo. Bas.', { type: 'cta', headline: 'x' }, 'Rule *simple* hai, / test pass *karo*. // *Bas*.');
  assert.deepEqual(autoBeats(s).map((b) => b.text), ['simple']);
  assert.deepEqual(autoBeats(scene('Ye kya hai?', { type: 'title', headline: 'Kya?' }, 'Ye *kya* hai?')), []);
  assert.deepEqual(autoBeats(scene('Tumhe time nahi?', { type: 'title', headline: 'Time' }, 'Tumhe *time* nahi?', 'hook')), []);
  // A stressed word that means little alone takes the next word with it.
  assert.equal(autoBeats(scene('Seedha install mat karna.', { type: 'cta', headline: 'x' }, 'Seedha install *mat* karna.'))[0].text, 'mat karna');
});

test("a scene's own beats win over derived ones", () => {
  const own = [{ word: 'ctc', text: '₹12 LAKH', kind: 'number' }];
  assert.equal(sceneBeats({ ...scene('Tumhara CTC hai.', { type: 'title', headline: 'CTC' }), beats: own }), own);
});

test('beats land on their spoken word, keep apart, and skip a busy card window', () => {
  const words = ['Settings', 'kholo,', 'phir', 'Personalization', 'pe', 'jao,', 'aur', 'Customization', 'on', 'karo.'].map((text, i) => ({ text, start: 10 + i * 0.5, end: 10.4 + i * 0.5 }));
  const beats = [{ word: 'settings', text: 'Settings', kind: 'check' }, { word: 'personalization', text: 'P', kind: 'check' }, { word: 'customization', text: 'C', kind: 'check' }];
  const placed = placeBeats(beats, { narration: words.map((w) => w.text).join(' '), start: 10, end: 15.5, words });
  assert.deepEqual(placed.map((p) => p.beat.text), ['Settings', 'P', 'C']);
  assert.ok(Math.abs(placed[1].start - (11.5 - 0.08)) < 1e-9, 'a hair before "Personalization"');
  assert.ok(placed[0].end < placed[1].start, 'each holds until just before the next');
  // Personalization (1.5 s after Settings) is kept, Customization 2 s later too; a beat 0.5 s after the last is dropped.
  const crowded = placeBeats([beats[0], { word: 'kholo', text: 'K', kind: 'keyword' }], { narration: 'Settings kholo', start: 10, end: 12, words: words.slice(0, 2) });
  assert.deepEqual(crowded.map((p) => p.beat.text), ['Settings']);
  const busy = placeBeats(beats, { narration: words.map((w) => w.text).join(' '), start: 10, end: 15.5, words, busy: [[11, 13]] });
  assert.deepEqual(busy.map((p) => p.beat.text), ['Settings', 'C']);
});

test('without word times a beat is placed by its position in the narration', () => {
  const placed = placeBeats([{ word: 'podcast', text: 'podcast', kind: 'keyword' }], { narration: 'Notes ko podcast bana do aur suno', start: 0, end: 4 });
  assert.equal(placed.length, 1);
  assert.ok(placed[0].start > 0.5 && placed[0].start < 2);
});

test('numbers count up to their own value, keeping prefix and suffix', () => {
  assert.deepEqual(parseFigure('₹12.5L'), { prefix: '₹', value: 12.5, decimals: 1, grouped: false, suffix: 'L' });
  assert.equal(parseFigure('CHECK'), null);
  const { frames, hold } = beatFrames({ word: '80', text: '80+', kind: 'number' }, { w: 900, h: 400, colors });
  assert.ok(frames.length >= 10);
  assert.match(frames[0], />\d+\+</);
  assert.match(frames.at(-1), />80\+</);
  assert.match(hold, />80\+</);
  // A checklist keeps earlier items and slides the newest one in.
  const check = beatFrames({ word: 'b', text: 'Memory', kind: 'check' }, { w: 900, h: 400, colors, stack: ['Settings'] });
  assert.match(check.hold, />Settings</);
  assert.match(check.hold, />Memory</);
  assert.match(check.frames[0], /opacity="0\.15"/);
});

const shownIn = (frame) => [...frame.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
const number = (text, extra = {}) => ({ word: 'x', text, kind: 'number', ...extra });

test('a number that is not an amount only pops: no other number is on screen on the way to it', () => {
  for (const text of ['2 mahine', '3 checks', '4.5 ka', '4.5 Flash', '2026 mein', '24/7', '10-15 minute', 'H100 GPU', 'GPT-5.2']) {
    const { frames } = beatFrames(number(text), { w: 936, h: 265, colors });
    assert.equal(frames.length, 6, `${text}: the short pop`);
    for (const f of frames) assert.deepEqual(shownIn(f), [text]);
  }
  for (const text of ['80+', '90%', '₹12.5L', '12.5%', '₹12,50,000', '15,000 log', '₹2000', '2500 log', 'Rs 500']) {
    const { frames } = beatFrames(number(text), { w: 936, h: 265, colors });
    assert.equal(frames.length, 14, `${text}: counts up`);
    assert.notEqual(shownIn(frames[0])[0], text);
    assert.equal(shownIn(frames.at(-1))[0], text);
  }
});

test('while a number counts up, its size stays the same', () => {
  const { frames, hold } = beatFrames(number('₹12,50,000 bache'), { w: 936, h: 400, colors });
  const sizes = new Set([...frames, hold].map((f) => f.match(/font-size="([\d.]+)"/)[1]));
  assert.equal(sizes.size, 1, [...sizes].join(', '));
});

test('nothing of a pop-up is cut at the edge of its picture, also at the top of its bounce', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const [w, h] = [936, 265];
  const cases = [number('2 mahine'), number('80+', { label: 'languages available abhi' }), number('₹12,50,000 bache'), { word: 'x', text: 'Custom Instructions', kind: 'keyword' }, { word: 'x', text: 'mat karna', kind: 'keyword' }, { word: 'x', text: 'Password kabhi share mat', kind: 'warn' }];
  for (const [n, beat] of cases.entries()) {
    const { frames } = beatFrames(beat, { w, h, colors });
    const file = path.join(paths.data, `pop-${n}.png`);
    fs.writeFileSync(file, svgToPng(frames[3])); // the largest of the bounce
    const px = await decodeRgba(file, { w, h });
    const alpha = (x, y) => px[(y * w + x) * 4 + 3];
    const sides = Math.max(...Array.from({ length: h }, (_, y) => Math.max(alpha(0, y), alpha(w - 1, y))));
    const ends = Math.max(...Array.from({ length: w }, (_, x) => Math.max(alpha(x, 0), alpha(x, h - 1))));
    assert.ok(sides < 40 && ends < 60, `"${beat.text}": ${sides} of 255 at the sides, ${ends} at the top or bottom (only its soft shadow may reach them)`);
  }
});

test('a video with a number that no longer counts up is made fresh once; every other video keeps its fingerprint', () => {
  const settings = defaultSettings();
  const db = { get: () => undefined };
  const pkg = (narration, beats) => ({ presenter: { mode: 'camera', layout: 'face' }, scenes: [{ ...scene(narration, { type: 'title', headline: 'Ek lambi si heading jo pop nahi hoti' }), ...(beats ? { beats } : {}) }] });
  const fixes = (p, layout = 'face') => fingerprintFixes(db, settings, p, layout);
  assert.equal(fixes(pkg('Aur 2 mahine tak pata nahi chala.')).pops, true);
  assert.equal(fixes(pkg('Aur 2 mahine tak pata nahi chala.'), 'mixed').pops, true);
  assert.equal('pops' in fixes(pkg('Aur 2 mahine tak pata nahi chala.'), 'split'), false, 'a split video shows no pop-ups');
  assert.equal('pops' in fixes(pkg('Ye 80 languages mein milta hai.')), false);
  assert.equal('pops' in fixes(pkg('Koi number nahi hai yahan.')), false);
  assert.equal('pops' in fixes(pkg('Aur 1 mahina laga.')), false, 'one never counted up');
  const print = (fix) => renderSettings(settings, null, pkg('Aur 2 mahine.'), null, null, null, false, null, null, fix);
  assert.equal('popUps' in print({}), false);
  assert.equal(print({ pops: true }).popUps, 1);
});

test('a number pops only when it is the point, with its noun', () => {
  const title = { type: 'title', headline: 'Ek lambi si heading jo pop nahi hoti' };
  assert.deepEqual(autoBeats(scene('Ye 80 languages mein milta hai.', title)), [{ word: '80', text: '80 languages', kind: 'number' }]);
  assert.deepEqual(autoBeats(scene('Claude Haiku 4 .5 ka testing 28 September ko shuru hua.', title)), []);
  assert.deepEqual(autoBeats(scene('Aaj *18* July hai.', title, 'Aaj *18* July hai.')), [], 'a stressed date is still a date');
});

test('a stressed number keeps its place among the stressed words: no other word moves up into it, and a word that only joins never pops up', () => {
  const title = { type: 'title', headline: 'Ek lambi si heading jo pop nahi hoti' };
  const texts = (cue) => autoBeats(scene(cue.replace(/\*|\/\/ /g, ''), title, cue)).map((b) => b.text);
  assert.deepEqual(texts('Almost *90%* beej ugte hain. // *Garden* saaf rakho.'), ['90%']);
  assert.deepEqual(texts('Aaj *18* July hai. // *Garden* saaf rakho. // *Paani* bhi do.'), ['Garden'], 'also a date, which does not pop up itself');
  assert.deepEqual(texts('Beej so rahe hain. // *Lekin* paani do. // *Garden* saaf rakho.'), ['Garden']);
});

test("a recording's pop-ups are made of the words its captions show, never of what it was heard saying", () => {
  const heard = 'Anekseptebal vepsait. Usne 14 bag pakde. 21, 28 saptamabar ko.';
  const point = scene(heard, { type: 'title', headline: 'Anekseptebal vepsait.' }, '*Anekseptebal* vepsait. // Usne 14 bag *pakde*. // 21, 28 *saptamabar* ko.');
  const words = 'Unacceptable website. Usne 140 bug pakde. 28 September ko.'.split(' ').map((text, i) => ({ text, start: 10 + i, end: 10.8 + i }));
  const shown = pointAsShown(point, words);
  const beats = sceneBeats(shown.scene);
  assert.ok(beats.some((b) => b.kind === 'number' && b.text === '140 bug'));
  assert.doesNotMatch(beats.map((b) => `${b.word} ${b.text}`).join(' '), /anek|vepsait|bag|saptam|28/i);
  assert.ok(beats.some((b) => b.kind === 'keyword'), 'the words he corrected can pop');
  const placed = placeBeats(beats, { narration: shown.scene.narration, start: 10, end: 20, words: shown.words });
  assert.equal(placed.find((p) => p.beat.text === '140 bug').start, 13 - 0.08, 'on the word that is said');
  assert.equal(pointAsShown(point, null).scene, point, 'nothing measured: the script');
  const same = heard.split(' ').map((text, i) => ({ text, start: i, end: i + 0.5 }));
  assert.equal(pointAsShown(point, same).scene, point, 'the same words: the same point');
});

test('a word stressed in the script pops only while the captions still show it', () => {
  const point = scene('Ye rule simple hai. Bas test chalao.', { type: 'cta', headline: 'x' }, 'Ye rule *simple* hai. // Bas *test* chalao.');
  assert.deepEqual(autoBeats(point).map((b) => b.text), ['simple', 'test']);
  const words = 'Ye rule aasaan hai. Bas test chalao.'.split(' ').map((text) => ({ text }));
  assert.deepEqual(autoBeats(pointAsShown(point, words).scene).map((b) => b.text), ['test']);
});

test('a number with a point or a comma pops on its own word', () => {
  const words = ['Pehle', '1', 'baar', 'suno,', 'phir', '1,200', 'log', 'aur', '2.5', 'ghante.'].map((text, i) => ({ text, start: i, end: i + 0.9 }));
  const narration = words.map((w) => w.text).join(' ');
  const placed = placeBeats([{ word: '1,200', text: '1,200 log', kind: 'number' }, { word: '2.5', text: '2.5 ghante', kind: 'number' }], { narration, start: 0, end: 10, words });
  assert.deepEqual(placed.map((p) => Math.round((p.start + 0.08) * 100) / 100), [5, 8]);
});

test('a date never counts up, whoever wrote it', () => {
  for (const text of ['28 September', '18 JULY', '28 saptamabar', '28th', '11 baje', '15 अगस्त']) assert.equal(beatFrames(number(text), { w: 936, h: 265, colors }).frames.length, 6, text);
});

test('what he placed himself stands alone: a pop-up leaves before it, or stays out', () => {
  const pop = (text, start, end, extra = {}) => ({ beat: { word: text, text, kind: 'keyword' }, start, end, scene: 1, ...extra });
  const texts = (list) => list.map((p) => [p.beat.text, p.start, Math.round(p.end * 100) / 100]);
  const plans = [pop('one', 1, 3), pop('two', 4, 6), pop('three', 7, 9)];
  assert.deepEqual(texts(standingBeats(plans)), [['one', 1, 3], ['two', 4, 6], ['three', 7, 9]]);
  assert.deepEqual(texts(standingBeats(plans, [[5.5, 7.5]])), [['one', 1, 3], ['two', 4, 5.4]], 'long enough to be read before it; then out');
  assert.deepEqual(texts(standingBeats(plans, [[1.5, 3.5]])), [['two', 4, 6], ['three', 7, 9]], 'too short to be read: not shown');
  assert.deepEqual(texts(standingBeats(plans, [[3, 4]])), texts(plans), 'beside it is no matter');
});

test('a checklist stays up between its items, and a step left out for his effect is still in the list after it', () => {
  const step = (text, start, end, scene = 1) => ({ beat: { word: text, text, kind: 'check' }, start, end, scene });
  const plans = [step('A', 1, 2.4), step('B', 4, 5.4), step('C', 7, 9), step('D', 11, 12, 2)];
  assert.deepEqual(standingBeats(plans).map((p) => [p.beat.text, p.end, p.stack]), [['A', 4, []], ['B', 7, ['A']], ['C', 9, ['A', 'B']], ['D', 12, []]]);
  assert.deepEqual(standingBeats(plans, [[3.5, 6]]).map((p) => [p.beat.text, p.end, p.stack]), [['A', 3.4, []], ['C', 9, ['A', 'B']], ['D', 12, []]]);
});

test('a checklist with long items shrinks to fit the width, so no line runs off the right edge', () => {
  const long = beatFrames({ word: 'action', text: 'Har action check karo', kind: 'check' }, { w: 936, h: 560, colors, stack: ['Payment approval', 'Sirf zaroori apps'] });
  const lines = [...long.hold.matchAll(/<text x="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]+)</g)];
  assert.equal(lines.length, 3);
  for (const [, x, size, text] of lines) assert.ok(Number(x) + measure(text, Number(size), 800) <= 936 - 20, `"${text}" ends past the zone`);
});

test('a written beat must sit on a word of the narration', () => {
  const base = { id: 's1', role: 'explanation', narration: 'Tumhara CTC 12 lakh hai.', visual: { type: 'title', headline: 'CTC' }, claimIds: [] };
  assert.equal(sceneSchema.safeParse({ ...base, beats: [{ word: 'CTC', text: '₹12 LAKH', kind: 'number' }] }).success, true);
  const bad = sceneSchema.safeParse({ ...base, beats: [{ word: 'salary', text: 'X' }] });
  assert.equal(bad.success, false);
  assert.match(bad.error.issues[0].message, /not in this point's narration/);
});
