// What a render does with effects on his footage: the fingerprint, this PC only, the changes of picture, a part that fails.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { scenario } from './insert-draw-scenarios.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { effectParamsSchema } from '../src/content/package-schema.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { windowFixture } from './editor-window-fixture.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { nowIso } from '../src/core/util.js';
import { renderFingerprints } from '../src/media/render.js';
import { INTERMEDIATE } from '../src/media/render-files.js';
import { busyOf, changesOfPicture, drawFootage, faceOf, footageFingerprint, footageNotes, footageSoundTimes, footageState, planOn, printedOn, shownOverlays } from '../src/media/footage-effects.js';
import { ON_PAGE, WORDS, anchor, whip, zoom } from './footage-fx-helpers.js';
import { SPRING_OVERSHOOT } from '../src/footage-fx/core/motions.js';
import { hitSound } from '../src/media/audio-mix.js';
import { beatBottom } from '../src/media/beats.js';

const ZOOM = { id: 'fx1', effect: 'zoom', v: 1, anchor: { sceneId: 's1', takeId: 'ast_take_a', firstWord: 1, lastWord: 1, from: 0.5, to: 0.9, heard: 'word', lead: 0, lag: 0 }, params: { size: 'medium' }, by: 'owner' };
const switched = (settings, on) => ({ ...settings, production: { ...settings.production, footageEffects: on } });

/** The camera-clip video of the insert tests, then with an effect on it. */
function withEffect() {
  const s = scenario();
  const plain = renderFingerprints(s.db, s.settings, s.item.id);
  const plainOn = renderFingerprints(s.db, switched(s.settings, true), s.item.id);
  addVersion(s.db, s.item.id, { ...s.pkg, editSettings: { effects: [ZOOM] } }, { createdBy: 'test' });
  return { ...s, plain, plainOn };
}

test('effects count only with the switch on and at least one effect', () => {
  const pkg = { editSettings: { effects: [ZOOM] } };
  const on = { production: { footageEffects: true } };
  assert.equal(footageState({ production: { footageEffects: false } }, pkg), null);
  assert.equal(footageState(on, {}), null);
  assert.equal(footageState(on, undefined), null);
  const state = footageState(on, pkg);
  assert.ok(Number.isInteger(state.v) || typeof state.v === 'string', 'the engine version is in it');
  assert.equal(state.effects[0].effect, 'zoom');
  assert.equal(state.effects[0].by, undefined, 'who made it changes no pixel');
});

test('a video without effects keeps its fingerprint; with the switch off its effects do not move it; on, they do', () => {
  const s = withEffect();
  assert.deepEqual(s.plainOn, s.plain, 'the switch alone moves nothing');
  assert.deepEqual(renderFingerprints(s.db, switched(s.settings, false), s.item.id), s.plain, 'switch off: the effects are not drawn');
  const on = renderFingerprints(s.db, switched(s.settings, true), s.item.id);
  assert.notEqual(on.plain, s.plain.plain);
  assert.notEqual(on.measured, s.plain.measured);
});

test('a video with effects is never rendered in the cloud', async () => {
  const s = withEffect();
  const cloud = settingsFor(s.db, { cloud: { enabled: true, batchDelayMinutes: 5 } });
  const secrets = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
  const run = async (on) => {
    const settings = switched(cloud, on);
    const handlers = createHandlers({ db: s.db, secrets, getSettings: () => settings, _renderContent: async () => { throw new Error('made on this PC'); } });
    const lines = [];
    const r = await handlers['content.render']({ contentId: s.item.id, force: true }, { job: { id: 'job_fx' }, log: (m) => lines.push(m) }).catch((err) => ({ threw: err.message }));
    return { r, lines };
  };
  const off = await run(false);
  assert.equal(off.r.cloud, true, `the same video without effects goes to the cloud (${JSON.stringify(off.r)})`);
  const on = await run(true);
  assert.deepEqual(on.r, { threw: 'made on this PC' });
  assert.ok(on.lines.some((l) => /effects on your footage.*this PC/.test(l)), 'and it says why');
  assert.ok(currentVersion(s.db, s.item.id));
});

test('a change of picture: each full-screen picture edge, and the take cuts that can be seen', () => {
  const pages = [{ startFrame: 100, frames: 50 }, { startFrame: 150, frames: 30 }];
  // a cut a frame from the page's start and one under the page are not changes of their own
  assert.deepEqual(changesOfPicture([1, 101 / 30, 4, 8], pages, 300), [30, 100, 150, 180, 240]);
  assert.deepEqual(changesOfPicture([0, 10], [], 300), [], 'never the first frame or past the end');
});

test('nothing may cover the opening title or what stands behind him', () => {
  const title = { file: 'hook.png', x: 90, y: 1500, start: 0, end: 2 };
  const behind = { file: 'b.png', x: 0, y: 200, start: 4, end: 5, layer: 'behind' };
  assert.deepEqual(busyOf([title, behind], [title]), [
    { what: 'The opening title', startFrame: 0, frames: 60 },
    { what: 'Something behind you', startFrame: 120, frames: 30 },
  ]);
});

const part = (id, hook, startFrame, sounds) => ({ id, hook, startFrame, frames: 10, sounds });
const planned = { parts: [part('fx1', 'under', 30, [{ cue: 'soft-hit', frame: 36, level: 1 }]), part('fx2+fx3', 'under', 90, [{ cue: 'soft-hit', frame: 96, level: 1 }]), part('fx4', 'over', 150, [{ cue: 'whoosh', frame: 156, level: 1 }])], notes: [], changes: [156], sounds: [], under: [], over: [], failed: false };

test('a part that could not be drawn leaves plain footage, says why on each of its effects and changes the fingerprint', async () => {
  const draw = async ({ parts }) => parts.map((p) => (p.id === 'fx2+fx3' ? { failed: 'The graphics chip stopped while it drew the effect.' } : { file: `${p.id}.mp4`, software: false }));
  const lines = [];
  const under = await drawFootage(planned, 'under', { presenter: 'presenter.mp4' }, { dir: '.', log: (m) => lines.push(m), draw });
  const both = await drawFootage(under, 'over', { joined: 'video.mp4' }, { dir: '.', log: () => {}, draw });
  assert.deepEqual(both.under, [{ file: 'fx1.mp4', startFrame: 30, frames: 10 }]);
  assert.deepEqual(both.over, [{ file: 'fx4.mp4', startFrame: 150, frames: 10 }]);
  assert.equal(both.failed, true);
  assert.deepEqual(footageSoundTimes(both), { whooshes: [5.2], softHits: [{ level: 1, times: [1.2] }] }, 'no sound for what is not drawn');
  const pkg = { editSettings: { effects: [{ id: 'fx2', effect: 'snap' }, { id: 'fx3', effect: 'zoom' }] } };
  const warned = [];
  const notes = footageNotes(both, pkg, (m) => warned.push(m));
  assert.deepEqual(notes.map((n) => [n.id, n.effect, n.drawn]), [['fx2', 'snap', false], ['fx3', 'zoom', false]]);
  assert.equal(warned.length, 2);
  assert.notEqual(footageFingerprint('abc', both.failed), 'abc');
  assert.equal(footageFingerprint('abc', false), 'abc');
  assert.equal(footageFingerprint('abc', undefined), 'abc');
  assert.equal(planned.under.length, 0, 'the plan handed in is not changed');
  assert.equal(await drawFootage({ ...planned, parts: [] }, 'under', {}, { dir: '.', log: () => {}, draw: () => assert.fail('no browser for nothing') }).then((r) => r.under.length), 0);
});

test('the drawn parts are cleared with the other working files', () => {
  assert.ok(INTERMEDIATE.test('fx-under-57-gpu.mp4'));
  assert.ok(INTERMEDIATE.test('fx-over-147-sw.mp4'));
  assert.ok(!INTERMEDIATE.test('final.mp4'));
});

test('a section preview has its own key once its effects are drawn, and the same one without any', () => {
  const f = windowFixture();
  const key = (on, rev) => windowRequest(f.db, switched(f.settings, on), f.item.id, { rev, from: 3, length: 9 }).requestKey;
  assert.equal(key(true, f.rev), key(false, f.rev), 'no effect: the switch moves no saved key');
  const version = currentVersion(f.db, f.item.id);
  addVersion(f.db, f.item.id, { ...version.package, editSettings: { ...version.package.editSettings, effects: [{ ...ZOOM, anchor: { ...ZOOM.anchor, sceneId: 'ctx' } }] } }, { createdBy: 'test' });
  f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id); // a fresh draft on the version with the effect
  const rev = getEditorDraft(f.db, f.item.id).rev;
  assert.notEqual(key(true, rev), key(false, rev));
});

test('Edit is told what the last render left out, only for an effect still as it was rendered', () => {
  const s = withEffect();
  const version = currentVersion(s.db, s.item.id);
  const notes = () => getEditorDraft(s.db, s.item.id).effectNotes;
  assert.equal(notes(), undefined);
  const left = { id: 'fx1', effect: 'zoom', drawn: false, message: 'A full-screen page covers this, so the effect is not drawn.' };
  s.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, created_at, timings_json) VALUES ('rnd_fx', ?, ?, 'succeeded', 'f', 'd', ?, ?)", s.item.id, version.id, nowIso(), JSON.stringify({ footageNotes: [left] }));
  assert.deepEqual(notes(), [left]);
  addVersion(s.db, s.item.id, { ...version.package, editSettings: { effects: [{ ...ZOOM, params: { size: 'soft' } }] } }, { createdBy: 'test' });
  assert.ok((notes() ?? []).every((n) => n.message !== left.message), 'another version: its own render has not spoken yet');
});

// Made-up measurements of him and made-up pages: no person, no real page.
const SHAPE = { headTop: 0.28, neck: 0.55, faceX: 0.39, head: { left: 0.24, right: 0.54, top: 0.27, bottom: 0.56 } };
const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${got} is not ${want}`));
const CLIP = { frames: 450, presenter: true, zooms: [], splits: [], soundFrames: [] };
const plan = (effects, extra = {}) => planOn({ words: WORDS, effects, clip: CLIP, ...extra });
const aim = (out) => out.parts[0].scene.camera[0].focus;
const popUp = { file: 'beat.png', x: 90, y: 150, start: 3.2, end: 4 };

test('his measured outline says where the camera aims and what marks must not cover', () => {
  const face = faceOf(SHAPE);
  near([face.eyes.x, face.eyes.y], [0.39, 0.28 * 0.55 + 0.55 * 0.45]);
  assert.deepEqual(face.crown, { x: 0.39, y: 0.28 });
  assert.deepEqual(face.him.boxes, [{ x: 259, y: 518, w: 324, h: 557 }, { x: 0, y: 1075, w: 1080, h: 845 }]);
  assert.equal(faceOf(null), null);
  // only the top of his head and his neck: a band of the whole width, and the middle of the picture
  const bare = faceOf({ headTop: 0.25, neck: 0.5 });
  assert.deepEqual([bare.crown.x, bare.him.boxes[0]], [0.5, { x: 0, y: 480, w: 1080, h: 480 }]);
});

test('a zoom starts from his eyes, and from the top of his head when a pop-up stands above it', () => {
  near(aim(plan([zoom('fx1', 10)])), [0.5, 0.51]);
  near(aim(plan([zoom('fx1', 10)], { shape: SHAPE })), [0.39, 0.28 * 0.55 + 0.55 * 0.45]);
  near(aim(plan([zoom('fx1', 10)], { shape: SHAPE, overlays: [popUp] })), [0.39, 0.28]);
  for (const other of [{ ...popUp, y: 1200 }, { ...popUp, start: 8, end: 9 }, { ...popUp, layer: 'behind' }]) {
    near(aim(plan([zoom('fx1', 10)], { shape: SHAPE, overlays: [other] })), [0.39, 0.28 * 0.55 + 0.55 * 0.45]);
  }
  near(aim(plan([zoom('fx1', 10)], { overlays: [popUp] })), [0.5, 0.51]); // no measured face: the default stays
  near(aim(plan([zoom('fx1', 10, 10, 'medium', { focus: { x: 0.2, y: 0.2 } })], { shape: SHAPE, overlays: [popUp] })), [0.2, 0.2]);
});

test('a stamp keeps off the measured boxes of him', () => {
  const stamp = { id: 'fx1', effect: 'stamp', v: 1, anchor: anchor(10), params: { size: 'medium', word: 'NO' }, by: 'owner' };
  assert.equal(plan([stamp], { shape: SHAPE }).parts.length, 1);
  const everywhere = plan([stamp], { shape: { headTop: 0.02, neck: 0.7, faceX: 0.5, head: { left: 0, right: 1, top: 0.02, bottom: 0.7 } } });
  assert.equal(everywhere.parts.length, 0);
  assert.match(everywhere.notes[0].message, /no free place/);
});

const pageEffect = (id, extra = {}) => ({ id, effect: 'page', v: 1, anchor: anchor(10, 20), params: {}, by: 'owner', ...ON_PAGE, ...extra });
const CARD = { file: 'page_2.mp4', video: true, x: 0, y: 0, start: 2.5, end: 6.5, fadeIn: true, slide: true, cardOf: 's1' };

test('a page close-up takes the place of the page card on its point, and a whip lands on it', () => {
  const out = plan([pageEffect('fx1'), whip('fx2', 10)], { overlays: [CARD] });
  const page = out.parts.find((p) => p.inputs.page);
  const join = out.parts.find((p) => p.hook === 'over');
  assert.deepEqual([page.cardOf, out.replaced], ['s1', ['s1']]);
  assert.equal(join.inputs.b.first, page.startFrame, 'the change of picture is the close-up arriving');
  assert.deepEqual(plan([whip('fx2', 10)], { overlays: [CARD] }).replaced, [], 'without a close-up the card stays');
  const entrances = (overlays) => overlays.filter((o) => o.fadeIn).map((o) => o.start);
  const sounding = plan([pageEffect('fx1'), whip('fx2', 10)], { overlays: [{ ...CARD, start: 2.9 }], soundsOf: entrances });
  assert.equal(sounding.parts.find((p) => p.hook === 'over').sounds.length, 1, 'the card that is gone makes no sound that could silence the whip');
  const refused = plan([pageEffect('fx1', { box: {} })], { overlays: [CARD] });
  assert.deepEqual([refused.parts.length, refused.replaced], [0, []]);
  assert.match(refused.notes[0].message, /Pick a passage/);
});

test('the marker is drawn on the page that is up', () => {
  const marker = { id: 'fx2', effect: 'marker', v: 1, anchor: anchor(14, 15), params: {}, by: 'owner', page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(3, 5) } };
  const out = plan([pageEffect('fx1'), marker], { overlays: [CARD] });
  assert.deepEqual(out.parts.map((p) => p.id), ['fx1+fx2']);
  assert.equal(out.parts[0].scene.marks.length, 1);
});

test('the page of the point, its passage and the marked words are read from the captured page, in picture pixels', () => {
  const word = (text, x, y, block) => [text, x, y, 40, 20, block];
  const meta = { css: { w: 900, h: 900 }, words: [word('A', 10, 10, 0), word('heading', 60, 10, 0), word('do', 10, 100, 1), word('tasks', 60, 100, 1), word('on', 110, 100, 1), word('webpages.', 160, 100, 1)], blocks: [[10, 10, 90, 20], [10, 100, 190, 20]] };
  const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast_page', page: { marks: [{ text: 'tasks on webpages' }] } } };
  const pageOf = (id) => (id === 'ast_page' ? { width: 1800, height: 1800, meta } : null);
  const effects = [pageEffect('fx1', { page: undefined, box: undefined }), { id: 'fx2', effect: 'marker', anchor: anchor(14, 15) }, zoom('fx3', 30)];
  const out = printedOn(effects, { scenes: [scene] }, pageOf);
  const [page, marker, other] = out.effects;
  assert.deepEqual(page.page, { ref: 'ast_page', width: 1800, height: 1800 });
  assert.deepEqual(page.box.passage, { x: 20, y: 200, w: 380, h: 40 });
  assert.equal(page.box.words.length, 4);
  assert.deepEqual(page.box.words[0], { x: 20, y: 200, w: 80, h: 40 });
  assert.deepEqual(marker.box.words.map((b) => b.x), [120, 220, 320]);
  assert.equal(other, effects[2], 'another effect is handed on as it is');
  assert.equal(out.blocked.size, 0);

  const private_ = printedOn(effects, { scenes: [scene] }, () => ({ width: 1800, height: 1800, meta: { ...meta, pii: [[55, 95, 30, 30, 'email']] } }));
  assert.equal(private_.effects[0].page, undefined, 'a passage with something blurred on it is never shown bare');
  assert.match(private_.blocked.get('fx1'), /blurred/);
  assert.equal(printedOn(effects, { scenes: [{ id: 's1' }] }, pageOf).effects[0], effects[0], 'no page on this point');
});

test('a close-up that could not be drawn leaves the card, and the whip onto it goes too', async () => {
  const state = { parts: [{ id: 'fx1', hook: 'under', startFrame: 86, frames: 60, sounds: [], cardOf: 's1', inputs: { page: { ref: 'ast_page' } } }, { id: 'fx2', hook: 'over', startFrame: 80, frames: 12, sounds: [], inputs: { b: { first: 86 } } }], notes: [], changes: [86], sounds: [], under: [], over: [], failed: false, cards: [] };
  const overlays = [{ file: 'a.png' }, CARD];
  const lost = await drawFootage(state, 'under', {}, { dir: '.', log: () => {}, draw: async () => [{ failed: 'The effect could not be drawn.' }] });
  assert.deepEqual([lost.cards, lost.changes, lost.parts.map((p) => p.id)], [[], [], ['fx1']]);
  assert.deepEqual(lost.notes.map((n) => [n.id, n.drawn]), [['fx1', false], ['fx2', false]]);
  assert.equal(shownOverlays(overlays, lost), overlays);
  const fine = await drawFootage(state, 'under', {}, { dir: '.', log: () => {}, draw: async () => [{ file: 'fx.mp4' }] });
  assert.deepEqual([fine.cards, fine.changes], [['s1'], [86]]);
  assert.deepEqual(shownOverlays(overlays, fine), [overlays[0]]);
  assert.equal(shownOverlays(overlays, null), overlays);
});

test('two marker lines on one point take the page\'s two marked phrases, in the order he says them', () => {
  const word = (text, x) => [text, x, 100, 40, 20, 0];
  const meta = { css: { w: 900, h: 900 }, words: [word('Claude', 10), word('Haiku', 60), word('had', 110), word('selected', 160), word('webpages.', 210)], blocks: [[10, 100, 240, 20]] };
  const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast_page', page: { marks: [{ text: 'Claude Haiku' }, { text: 'selected webpages' }] } } };
  const marker = (id, first) => ({ id, effect: 'marker', anchor: anchor(first) });
  const pageOf = () => ({ width: 900, height: 900, meta });
  const lefts = (effects) => printedOn(effects, { scenes: [scene] }, pageOf).effects.map((e) => e.box.words[0].x);
  assert.deepEqual(lefts([marker('fx2', 30), marker('fx1', 12)]), [160, 10]);
  assert.deepEqual(lefts([marker('fx1', 12)]), [10]);
  assert.deepEqual(lefts([marker('fx1', 12), marker('fx2', 20), marker('fx3', 30)]), [10, 160, 160], 'one more line than marks: the last mark again');
});

test('a phrase that is on the page twice is taken where it was tapped on the still', () => {
  const word = (text, y, block) => [text, 10, y, 40, 20, block];
  // the same name stands in two paragraphs; the one that was tapped is the second
  const meta = { css: { w: 900, h: 900 }, words: [word('Claude', 100, 0), word('Haiku', 130, 0), word('Claude', 300, 1), word('Haiku', 330, 1)], blocks: [[10, 100, 40, 50], [10, 300, 40, 50]] };
  const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast_page', page: { marks: [{ text: 'Claude Haiku', near: 2 }] } } };
  const out = printedOn([pageEffect('fx1', { page: undefined, box: undefined }), { id: 'fx2', effect: 'marker', anchor: anchor(14) }], { scenes: [scene] }, () => ({ width: 900, height: 900, meta }));
  const [page, marker] = out.effects;
  assert.equal(page.box.passage.y, 300, 'the close-up shows the tapped paragraph');
  assert.deepEqual(marker.box.words.map((b) => b.y), [300, 330]);
});

test('the sound of an effect is as loud as the effect says, and the app\'s own hit is unchanged', () => {
  const state = { sounds: [{ cue: 'soft-hit', frame: 30, level: 0.5 }, { cue: 'soft-hit', frame: 90, level: 0.25 }, { cue: 'soft-hit', frame: 150, level: 0.5 }, { cue: 'whoosh', frame: 60, level: 1 }] };
  assert.deepEqual(footageSoundTimes(state), { whooshes: [2], softHits: [{ level: 0.5, times: [1, 5] }, { level: 0.25, times: [3] }] });
  assert.deepEqual(hitSound(), { name: 'hit.wav', filter: 'afade=t=in:d=0.002,lowpass=f=4000,volume=-11dB' });
  assert.deepEqual(hitSound(0.5), { name: 'hit_50.wav', filter: 'afade=t=in:d=0.002,lowpass=f=4000,volume=-17dB' });
});

/** Where the highest point of his head stands on screen when the camera layer is closest (px of the 1920 high picture). */
function hairAtClosest(layer, headTop) {
  const spring = layer.rise.motion === 'springy' ? SPRING_OVERSHOOT * (layer.peak - 1) : 0;
  const scale = layer.peak + spring + Math.max(0, layer.drift.perFrame) * (layer.fall.at - layer.drift.at);
  const focus = layer.focus[1] * 1920;
  return focus + scale * (headTop * 1920 - focus);
}

test('a zoom keeps a clear gap between his hair and the text of a pop-up above his head', () => {
  const hair = SHAPE.head.top * 1920;
  const near24 = (bottom) => ({ ...popUp, bottom });
  for (const params of [['medium', {}], ['big', { feel: 'springy' }], ['medium', { focus: { x: 0.2, y: 0.8 } }]]) {
    const [size, more] = params;
    for (const bottom of [hair - 60, hair - 30, hair - 18, hair - 2]) {
      const out = plan([zoom('fx1', 10, 10, size, more)], { shape: SHAPE, overlays: [near24(bottom)] });
      const layer = out.parts[0].scene.camera[0];
      assert.ok(layer.peak > 1.05, 'still a zoom');
      assert.ok(hairAtClosest(layer, SHAPE.head.top) - bottom >= 24 - 1e-6, `${size} ${JSON.stringify(more)}: text ends at ${bottom}, hair at ${hairAtClosest(layer, SHAPE.head.top)}`);
    }
  }
  // text well above him: the aim stays where it was
  near(aim(plan([zoom('fx1', 10)], { shape: SHAPE, overlays: [near24(300)] })), [0.39, 0.28]);
  near(aim(plan([zoom('fx1', 10, 10, 'medium', { focus: { x: 0.2, y: 0.8 } })], { shape: SHAPE, overlays: [near24(100)] })), [0.2, 0.8]);
  // a zoom that is not on screen with the pop-up is left alone
  near(aim(plan([zoom('fx1', 10)], { shape: SHAPE, overlays: [{ ...popUp, start: 8, end: 9, bottom: hair - 2 }] })), [0.39, 0.28 * 0.55 + 0.55 * 0.45]);
  // text that reaches far into his hair cannot be cleared: the best there is, and Edit is told
  const low = plan([zoom('fx1', 10)], { shape: SHAPE, overlays: [near24(hair + 200)] });
  assert.equal(low.parts[0].scene.camera[0].focus[1], 0);
  assert.match(low.notes.find((n) => n.id === 'fx1').message, /too low/);
});

test('the page an effect brings with it fits what a package may hold', () => {
  assert.ok(effectParamsSchema.safeParse({ from: { assetId: 'ast_abc123', text: 'a'.repeat(200) } }).success);
});

test('a pop-up says how far down its text reaches, so a zoom can stay clear of it', () => {
  const zone = { w: 936, h: 400, colors: { accent: '#4cc9f0', warning: '#ffb703', success: '#2dd4a7' } };
  for (const beat of [{ kind: 'number', text: '2 mahine' }, { kind: 'keyword', text: 'jhoothi tips' }, { kind: 'warn', text: 'police' }]) {
    const bottom = beatBottom(beat, zone);
    assert.ok(bottom > zone.h / 2 && bottom <= zone.h, `${beat.kind}: ${bottom}`);
  }
  const item = { kind: 'check', text: 'one more' };
  assert.ok(beatBottom(item, { ...zone, stack: ['first', 'second'] }) > beatBottom(item, zone));
});
