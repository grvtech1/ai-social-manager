// P1D D8: src/looks/apply-looks.js. The looks of the lines + the pages that were captured -> a NEW package (pure, no database).
// face = no b-roll; text = a big card; screen = the captured page; 3D, Paper drawing and AI clip cannot go into the video yet.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLooks, needsPage, unsupportedShots, unsupportedMessage, withLookDisclosures, textMotion } from '../src/looks/apply-looks.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDisclosures } from '../src/content/presenter.js';
import { setupScript } from './looks-make-helpers.js';
import { SHOT_ADAPTERS, VIDEO_LOOKS } from '../src/looks/availability.js';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
};

const PAGE = Object.freeze({ sourceId: 's1', marks: [{ text: 'agents can act on their own' }], stamps: [], blurImages: true, coverFields: true });
const pageChoice = (sceneId, assetId = 'ast_page_new') => ({ sceneId, kind: 'page', show: 'half', by: 'owner', why: '', page: PAGE, assetId, notes: [] });
const CARD = Object.freeze({ kind: 'motion', motion: { type: 'big', value: '18 July' } });
const AI_CLIP = Object.freeze({ kind: 'ai', assetId: 'ast_clip1', prompt: 'a robot' });

/** The test video with its scenes: s1 shows a card, s2 a page, s3 an AI clip, the rest his face (as `frozen` input). */
function video() {
  const f = setupScript();
  const scenes = f.pkg.scenes.map((s, i) => {
    if (i === 0) return { ...s, broll: CARD, layout: 'split' };
    if (i === 1) return { ...s, broll: { kind: 'page', assetId: 'ast_page_old', page: PAGE }, layout: 'split' };
    if (i === 2) return { ...s, broll: AI_CLIP, layout: 'split' };
    return s;
  });
  const pkg = withDisclosures({ ...f.pkg, scenes }, { syntheticVideo: true });
  assert.ok(validatePackage(pkg).ok, 'the fixture is a valid package');
  return { pkg: deepFreeze(pkg), ids: scenes.map((s) => s.id) };
}
const sceneOf = (pkg, id) => pkg.scenes.find((s) => s.id === id);
const looksFor = (ids, look) => ids.map((lineId) => ({ lineId, look }));

test('face: the scene loses its b-roll and shows his face', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's1', look: 'face' }] });
  const s = sceneOf(next, 's1');
  assert.equal(s.broll, undefined);
  assert.equal(s.layout, 'face');
  assert.equal(s.shot, undefined);
  assert.ok(validatePackage(next).ok);
});

test('text: a line with no card gets a big card of its own first words; the card is schema-valid', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's3', look: 'text' }] });
  const s = sceneOf(next, 's3');
  assert.equal(s.broll.kind, 'motion');
  assert.equal(s.broll.motion.type, 'big');
  assert.ok(s.broll.motion.value.length > 0 && [...s.broll.motion.value].length <= 24);
  assert.equal(s.layout, 'split');
  const words = pkg.scenes[2].narration.split(/\s+/).slice(0, 6).join(' ');
  assert.equal([s.broll.motion.value, s.broll.motion.sub].filter(Boolean).join(' '), [...words].slice(0, 80).join('').trim(), 'the card says the first words of the line');
  assert.ok(validatePackage(next).ok, JSON.stringify(validatePackage(next).issues));
});

test('text: a line that already shows a card keeps it (the card he has is the text look)', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's1', look: 'text' }] });
  assert.equal(sceneOf(next, 's1'), sceneOf(pkg, 's1'), 'the same scene object');
});

test('textMotion: the first six words, the head in value (24 characters at most), the rest in sub (80 at most)', () => {
  const m = textMotion('Agents can book flights and also pay the bill without asking you');
  assert.deepEqual(m, { type: 'big', value: 'Agents can book flights', sub: 'and also' });
  assert.equal(textMotion('Supercalifragilisticexpialidocious1234 ok').value.length, 24);
  assert.equal(textMotion('one').sub, undefined);
});

test('screen: a line with no page gets the captured page (its asset id), half screen', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's1', look: 'screen' }], pages: { s1: pageChoice('s1') } });
  const s = sceneOf(next, 's1');
  assert.deepEqual(s.broll, { kind: 'page', assetId: 'ast_page_new', page: PAGE });
  assert.equal(s.layout, 'split');
  assert.ok(validatePackage(next).ok, JSON.stringify(validatePackage(next).issues));
});

test('screen: a line that already shows a page keeps it; no new page is needed', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's2', look: 'screen' }] });
  assert.equal(sceneOf(next, 's2'), sceneOf(pkg, 's2'));
  assert.equal(sceneOf(next, 's2').broll.assetId, 'ast_page_old');
});

test('screen: a line that shows a page takes a page that was captured again (another asset); the same asset changes nothing', () => {
  const { pkg } = video();
  const again = applyLooks({ pkg, looks: [{ lineId: 's2', look: 'screen' }], pages: { s2: pageChoice('s2', 'ast_page_new') } });
  assert.equal(sceneOf(again, 's2').broll.assetId, 'ast_page_new');
  assert.ok(validatePackage(again).ok);
  const same = applyLooks({ pkg, looks: [{ lineId: 's2', look: 'screen' }], pages: { s2: pageChoice('s2', 'ast_page_old') } });
  assert.equal(sceneOf(same, 's2'), sceneOf(pkg, 's2'), 'the same asset: the scene is the very same object');
});

test('screen: a line that shows a page whose shot named a page that is gone is refused, naming the shot', () => {
  const { pkg } = video();
  assert.throws(
    () => applyLooks({ pkg, looks: [{ lineId: 's2', look: 'screen' }], pages: { s2: { gone: true } } }),
    (err) => err.code === 'no_page_for_line' && err.status === 409 && JSON.stringify(err.details) === JSON.stringify({ shots: ['s2'] }),
  );
});

test('screen: a line with no page and no captured page is refused, naming the shot', () => {
  const { pkg } = video();
  assert.throws(() => applyLooks({ pkg, looks: [{ lineId: 's4', look: 'screen' }] }), (err) => err.code === 'no_page_for_line' && err.status === 409 && /Shot 4\b/.test(err.message));
});

test('screen: every line with no captured page is named at once (details.shots = line ids), not one at a time', () => {
  const { pkg } = video();
  assert.throws(
    () => applyLooks({ pkg, looks: [{ lineId: 's1', look: 'screen' }, { lineId: 's4', look: 'screen' }, { lineId: 's5', look: 'screen' }], pages: { s5: pageChoice('s5') } }),
    (err) => err.code === 'no_page_for_line' && err.status === 409
      && err.message === 'Shots 1 and 4 have no captured page to show.'
      && JSON.stringify(err.details) === JSON.stringify({ shots: ['s1', 's4'] }),
  );
});

test('needsPage: only Real screen on a scene that does not show a page (or a recording) now', () => {
  const { pkg } = video();
  const s = (id) => pkg.scenes.find((x) => x.id === id);
  assert.equal(needsPage(s('s1'), 'screen'), true, 'a card now');
  assert.equal(needsPage(s('s2'), 'screen'), false, 'a page already');
  assert.equal(needsPage(s('s1'), 'text'), false);
  assert.equal(needsPage(s('s1'), 'face'), false);
});

test('a line whose look is what it shows now is not touched; a line with no look is left alone', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's4', look: 'face' }] });
  assert.deepEqual(next.scenes, pkg.scenes);
});

test('3D, Paper drawing and AI clip are refused with one plain sentence that names the shots', () => {
  const { pkg } = video();
  assert.throws(
    () => applyLooks({ pkg, looks: [{ lineId: 's3', look: '3d' }] }),
    (err) => err.code === 'look_unsupported' && err.status === 409
      && err.message === 'Shot 3 uses 3D, which cannot go into the video yet. Choose Your face, Text card or Real screen for it.',
  );
  const lines = [{ lineId: 's2', n: 2, look: 'riso' }, { lineId: 's3', n: 3, look: 'riso' }, { lineId: 's5', n: 5, look: 'clip' }];
  assert.deepEqual(unsupportedShots(lines).map((l) => l.n), [2, 3, 5]);
  assert.equal(
    unsupportedMessage(unsupportedShots(lines)),
    'Shots 2 and 3 use Paper drawing, which cannot go into the video yet. Shot 5 uses AI clip, which cannot go into the video yet. Choose Your face, Text card or Real screen for them.',
  );
  assert.deepEqual(unsupportedShots([{ lineId: 's1', n: 1, look: 'face' }, { lineId: 's2', n: 2, look: 'text' }, { lineId: 's3', n: 3, look: 'screen' }, { lineId: 's4', n: 4, look: null }]), []);
});

test('nothing is dropped silently: a refusal changes nothing and the input is not touched', () => {
  const { pkg, ids } = video();
  assert.throws(() => applyLooks({ pkg, looks: [...looksFor(ids.slice(0, 3), 'text'), { lineId: ids[3], look: 'riso' }] }));
  assert.equal(sceneOf(pkg, 's3').broll.kind, 'ai');
});

test('the new package is a new object; scenes that did not change are the same objects; the input is not mutated (frozen)', () => {
  const { pkg } = video();
  const next = applyLooks({ pkg, looks: [{ lineId: 's3', look: 'text' }, { lineId: 's4', look: 'face' }] });
  assert.notEqual(next, pkg);
  assert.notEqual(next.scenes, pkg.scenes);
  assert.equal(sceneOf(next, 's2'), sceneOf(pkg, 's2'));
  assert.equal(sceneOf(next, 's1'), sceneOf(pkg, 's1'));
  assert.equal(sceneOf(pkg, 's3').broll.kind, 'ai');
});

test('disclosures: the AI clip is gone, so the video is no longer disclosed as AI video; the stock credit follows the new package', () => {
  const { pkg } = video();
  assert.equal(pkg.disclosures.syntheticVideo, true);
  const next = applyLooks({ pkg, looks: [{ lineId: 's3', look: 'text' }] });
  const done = withLookDisclosures(next, { stockFootage: null });
  assert.equal(done.disclosures.syntheticVideo, false);
  assert.equal(done.disclosures.stockFootage, null);
  assert.equal(done.platforms.instagram.isAiGenerated, Boolean(done.disclosures.syntheticVoice || done.disclosures.aiGeneratedVisuals || done.disclosures.syntheticPresenter));
  assert.equal(pkg.disclosures.syntheticVideo, true, 'the old package keeps its disclosure');
  assert.equal(withLookDisclosures(next, { stockFootage: 'Pexels (pexels.com)' }).disclosures.stockFootage, 'Pexels (pexels.com)');
  assert.ok(validatePackage(done).ok);
});

test('VIDEO_LOOKS (what Next: Post can put in the video) is its own list, apart from the shot makers: a look with a maker is not yet a look the video can take', () => {
  assert.notEqual(VIDEO_LOOKS, SHOT_ADAPTERS, 'two lists: a maker for 3D or Paper drawing must not let Next: Post put it in');
  assert.deepEqual([...VIDEO_LOOKS], ['face', 'text', 'screen']);
  assert.ok(Object.isFrozen(VIDEO_LOOKS));
  assert.deepEqual(unsupportedShots([{ lineId: 'a', n: 1, look: 'riso' }, { lineId: 'b', n: 2, look: 'face' }]).map((l) => l.lineId), ['a']);
  assert.match(unsupportedMessage([{ lineId: 'a', n: 1, look: '3d' }]), /Choose Your face, Text card or Real screen for it\.$/);
});
