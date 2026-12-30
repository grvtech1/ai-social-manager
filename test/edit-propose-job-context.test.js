// R5 P3b: the context the checks run on is built from the database and the settings, never from the client.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-context.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { baseFacts, proposalContext } from '../src/content/edit-propose/context.js';
import { refusalFor } from '../src/content/edit-propose/policy.js';
import { nowIso } from '../src/core/util.js';
import { TAKE_ID, makeProject } from './edit-propose-fixture.js';
import { addSrtRender, byPoint, jobFixture, withSettings } from './edit-propose-job-helpers.js';

const ctxOf = (f) => proposalContext(f.db, withSettings(f, {}), f.contentId, getEditorDraft(f.db, f.contentId).project);
const render = (f, timings) => f.db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', 41.5, ?, ?)", `rnd_${Math.random().toString(36).slice(2)}`, f.contentId, f.version.id, JSON.stringify(timings), nowIso());

test('every field comes from the database: who made the version, the AI route, takes with measured words, cues, duration, caption source', () => {
  const f = jobFixture();
  const ctx = ctxOf(f);
  assert.deepEqual(Object.keys(ctx).sort(), ['aiMode', 'captionSource', 'createdBy', 'cues', 'durationS', 'heard', 'imported', 'pointOrderFixed', 'spoken', 'takes']);
  assert.equal(ctx.spoken, false, 'the video began with a script');
  assert.equal(ctx.createdBy, 'owner');
  assert.equal(ctx.aiMode, 'free');
  assert.equal(ctx.imported, false);
  assert.deepEqual(Object.keys(ctx.takes), [TAKE_ID]);
  assert.equal(ctx.takes[TAKE_ID].words.length, 120);
  assert.equal(ctx.takes[TAKE_ID].limitS, 60, 'the take look length of the recording');
  assert.equal(ctx.cues.length, 8);
  assert.equal(ctx.cues[0].text, 'Gemni is the free AI');
  assert.ok(ctx.cues[0].end < 10, 'seconds, as the editor holds them');
  assert.equal(ctx.captionSource, 'project');
  assert.equal(ctx.durationS, null, 'no render yet');
  assert.equal(JSON.parse(JSON.stringify(ctx)).createdBy, 'owner', 'plain data: no database handle or function inside');
});

test('the duration is the latest render of the current version', () => {
  const f = jobFixture();
  render(f, {});
  assert.equal(ctxOf(f).durationS, 41.5);
});

test('who made the version and the AI route are read from the version row and the settings, not passed in', () => {
  const f = jobFixture({ createdBy: 'import' });
  assert.equal(ctxOf(f).createdBy, 'import');
  withSettings(f, { aiEdit: { proposals: false, ai: 'main' } }); // Main AI cannot be saved with the switch on
  assert.equal(ctxOf(f).aiMode, 'main');
  withSettings(f, { aiEdit: { ai: 'local' } });
  assert.equal(ctxOf(f).aiMode, 'local');
});

test('a baked reel is known by its render even when the version is not marked: refusalFor then says "Made in Stage/3D"', () => {
  const f = jobFixture();
  assert.equal(refusalFor(baseFacts(f.db, withSettings(f, {}), f.contentId)), null);
  render(f, { imported: { from: 'reel.mp4', by: 'import' } });
  const facts = baseFacts(f.db, withSettings(f, {}), f.contentId);
  assert.equal(facts.createdBy, 'owner');
  assert.equal(facts.imported, true);
  assert.match(refusalFor(facts), /Made in Stage\/3D/);
});

test('only this video\'s takes with a saved transcript are listed', () => {
  const f = jobFixture();
  const other = createContentItem(f.db, { title: 'Another video', series: 'ai-in-30', pillar: 'tutorial' });
  const meta = JSON.stringify({ transcript: { source: 'x', method: 'manual', words: [{ text: 'secret', start: 0, end: 1 }] } });
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES ('ast_other', 'take_video', 'o.mp4', 'o.mp4', 'h', 'user_upload', 'owned', ?, ?, ?)", other.id, nowIso(), meta);
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES ('ast_mute', 'take_video', 'm.mp4', 'm.mp4', 'h', 'user_upload', 'owned', ?, ?, '{}')", f.contentId, nowIso());
  assert.deepEqual(Object.keys(ctxOf(f).takes), [TAKE_ID]);
});

test('without cues in the project and without a render the captions are "not-rendered" and no cue is listed', () => {
  const f = jobFixture({ withCues: false, patch: byPoint });
  const ctx = ctxOf(f);
  assert.deepEqual(ctx.cues, []);
  assert.equal(ctx.captionSource, 'not-rendered');
});

test('pointOrderFixed is the boolean false only after the editor\'s own assertMovableRecording passes', () => {
  const f = jobFixture();
  assert.equal(ctxOf(f).pointOrderFixed, false);
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'v.wav', 'v.wav', 'h', 'user_upload', 'owned', ?, ?)", f.contentId, nowIso());
  assert.equal(ctxOf(f).pointOrderFixed, true, 'a recorded narration has a fixed order');
});

test('a camera recording that is not a join of takes keeps its recorded order', () => {
  const f = jobFixture();
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES ('ast_cam', 'presenter_video', 'c.mp4', 'c.mp4', 'h', 'user_upload', 'owned', ?, ?, '{}')", f.contentId, nowIso());
  const pkg = { ...makeProject().package, presenter: { mode: 'camera', assetId: 'ast_cam', focusY: 0.4 } };
  const project = { package: pkg };
  assert.equal(proposalContext(f.db, withSettings(f, {}), f.contentId, project).pointOrderFixed, true);
});

test('anything that goes wrong while asking whether the order is free means "fixed" (fail closed)', () => {
  const f = jobFixture();
  const settings = withSettings(f, {});
  for (const project of [undefined, null, {}, { package: null }, { package: { presenter: { mode: 'camera', assetId: {} } } }]) {
    assert.equal(proposalContext(f.db, settings, f.contentId, project).pointOrderFixed, true, JSON.stringify(project));
  }
});

test('a video without a saved version is refused in plain words', () => {
  const f = jobFixture();
  const bare = createContentItem(f.db, { title: 'No script yet', series: 'ai-in-30', pillar: 'tutorial' });
  assert.throws(() => baseFacts(f.db, withSettings(f, {}), bare.id), (e) => e.status === 409 && /script/.test(e.message));
  addVersion(f.db, bare.id, makeProject().package, { createdBy: 'owner' });
  assert.equal(baseFacts(f.db, withSettings(f, {}), bare.id).createdBy, 'owner');
});

test('with a render and no cues in the project, the cues are read from the captions file of the render (seconds) and say so', () => {
  const f = jobFixture({ withCues: false, patch: byPoint });
  const cues = addSrtRender(f);
  const ctx = ctxOf(f);
  assert.equal(ctx.captionSource, 'render');
  assert.equal(ctx.durationS, 41.5);
  assert.deepEqual(ctx.cues, cues);
});
