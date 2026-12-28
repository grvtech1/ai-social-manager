// "How it looks" in the new look: what is offered, what one press would send, and what the small drawing shows. Pure; made-up data.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { backOf, changesOf, choose, chooseLine, controlsOf, effective, screenOf, seeView, showOf, startDraft } from '../public/v5/features/how/how.model.js';
import { halves, heldAt, sketchOf } from '../public/v5/features/how/sketch.model.js';
import { placeOf } from '../public/v5/features/edit/place.rule.js';
import { splitFrame } from '../src/media/slides.js';
import { showOf as serverShowOf } from '../src/content/presenter-actions.js';
import { freshDb, settingsFor } from './helpers.js';

const scene = (id, clip, extra = {}) => ({ id, narration: `Words of ${id}.`, clip, layout: null, shot: null, ...extra });
const file = (id, contentId = 'cnt_1', meta = {}) => ({ id, content_id: contentId, url: `/files/made-up/${id}`, meta_json: JSON.stringify(meta) });
function answers({ presenter = {}, files = {}, video = {}, cold = {}, defaults = {}, plan = {}, his } = {}) {
  return {
    presenter: {
      his,
      presenter: { mode: 'camera', assetId: 'cam1', focusY: 0.4, ...presenter },
      defaults: { photoAssetId: null, focusY: 0.4, presenterHeight: 820, background: 'original', look: 'polish', cameraLayout: 'face', ...defaults },
      scenes: [scene('s1', 'visual'), scene('s2', 'motion'), scene('s3', 'stock'), scene('s4', 'page', { shot: 'cutaway', layout: 'face' })],
      files: { camera: [file('cam1')], photo: [], avatar: [], ...files },
    },
    plan: { versionId: 'ver_1', canWrite: true, video: { locked: null, finished: false, ...video }, splitOrder: { now: 'faceTop', own: false }, cardStyle: { chosen: 'auto', autoLabel: 'Pink Vivid' }, ...plan },
    cold: { coValue: 'auto', mode: 'auto', suggestion: { sceneId: 's3', kind: 'stock' }, options: [{ sceneId: 's3', kind: 'stock' }], ...cold },
  };
}
const screen = (options) => screenOf('cnt_1', answers(options));
const draftOf = (s, ...choices) => choices.reduce((d, [key, value]) => choose(s, d, key, value), startDraft(s));

test('only a presenter that has a file is offered, and "Nobody" never stands first', () => {
  assert.deepEqual(screen().modes, ['camera', 'none']);
  assert.deepEqual(screen({ files: { photo: [file('p1')], avatar: [file('a1')] } }).modes, ['camera', 'photo', 'avatar', 'none']);
  assert.deepEqual(screen({ presenter: { mode: 'none', assetId: null }, files: { camera: [] } }).modes, ['none']);
  assert.deepEqual(screen({ presenter: { assetId: null }, files: { camera: [] } }).modes, ['camera', 'none'], 'what the video has now stays offered');
  assert.deepEqual(screen({ files: { camera: [] }, defaults: { photoAssetId: 'ast_p' } }).modes, ['camera', 'photo', 'none'], 'the photo of Settings counts');
});

test('a video that may not change says why, with the way to Check when that helps', () => {
  assert.match(screen({ video: { locked: 'approved' } }).block.text, /Take the OK back on Check first/);
  assert.equal(screen({ video: { locked: 'approved' } }).block.href, '#/review/cnt_1');
  assert.equal(screen({ video: { locked: 'published' } }).block.href, undefined);
  assert.match(screen({ video: { finished: true } }).block.text, /finished/);
  assert.match(screen({ presenter: { mode: 'animated' } }).block.text, /animated/);
  assert.equal(screen().block, null);
});

test('nothing touched, or a choice the video has already, sends nothing', () => {
  const s = screen();
  assert.deepEqual(changesOf(s, startDraft(s)), {});
  assert.deepEqual(changesOf(s, draftOf(s, ['mode', 'camera'], ['focusY', 0.4], ['background', 'original'], ['look', 'original'], ['splitOrder', 'faceTop'], ['cardStyle', 'auto'], ['coldOpen', 'auto'])), {});
  assert.deepEqual(changesOf(s, chooseLine(startDraft(s), 's2', 'half')), {});
});

test('each choice is sent only when it differs and means something', () => {
  const s = screen({ files: { photo: [file('p1')] } });
  const full = chooseLine(draftOf(s, ['focusY', 0.5], ['look', 'depth'], ['splitOrder', 'clipTop'], ['cardStyle', 'neo'], ['coldOpen', null]), 's2', 'full');
  assert.deepEqual(changesOf(s, full), { presenter: { mode: 'camera', focusY: 0.5 }, look: 'depth', splitOrder: 'clipTop', cardStyle: 'neo', layouts: { s2: 'full' }, coldOpen: null });
  assert.deepEqual(changesOf(s, choose(s, full, 'mode', 'photo')), { presenter: { mode: 'photo', assetId: 'p1', focusY: 0.5 }, splitOrder: 'clipTop', cardStyle: 'neo' },
    'a photo has no look, no half or full and no first second');
  assert.deepEqual(changesOf(s, choose(s, full, 'mode', 'none')), { presenter: { mode: 'none' }, cardStyle: 'neo' });
  assert.deepEqual(changesOf(s, draftOf(s, ['look', 'depth'], ['background', 'studio'])), { presenter: { mode: 'camera', background: 'studio' } }, 'no look in the studio');
});

test('a video that gets his clip for the first time starts with the look of Settings, and "as recorded" is then a choice', () => {
  const s = screen({ presenter: { mode: 'none', assetId: null } });
  assert.deepEqual(changesOf(s, draftOf(s, ['mode', 'camera'], ['look', 'polish'])), { presenter: { mode: 'camera', assetId: 'cam1' } });
  assert.deepEqual(changesOf(s, draftOf(s, ['mode', 'camera'], ['look', 'original'])), { presenter: { mode: 'camera', assetId: 'cam1' }, look: 'original' });
});

test('the room of Settings is what a new camera clip starts in, whoever was on screen before', () => {
  const s = screen({ presenter: { mode: 'none', assetId: null }, defaults: { background: 'studio' } });
  assert.equal(effective(s, draftOf(s, ['mode', 'camera'])).background, 'studio');
  assert.deepEqual(changesOf(s, draftOf(s, ['mode', 'camera'], ['background', 'original'])), { presenter: { mode: 'camera', assetId: 'cam1', background: 'original' } });
});

test('half or full is offered for the lines with a page or a card after the first one, on a video built around his face', () => {
  assert.deepEqual(controlsOf(screen(), startDraft(screen())).lines.map((l) => [l.id, l.show]), [['s2', 'half'], ['s4', 'full']]);
  const split = screen({ presenter: { layout: 'split' } });
  assert.deepEqual([controlsOf(split, startDraft(split)).lines, controlsOf(split, startDraft(split)).allHalf, controlsOf(split, startDraft(split)).first], [[], true, false]);
});

test('the drawing and the server read the same thing as half or full', () => {
  for (const s of [{}, { layout: 'split' }, { layout: 'face' }, { shot: 'cutaway' }, { layout: 'face', shot: 'cutaway' }, { layout: 'split', shot: 'cutaway' }]) assert.equal(showOf(s), serverShowOf(s), JSON.stringify(s));
});

/** What GET presenter says of his place (src/media/his-place.js forSketch): his head measured, an opening title and nothing else above him. */
const his = (over = {}) => ({ above: { cards: false, title: true, cutOut: false, hair: 420, ...over.above }, head: { faceY: 0.47, headTop: 0.32, neck: 0.57 }, cutsOut: true, safeTop: 220, ...over.rest });
const ALL_FULL = { s2: 'full', s4: 'full' };
/** The drawing of his face on the whole screen, after these choices. */
const wholeOf = (s, layouts, ...choices) => sketchOf(s, { ...seeView(draftOf(s, ...choices), 'face'), layouts });

test('the drawing places him as the render does', () => {
  const settings = settingsFor(freshDb('how-geometry'));
  for (const [w, h] of [[1080, 1920], [1920, 1080], [1080, 1440], [1080, 2400]]) {
    for (const cards of [false, true]) {
      const said = his({ above: { cards } });
      const theirs = placeOf({ settings, pkg: { presenter: { focusY: 0.4 } }, known: { above: said.above, head: said.head }, size: { iw: w, ih: h } });
      const s = screen({ his: said });
      const { place } = sketchOf(s, { ...seeView(startDraft(s), 'face'), layouts: ALL_FULL }, { w, h }).him;
      assert.deepEqual([place.y, Math.round(place.h), Math.round(place.faceRow)], [theirs.shift - theirs.cropY, Math.round(h * theirs.scale), Math.round(theirs.faceAt * 1920)], `${w}x${h}, cards ${cards}`);
    }
  }
  for (const [order, head] of [['faceTop'], ['clipTop'], ['clipTop', { headTop: 0.28, faceY: 0.4, neck: 0.58 }]]) {
    const theirs = splitFrame(settings, order, head);
    const mine = halves(settings.presenter.presenterHeight, order, head);
    assert.deepEqual([mine.him.y, mine.him.h, mine.picture.y, mine.picture.h, mine.seam], [theirs.presY, theirs.presH, theirs.clipY, theirs.clipH, theirs.seamY], order);
    assert.equal(Math.round(mine.at * 1000) / 1000, theirs.faceAt, order);
  }
});

test('on the whole screen he stands where he filmed himself; low only with cards above him or the title behind his head', () => {
  const s = screen({ his: his() });
  assert.equal(wholeOf(s, ALL_FULL).him.place.y, 0);
  assert.equal(wholeOf(s, ALL_FULL).float, false, 'no card is drawn over a video that has none');
  assert.equal(wholeOf(s, { s2: 'half' }).him.place.y, Math.round((0.56 - 0.47) * 960) * 2, 'a card on half the screen: that look keeps the upper part free');
  assert.equal(wholeOf(s, ALL_FULL, ['look', 'depth']).him.place.y, 172, 'the title stands behind his head');
  assert.equal(wholeOf(screen({ his: his({ rest: { cutsOut: false } }) }), ALL_FULL, ['look', 'depth']).him.place.y, 0, 'this laptop cannot cut him out');
  const cards = screen({ his: his({ above: { cards: true } }) });
  assert.deepEqual([wholeOf(cards, ALL_FULL).him.place.y, wholeOf(cards, ALL_FULL).float], [172, true]);
  assert.equal(wholeOf(screen(), ALL_FULL).him.place.y, 0, 'nobody measured him: he stays all the same');
  // on half the screen his measured face decides, until he chooses a height himself
  const half = (...choices) => sketchOf(s, draftOf(s, ...choices)).him.place.y;
  assert.equal(half(), Math.round(-(0.47 * 1920 - 820 * 0.56)));
  assert.equal(half(['focusY', 0.52]), Math.round(-(0.52 * 1920 - 820 * 0.56)));
  assert.equal(half(['focusY', 0.4]), Math.round(-(0.4 * 1920 - 820 * 0.56)), 'also the number that Setup has');
  assert.deepEqual(changesOf(s, draftOf(s, ['focusY', 0.4])).presenter.focusY, 0.401, 'which the video would read as no choice of his');
  assert.equal(screen({ his: his() }).focusY, 0.47, 'the slider starts at his face');
});

test('the drawing follows each choice: who, which half, half or full, the card, the first second', () => {
  const s = screen();
  const at = (...choices) => sketchOf(s, draftOf(s, ...choices));
  assert.deepEqual([at().kind, at().what, at().him.y, at().picture.y], ['half', 'card', 0, 820], 'it starts on the first card line');
  assert.equal(at(['splitOrder', 'clipTop']).him.y, 1100);
  const low = screen({ his: his({ rest: { seam: 972 } }) });
  assert.equal(sketchOf(low, draftOf(low, ['splitOrder', 'clipTop'])).him.y, 972, 'the row the cards of this video need, as the server says it');
  const full = sketchOf(s, chooseLine(startDraft(s), 's2', 'full'));
  assert.deepEqual([full.kind, full.him], ['full', null]);
  assert.match(full.sentence, /face is hidden/);
  assert.equal(sketchOf(s, choose(s, chooseLine(startDraft(s), 's2', 'full'), 'focusY', 0.6)).kind, 'face', 'moving him turns to a part where he is seen');
  assert.deepEqual([at(['mode', 'none']).kind, at(['mode', 'none']).him], ['alone', null]);
  assert.deepEqual([at(['cardStyle', 'neo']).card, at().card], ['neo', 'pink']);
  assert.match(at(['coldOpen', 's3']).sentence, /first second: the clip from line 3/);
  assert.match(at(['coldOpen', null]).sentence, /first second: your face/);
  assert.equal(at(['coldOpen', null], ['coldOpen', 'auto']).kind, 'half', 'the app chooses the clip');
  assert.deepEqual([at(['look', 'depth']).soft, at(['background', 'studio']).studio, at(['background', 'studio']).polish], [true, true, false]);
});

test('the sheet knows when the slider moves nothing in the drawing: on the whole screen he stays as he filmed himself, and a low face cannot go higher', () => {
  const whole = (focusY, layouts) => { const s = screen({ presenter: { focusY }, his: his() }); return heldAt(s, { ...seeView(startDraft(s), 'face'), layouts }); };
  assert.equal(whole(0.4, ALL_FULL), 'filmed');
  assert.equal(whole(0.7, { s2: 'half' }), 'top');
  assert.equal(whole(0.42, { s2: 'half' }), '');
  const half = screen({ presenter: { focusY: 0.7 } });
  assert.equal(heldAt(half, startDraft(half)), '', 'on a half screen he can still go higher');
});

test('the back link is one of three screens of this video, never an address out of the link', () => {
  assert.equal(backOf('check', 'cnt_1').href, '#/review/cnt_1');
  assert.equal(backOf('edit', 'cnt_1').href, '#/edit/cnt_1');
  assert.equal(backOf('https://elsewhere.example', 'cnt_1').href, '#/plan/cnt_1');
});

test('the file named and drawn is the one the render will use', () => {
  const two = { files: { camera: [file('newer'), file('cam1')] } };
  assert.equal(screen(two).files.camera.id, 'cam1', 'the clip on the video, not the newest one');
  assert.equal(screen({ ...two, presenter: { assetId: null } }).files.camera, null, 'no clip on the video: none is used, so none is shown');
  assert.equal(screen({ presenter: { mode: 'none', assetId: null }, files: { camera: [file('lib', null)] } }).files.camera.id, 'lib', 'the one a change to "Your recording" sends');
});
