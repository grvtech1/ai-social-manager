// A captured page's paragraph is usually far longer than a close-up can read, so the close-up takes the sentence that
// holds the marked words. Pure: no page is captured and nothing is drawn.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_RULES, pageLayout } from '../src/footage-fx/core/page-layout.js';
import { printedOn } from '../src/media/footage-effects.js';

const COLUMN = { x: 100, width: 700, line: 30, word: 22 };

/** One paragraph set in a column: meta words [text, x, y, w, h, block] and the page they lie on. */
function paragraph(text) {
  let x = COLUMN.x;
  let y = 400;
  const words = text.split(' ').map((t) => {
    const w = 11 * t.length;
    if (x + w > COLUMN.x + COLUMN.width) {
      x = COLUMN.x;
      y += COLUMN.line;
    }
    const made = [t, x, y, w, COLUMN.word, 0];
    x += w + 6;
    return made;
  });
  return { css: { w: 900, h: 900 }, words, blocks: [[COLUMN.x, 400, COLUMN.width, y + COLUMN.line - 400]] };
}

const BEFORE = 'In another evaluation the model was told to fill a form up to the last step and then stop there without sending anything at all to anyone.';
const MARKED = 'In a third example of this behavior, Claude Haiku 4.5 had been tasked with generating and performing example tasks on randomly selected webpages.';
const AFTER = 'In one run, the model landed on a page about an old case; that page had a form. The page did not say who to look for.';

const effect = (id, name, firstWord) => ({ id, effect: name, anchor: { takeId: 't', sceneId: 's1', firstWord, lastWord: firstWord } });
function closeUp(meta, marks, effects = [effect('p', 'page', 1)]) {
  const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast', page: { marks } } };
  return printedOn(effects, { scenes: [scene] }, () => ({ width: 900, height: 900, meta })).effects;
}
const textsIn = (meta, boxes) => boxes.map((b) => meta.words.find((w) => w[1] === b.x && w[2] === b.y)[0]);

test('a long paragraph gives the close-up the sentence that holds the marks', () => {
  const meta = paragraph(`${BEFORE} ${MARKED} ${AFTER}`);
  const [page, first, second] = closeUp(meta, [{ text: 'Claude Haiku 4.5' }, { text: 'randomly selected webpages' }], [effect('p', 'page', 1), effect('a', 'marker', 2), effect('b', 'marker', 9)]);
  assert.equal(textsIn(meta, page.box.words).join(' '), MARKED);
  assert.equal(pageLayout({ page: { width: 900, height: 900 }, passage: page.box.passage, words: page.box.words }).refuse, undefined);
  for (const mark of [first, second]) {
    assert.ok(mark.box.words.every((m) => page.box.words.some((w) => w.x === m.x && w.y === m.y)), 'the marked words are on the sheet');
  }
});

test('a sentence that is too long itself gives the words round the mark, as many as can be read', () => {
  const long = `${Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ')} Claude Haiku ${Array.from({ length: 30 }, (_, i) => `v${i}`).join(' ')}.`;
  const meta = paragraph(long);
  const [page] = closeUp(meta, [{ text: 'Claude Haiku' }]);
  const texts = textsIn(meta, page.box.words);
  assert.equal(texts.length, PAGE_RULES.wordsMost);
  const at = texts.indexOf('Claude');
  assert.equal(texts[at + 1], 'Haiku');
  assert.ok(at >= 10 && at <= 16, `the mark stands in the middle: ${at}`);
});

test('a paragraph short enough to read is taken whole', () => {
  const short = 'The model was asked to stop. It sent the form anyway.';
  const meta = paragraph(short);
  const [page] = closeUp(meta, [{ text: 'sent the form' }]);
  assert.equal(textsIn(meta, page.box.words).join(' '), short);
});

test('a page with nothing marked on it, or a phrase it no longer has, keeps its card and says what to do', () => {
  const meta = paragraph(`Menu Home Research. ${MARKED}`);
  for (const marks of [[], [{ text: 'words that are not on the page' }]]) {
    const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast', page: { marks } } };
    const out = printedOn([effect('p', 'page', 1)], { scenes: [scene] }, () => ({ width: 900, height: 900, meta }));
    assert.equal(out.effects[0].page, undefined);
    assert.equal(out.blocked.get('p'), 'Mark the words on the page first.');
  }
});
