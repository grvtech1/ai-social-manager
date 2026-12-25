// What a render does with effects on his footage: the fingerprint, this PC only, the changes of picture, a part that fails.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { scenario } from './insert-draw-scenarios.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { windowFixture } from './editor-window-fixture.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { nowIso } from '../src/core/util.js';
import { renderFingerprints } from '../src/media/render.js';
import { INTERMEDIATE } from '../src/media/render-files.js';
import { busyOf, changesOfPicture, drawFootage, footageFingerprint, footageNotes, footageSoundTimes, footageState } from '../src/media/footage-effects.js';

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
  assert.deepEqual(renderFingerprints(s.db, s.settings, s.item.id), s.plain, 'switch off: the effects are not drawn');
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
  assert.deepEqual(footageSoundTimes(both), { whooshes: [5.2], hits: [1.2] }, 'no sound for what is not drawn');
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
  assert.equal(notes(), undefined, 'another version: its own render has not spoken yet');
});
