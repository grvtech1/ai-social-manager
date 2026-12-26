// Captions on the Edit screen (pure): the rows of the sentences, the slips in his words, the commands, the caption on the player, and that the limits and the
// looks are the server's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { chunkNarration } from '../src/media/captions.js';
import { FACE_CAPTION_SAFE_BOTTOM } from '../src/media/face-caption-zone.js';
import { CAPTION_PLACES } from '../src/content/edit-controls.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { pauseRules } from '../public/v5/features/edit/clock.model.js';
import * as M from '../public/v5/features/edit/cap.model.js';
import { captionSpot, captionSvg, sampleView } from '../public/v5/features/edit/cap.sample.js';
import { captionSlip, captionsPanel, onScreenView } from '../public/v5/features/edit/cap.view.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

const SETTINGS = { production: { captions: { fontSize: 76, maxWordsPerChunk: 2, highlightWord: true, highlightStyle: 'colour', colors: { text: '#FFFFFF', active: '#FFD23F' } }, safeArea: { top: 220, bottom: 470, left: 72, right: 150 } } };
const words = takeWords(48);
const run = (pkg, command) => applyEditorCommand({ package: pkg }, command, { takeWords: words, takeLimit: 30 }).project.package;
const docOf = (pkg) => buildDoc({ pkg, take: { id: 'tk_a', words }, rules: pauseRules(1) });
const rowsOf = (pkg, opts) => M.captionRows(docOf(pkg), captionLinesFor(pkg, { tk_a: words }), opts);
const first = () => rowsOf(baseProject().package)[0];

test('a row for every sentence on screen: what it shows and what he says; the slips stand only where they differ', () => {
  const pkg = baseProject().package;
  const rows = rowsOf(pkg);
  assert.deepEqual([rows[0].id, rows[0].k, rows[0].text], ['hook:1', 0, 'Seeds need water to grow.']);
  assert.deepEqual(M.slipsOf(rows), {});
  const typed = rowsOf(run(pkg, M.lineCommand(rows[0], 'Seeds need 3.5 L water to grow.')));
  assert.deepEqual(M.slipsOf(typed), { 0: { kind: 'mark', text: 'On screen: 3.5 L' } });
  const hidden = rowsOf(run(pkg, M.hideCommand(rows[1])));
  assert.deepEqual(M.slipsOf(hidden), { 1: { kind: 'hide', text: 'No caption' } });
  assert.deepEqual(M.slipsOf(rowsOf(run(pkg, M.lineCommand(rows[0], 'Seeds need to grow.')))), { 0: { kind: 'mark', text: 'On screen: shorter' } }, 'only words left out');
  assert.deepEqual(M.slipsOf([{ k: 4, mark: 'x', check: true }]), { 4: { kind: 'check', text: 'Check this caption' } });
});

test('a video in English shows the words he was heard saying, until he types his own', () => {
  const pkg = baseProject().package;
  const [row] = rowsOf(pkg, { heard: true });
  assert.equal(row.text, 'w0 w1 w2 w3 w4 w5 w6 w7');
  assert.equal(rowsOf(run(pkg, M.lineCommand(row, 'My words')), { heard: true })[0].text, 'My words');
  const script = first().text; // the words of the script, where the screen shows what he was heard saying
  const fixed = rowsOf(run(pkg, M.lineCommand(row, script)), { heard: true });
  assert.deepEqual([fixed[0].text, fixed[0].mark], [script, script], 'they are kept, and the sign names what he did not say so');
  assert.deepEqual(M.lineCommand(fixed[0], row.said), { type: 'caption.line', lineId: 'hook:1', text: null });
});

test('lineCommand: his words; nothing to save for the same words; the words he says again = back to the voice; a caption to check is saved as it stands', () => {
  const row = first();
  assert.equal(M.lineCommand(row, '  Seeds need water to grow. '), null);
  assert.equal(M.lineCommand(row, '   '), null, 'an empty field is not a caption');
  const own = { ...row, text: 'Seeds want water.', mark: 'want' };
  assert.deepEqual(M.lineCommand(own, row.said), { type: 'caption.line', lineId: 'hook:1', text: null });
  assert.equal(M.lineCommand(own, 'Seeds want water.'), null);
  assert.deepEqual(M.lineCommand({ ...own, check: true }, 'Seeds want water.'), { type: 'caption.line', lineId: 'hook:1', text: 'Seeds want water.' });
});

test('looks and sizes are commands the server takes, inside its limits; the one in use sends nothing; moving words become normal captions with a look', () => {
  const pkg = baseProject().package;
  const now = M.captionStyle({}, SETTINGS);
  assert.deepEqual([now.look, now.sizeName, now.size, now.maxWords, now.moving, now.hand], ['colour', 'made', 76, 2, false, false]);
  for (const look of Object.keys(M.LOOK_STYLES).filter((x) => x !== 'colour')) {
    const made = M.captionStyle(run(pkg, M.lookCommand(look, now)), SETTINGS);
    assert.equal(made.look, look);
  }
  for (const size of ['small', 'big']) assert.equal(M.captionStyle(run(pkg, M.sizeCommand(size, now, SETTINGS)), SETTINGS).sizeName, size);
  assert.equal(M.lookCommand('colour', now), null);
  assert.equal(M.lookCommand('neon', now), null);
  assert.equal(M.sizeCommand('made', now, SETTINGS), null);
  const big = M.sizeCommand('big', M.captionStyle({}, { production: { captions: { fontSize: 110 } } }), { production: { captions: { fontSize: 110 } } });
  assert.ok(big.fontSize <= 100);
  const moving = M.captionStyle({ editSettings: { captions: { style: 'kinetic' } } }, SETTINGS);
  assert.equal(moving.moving, true);
  assert.deepEqual(M.lookCommand('colour', moving), { type: 'captions.set', highlightStyle: 'colour', style: 'chunk' });
  assert.equal(M.captionStyle({}, { production: { captions: { highlightWord: false, highlightStyle: 'box' } } }).look, 'clean');
});

test('the caption on the player: the groups of words the video shows, each at its time; his own words are spread over the sentence; nothing for a hidden one or a cut word', () => {
  const pkg = baseProject().package;
  const doc = docOf(pkg);
  const cues = M.captionCues(doc, rowsOf(pkg), { maxWords: 2 });
  const said = (k) => cues.filter((c) => c.k === k).map((c) => c.words.map((w) => w.text).join(' '));
  for (const r of rowsOf(pkg)) assert.deepEqual(said(r.k), chunkNarration(r.text, { maxWords: 2, maxCharsPerLine: 40, maxLines: 2 }), 'the groups are the render\'s');
  assert.ok(cues.every((c, i) => c.to > c.from && (i === 0 || c.from >= cues[i - 1].to - 1e-9)), 'in order, one at a time');
  const heard = M.captionCues(doc, rowsOf(pkg, { heard: true }), { maxWords: 2 });
  assert.deepEqual(heard[1].words.map((w) => [w.text, w.at]), [['w2', words[2].start], ['w3', words[3].start]], 'word for word when the words are his');
  assert.equal(M.cueAt(heard, words[3].start + 0.01), heard[1]);
  assert.equal(M.wordAt(heard[1], words[3].start + 0.01), 1);
  assert.equal(M.cueAt(heard, 9999), null);
  assert.equal(M.cueAt(heard, 9999, { near: true }), heard.at(-1), 'a still player shows one too');
  const hidden = run(pkg, M.hideCommand(first()));
  assert.ok(M.captionCues(docOf(hidden), rowsOf(hidden)).every((c) => c.k !== 0));
  const cut = run(pkg, { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 0, lastWord: 1 }], cut: true });
  assert.equal(M.captionCues(docOf(cut), rowsOf(cut))[0].from, words[2].start, 'it starts with the first word he keeps');
});

test('the caption is drawn at the place of the final video: the three places, the face line and the safe area', () => {
  const at = (y) => captionSpot({ editSettings: { captions: { position: { x: 0.5, y, scale: 1 } } }, presenter: { layout: 'split' } }, SETTINGS);
  assert.equal(at(CAPTION_PLACES.top).bottom, CAPTION_PLACES.top * 1920);
  assert.equal(at(CAPTION_PLACES.middle).x, 540);
  assert.equal(at(CAPTION_PLACES.bottom).bottom, 1920 - 470, 'never over the buttons of the apps');
  assert.equal(captionSpot({ presenter: { layout: 'split' } }, SETTINGS).bottom, 1450);
  assert.equal(captionSpot({}, SETTINGS).bottom, 1920 - FACE_CAPTION_SAFE_BOTTOM - 10, 'a video of him on camera: lower');
});

test('the drawing: letters with the black line, the word being said marked as each look marks it, a long caption on two lines; no style attribute; text is escaped', () => {
  const spot = captionSpot({}, SETTINGS);
  const draw = (style, texts = ['Do', 'more'], on = 1) => String(captionSvg({ words: texts.map((text) => ({ text })), on, look: { ...M.captionStyle({}, SETTINGS), style }, spot }));
  assert.match(draw('colour'), /<tspan fill="#FFD23F">more<\/tspan>/);
  assert.match(draw('underline'), /fill="#FFD23F" text-decoration="underline">more/);
  assert.match(draw('highlighter'), /<rect [^>]*fill="#FFD23F"\/>[\s\S]*<tspan fill="#111111">more/);
  assert.match(draw('box'), /<rect [^>]*fill="#000000" fill-opacity="0.8"\/>/);
  assert.doesNotMatch(draw('none'), /FFD23F|<rect/);
  assert.doesNotMatch(draw('highlighter', ['Alone'], 0), /<rect/, 'a single word is never marked in the video');
  assert.equal(new Set([...draw('none', ['A very long word', 'and another long one'], 0).matchAll(/ y="(\d+)"/g)].map((m) => m[1])).size, 2);
  assert.match(draw('none', ['<b>', 'x']), /&lt;b&gt;/);
  assert.doesNotMatch(draw('box'), /\sstyle=/);
  const print = (still) => String(sampleView({ words: [{ text: 'a' }, { text: 'b' }], look: M.captionStyle({}, SETTINGS), still }));
  assert.match(print('/api/takes/tk_a/frame?t=1.5'), /<image href="\/api\/takes\/tk_a\/frame\?t=1\.5"/);
  assert.doesNotMatch(print('https://evil.example/a.jpg'), /<image/);
});

test('the row of a sentence: the field, Save hidden while nothing changed, Put back only for his own words, Show caption when it is hidden, why it asks to be checked', () => {
  const row = first();
  const plain = String(onScreenView(row));
  assert.match(plain, /<label class="sh" for="e-cap-text">On screen<\/label>/);
  assert.match(plain, /maxlength="400"[^>]*>Seeds need water to grow\.<\/textarea>/);
  assert.match(plain, /id="e-cap-save" data-cs="save" hidden>Save</);
  assert.doesNotMatch(plain, /Put back/);
  assert.match(plain, /Your voice stays as it is\./);
  assert.match(String(onScreenView({ ...row, mark: 'x' })), /Put back/);
  const check = String(onScreenView({ ...row, mark: 'x', check: true }));
  assert.match(check, /data-cs="save">Keep it</);
  assert.match(check, /The words around it changed/);
  const hidden = String(onScreenView({ ...row, hide: true }));
  assert.match(hidden, /Show caption/);
  assert.doesNotMatch(hidden, /<textarea/);
  assert.match(String(onScreenView(row, { hand: true })), /made by hand/);
  assert.equal(onScreenView(undefined), '');
  assert.match(String(captionSlip({ kind: 'mark', text: 'On screen: <3' }, 2)), /data-capline="2"[\s\S]*On screen: &lt;3/);
});

test('the panel: his words on screen with the ones to check first, the ones whose sentence is gone, and one way out of a list made by hand', () => {
  const look = M.captionStyle({}, SETTINGS);
  const sample = { words: [{ text: 'Do' }, { text: 'more' }] };
  const rows = [{ id: 'a', k: 0, text: 'One', said: 'Uno', mark: 'One' }, { id: 'b', k: 1, text: 'Two', said: 'Due', mark: 'Two', check: true }, { id: 'c', k: 2, text: 'Same', said: 'Same' }];
  const out = String(captionsPanel({ look, place: 'auto', rows, unused: [{ lineId: 'gone:1', text: 'Old words' }], sample }));
  assert.deepEqual([...out.matchAll(/data-capline="(\d)"/g)].map((m) => m[1]), ['1', '0']);
  assert.match(out, /Old words[\s\S]*data-cs="drop:gone:1"/);
  assert.equal((out.match(/class="cap-look"/g) ?? []).length, 5);
  assert.match(out, /data-cap="colour" aria-pressed="true"/);
  assert.match(String(captionsPanel({ look, place: 'auto', rows: [], sample })), /press the time of its sentence/);
  const hand = String(captionsPanel({ look: { ...look, hand: true }, place: 'auto', rows, sample }));
  assert.match(hand, /data-cs="voice">Use captions from the voice again/);
  assert.doesNotMatch(hand, /data-cap=/);
});
