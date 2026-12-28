// Captions on the Edit screen (pure): the rows of the sentences, the slips in his words, the commands, the drawing of a caption, and that the limits and the
// looks are the server's own. When a caption stands on the player: v5-cap-cues.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { FACE_CAPTION_SAFE_BOTTOM } from '../src/media/face-caption-zone.js';
import { CAPTION_PLACES } from '../src/content/edit-controls.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { pauseRules } from '../public/v5/features/edit/clock.model.js';
import * as M from '../public/v5/features/edit/cap.model.js';
import { captionSpot, captionSvg, roughWidth, sampleView } from '../public/v5/features/edit/cap.sample.js';
import { captionSlip, captionsPanel, onScreenView } from '../public/v5/features/edit/cap.view.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

const SETTINGS = { production: { captions: { fontSize: 76, maxWordsPerChunk: 2, highlightWord: true, highlightStyle: 'colour', colors: { text: '#FFFFFF', active: '#FFD23F' } }, safeArea: { top: 220, bottom: 470, left: 72, right: 150 } } };
const words = takeWords(48);
const run = (pkg, command) => applyEditorCommand({ package: pkg }, command, { takeWords: words, takeLimit: 30 }).project.package;
const docOf = (pkg) => buildDoc({ pkg, take: { id: 'tk_a', words }, rules: pauseRules(1) });
const rowsOf = (pkg, opts) => M.captionRows(docOf(pkg), captionLinesFor(pkg, { tk_a: words }), opts);
const first = () => rowsOf(baseProject().package)[0];
const standing = (spot, lines = ['Do more']) => spot.place({ lines, size: 76, measure: roughWidth });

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

test('the caption is drawn at the place of the final video: the three places, the face line and the safe area', () => {
  const at = (y) => standing(captionSpot({ editSettings: { captions: { position: { x: 0.5, y, scale: 1 } } }, presenter: { layout: 'split' } }, SETTINGS));
  assert.equal(Math.round(at(CAPTION_PLACES.top).bottom), Math.round(CAPTION_PLACES.top * 1920));
  assert.equal(at(CAPTION_PLACES.middle).x, 540);
  assert.equal(at(CAPTION_PLACES.bottom).bottom, 1920 - 470, 'never over the buttons of the apps');
  assert.deepEqual(standing(captionSpot({}, SETTINGS)), { x: 501, bottom: 1450, size: 76 });
  const low = 1920 - FACE_CAPTION_SAFE_BOTTOM - 10;
  assert.equal(standing(captionSpot({}, SETTINGS, { safeBottom: 1920 - low })).bottom, low, 'a video that measures his face: lower');
  const close = standing(captionSpot({}, SETTINGS, { safeBottom: 1920 - low, faceTop: 420, faceBottom: 1600 }));
  assert.ok(close.bottom === low && close.size < 76, 'and smaller where there is little room under it');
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
  const print = (still) => String(sampleView({ words: [{ text: 'a' }, { text: 'b' }], look: M.captionStyle({}, SETTINGS), spot, still }));
  assert.match(print('/api/takes/tk_a/frame?t=1.5'), /<image href="\/api\/takes\/tk_a\/frame\?t=1\.5"/);
  assert.doesNotMatch(print('https://evil.example/a.jpg'), /<image/);
  const him = { words: [{ text: 'a' }], look: M.captionStyle({}, SETTINGS), spot, still: '/api/takes/tk_a/frame?t=1', his: { shift: 200, hairAt: 800 } };
  assert.match(String(sampleView(him)), /<g transform="translate\(0 200\)"><image /, 'the picture behind the caption is where the finished video has it');
});

test('a print of a look is a piece of his picture with the caption where it stands in the video; at the edge of the picture the piece moves, never the caption', () => {
  const look = M.captionStyle({}, SETTINGS);
  const cutOf = (words, spot) => {
    const svg = String(sampleView({ words, look, spot, still: '/api/takes/tk_a/frame?t=1' }));
    assert.ok(svg.includes(String(captionSvg({ words, on: 1, look, spot }))), 'the caption of the player, at its own place');
    assert.match(svg, /<image href="[^"]+" width="1080" height="1920" preserveAspectRatio="xMidYMid slice"\/>/, 'his whole picture, as large as in the video');
    const [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
    assert.ok(x >= 0 && y >= 0 && x + w <= 1080 && y + h <= 1920, `${[x, y, w, h]} is inside his picture`);
    return { x, y, w, h };
  };
  const two = [{ text: 'Do' }, { text: 'more' }];
  const at = (y) => captionSpot({ editSettings: { captions: { position: { x: 0.5, y, scale: 1 } } } }, SETTINGS);
  for (const spot of [captionSpot({}, SETTINGS), ...Object.values(CAPTION_PLACES).map(at)]) {
    const cut = cutOf(two, spot);
    assert.ok(Math.abs(cut.y + cut.h / 2 - (standing(spot).bottom - look.size / 2)) <= 1, 'the caption is in the middle');
  }
  const low = cutOf(two, { x: 1000, bottom: 1915, room: 1040 });
  assert.deepEqual([low.x + low.w, low.y + low.h], [1080, 1920]);
  const wide = [{ text: 'artificial' }, { text: 'intelligence' }];
  const spot = captionSpot({}, SETTINGS);
  const cut = cutOf(wide, spot);
  const { bottom } = standing(spot, ['artificial', 'intelligence']);
  assert.ok(cut.y < bottom - 2 * look.size && cut.y + cut.h > bottom, 'two lines in the video are two lines here');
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
  const sample = { words: [{ text: 'Do' }, { text: 'more' }], spot: captionSpot({}, SETTINGS) };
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
