// The page an effect brings with it (params.from), for words whose point has no web page or another one.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { ownPagesShown, planOn, planRenderFootage, printedOn } from '../src/media/footage-effects.js';
import { referencedAssets } from '../src/content/editor-library.js';
import { ON_PAGE, WORDS, anchor } from './footage-fx-helpers.js';

const word = (text, x, y = 300) => [text, x, y, 40, 20, 0];
const sheetOf = (words, extra = {}) => ({ width: 900, height: 900, meta: { css: { w: 900, h: 900 }, words, blocks: [], ...extra } });
const SHEETS = {
  ast_point: sheetOf([word('point', 10, 100), word('words', 60, 100), word('and', 110, 100), word('more', 160, 100)]),
  ast_own: sheetOf([word('The', 10), word('real', 60), word('source.', 110)]),
};
const sheetById = (id) => SHEETS[id] ?? null;
const pointScene = (marks = [{ text: 'point words' }]) => ({ id: 's1', broll: { kind: 'page', assetId: 'ast_point', page: { marks } } });
const FROM = { assetId: 'ast_own', text: 'real source' };
const bare = (id, effect, more = {}) => ({ id, effect, v: 1, anchor: anchor(10, 20), params: {}, by: 'owner', ...more });
const brought = (id, effect = 'page', from = FROM, more = {}) => bare(id, effect, { params: { from }, ...more });

test('an effect with its own page takes that page and its words, also on a point that has a page', () => {
  for (const scene of [pointScene(), { id: 's1' }]) {
    for (const effect of ['page', 'wallpage', 'marker', 'circle']) {
      const out = printedOn([brought('fx1', effect)], { scenes: [scene] }, sheetById);
      assert.equal(out.effects[0].page?.ref, 'ast_own', effect);
      assert.deepEqual(out.effects[0].box.words.map((b) => b.x).slice(-2), [60, 110], effect);
      assert.equal(out.blocked.size, 0, effect);
    }
  }
  const asBefore = printedOn([bare('fx2', 'page')], { scenes: [pointScene()] }, sheetById).effects[0];
  assert.deepEqual([asBefore.page.ref, asBefore.box.words[0].x], ['ast_point', 10], 'left out: the page of the point');
});

test('a line with its own page does not move the point’s lines on to the next marked phrase', () => {
  const scene = pointScene([{ text: 'point words' }, { text: 'and more' }]);
  const lines = [brought('fx1', 'marker', FROM, { anchor: anchor(10) }), bare('fx2', 'marker', { anchor: anchor(12) }), bare('fx3', 'marker', { anchor: anchor(30) })];
  const [own, first, second] = printedOn(lines, { scenes: [scene] }, sheetById).effects;
  assert.deepEqual([own.box.words[0].x, first.box.words[0].x, second.box.words[0].x], [60, 10, 110]);
});

test('its own page: a missing file and words that are not on it give a plain note, never another page', () => {
  const gone = printedOn([brought('fx1', 'page', { assetId: 'ast_gone', text: 'real source' })], { scenes: [pointScene()] }, sheetById);
  assert.equal(gone.effects[0].page, undefined, 'never the page of the point instead');
  assert.equal(gone.blocked.get('fx1'), 'The web page of this effect cannot be found. Get the page again.');
  for (const effect of ['page', 'marker']) {
    const lost = printedOn([brought('fx1', effect, { assetId: 'ast_own', text: 'no such words' })], { scenes: [{ id: 's1' }] }, sheetById);
    assert.equal(lost.effects[0].page, undefined, effect);
    assert.equal(lost.blocked.get('fx1'), 'These words are not on the page. Copy them from the page.', effect);
  }
});

test('its own page keeps form fields covered, and what a point blurs on the same page stays hidden', () => {
  const filled = () => sheetOf(SHEETS.ast_own.meta.words, { fields: [[55, 295, 30, 30, 'input', true]] });
  assert.match(printedOn([brought('fx1')], { scenes: [{ id: 's1' }] }, filled).blocked.get('fx1') ?? '', /blurred/);
  const other = { id: 's2', broll: { kind: 'page', assetId: 'ast_own', page: { marks: [], blur: ['source.'] } } };
  assert.match(printedOn([brought('fx1')], { scenes: [{ id: 's1' }, other] }, sheetById).blocked.get('fx1') ?? '', /blurred/);
});

const CARD = { file: 'page_2.mp4', video: true, x: 0, y: 0, start: 2.5, end: 6.5, fadeIn: true, slide: true, cardOf: 's1' };
const plan = (effects, overlays) => planOn({ words: WORDS, effects, clip: { frames: 450, presenter: true, zooms: [], splits: [] }, overlays });

test('an effect with its own page hides no card', () => {
  const own = brought('fx1', 'page', FROM, ON_PAGE);
  const later = { ...CARD, start: 10, end: 12 };
  for (const overlays of [[CARD], [later], []]) {
    const out = plan([own], overlays);
    assert.deepEqual([out.replaced, out.parts.filter((p) => p.cardOf)], [[], []]);
  }
  assert.equal(plan([own], [later]).parts.filter((p) => p.inputs.page).length, 1, 'the close-up is drawn');
  assert.deepEqual(plan([bare('fx1', 'page', ON_PAGE)], [CARD]).replaced, ['s1'], 'the point’s page still takes the card’s place');
});

test('a page file that is gone leaves a note on the effect, and the video is still planned', async () => {
  const pkg = { scenes: [{ id: 's1' }], editSettings: { effects: [brought('fx1')] } };
  const rows = [undefined, { path: path.join(os.tmpdir(), 'no-such-page.png'), meta_json: '{}', kind: 'page_still' }, { path: import.meta.filename, meta_json: '{}', kind: 'take_video' }];
  for (const row of rows) {
    const state = await planRenderFootage({ db: { get: () => row }, contentId: 'c1', pkg, asset: null, video: { total: 10 } });
    assert.deepEqual(state.notes.map((n) => [n.id, n.drawn, n.message]), [['fx1', false, 'The web page of this effect cannot be found. Get the page again.']]);
  }
});

test('a drawn page of an effect is named among the video’s files, so the privacy check asks for your look', () => {
  const rows = { ast_own: { id: 'ast_own', kind: 'page_still' }, ast_point: { id: 'ast_point', kind: 'page_still' } };
  const db = { get: (_sql, id) => rows[id] };
  const pkg = { editSettings: { effects: [brought('fx1'), bare('fx2', 'page')] } };
  const part = (id, ref) => ({ id, hook: 'under', inputs: { page: { ref } } });
  const state = { parts: [part('fx1', 'ast_own'), part('fx2', 'ast_point')], notes: [] };
  assert.deepEqual(ownPagesShown(db, state, pkg, []).map((a) => a.id), ['ast_own'], 'the point’s page is named by its point already');
  assert.deepEqual(ownPagesShown(db, state, pkg, [{ assetId: 'ast_own' }]), [], 'once');
  assert.deepEqual(ownPagesShown(db, { ...state, notes: [{ id: 'fx1', drawn: false }] }, pkg, []), [], 'a part that was not drawn shows no page');
  assert.deepEqual(ownPagesShown(db, null, pkg, []), []);
  assert.ok(referencedAssets(pkg).includes('ast_own'), 'the project keeps the file');
});

test('the same words of the same page are drawn the same, in the same letter size, whether the effect or its point names it', () => {
  const planned = (effect, scene) => plan(printedOn([effect], { scenes: [scene] }, sheetById).effects, []).parts[0];
  const own = planned(brought('fx1'), { id: 's1' });
  const point = planned(bare('fx1', 'page'), { id: 's1', broll: { kind: 'page', assetId: 'ast_own', page: { marks: [{ text: 'real source' }] } } });
  assert.ok(own.scene.page.sheet, 'a close-up is laid out');
  assert.deepEqual(own.scene, point.scene);
});
