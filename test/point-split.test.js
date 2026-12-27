// "Split in two" and "Say it again" in the picture plan (row 5.7): only for a video the app speaks with its own AI voice; the
// change is saved as every other change of the plan is (approval taken back, nothing made before his next OK).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { lineTools, repeatPoint, splitLine } from '../src/content/point-order.js';
import { addVersion } from '../src/content/store.js';
import { planApproved } from '../src/content/plan-approval.js';
import { callRoute, planVideo, renderJobs, versionCount } from './plan-hold-helpers.js';

const made = (name, o = {}) => planVideo({ name, fullAi: true, approved: 'hash', ...o });
const scenes = (v) => v.pkg().scenes;
const said = (scene) => scene.narration.split(/\s+/);
/** The same video with its points changed by hand, for the cases the maker does not build. */
const rewrite = (v, change) => addVersion(v.db, v.id, change(structuredClone(v.pkg())), { createdBy: 'test' });

test('split in two: the second line starts at the word he pressed, the plan waits for a new OK and nothing is made', () => {
  const v = made('split-a');
  const before = scenes(v);
  const target = before[1];
  const result = splitLine(v.db, v.settings, v.id, target.id, 2);
  const after = scenes(v);
  assert.equal(after.length, before.length + 1);
  assert.equal(after[1].id, target.id);
  assert.deepEqual(said(after[1]), said(target).slice(0, 2));
  assert.deepEqual(said(after[2]), said(target).slice(2));
  assert.deepEqual(v.pkg().storyboard.scenes.map((s) => s.sceneId), after.map((s) => s.id));
  assert.equal(planApproved(v.pkg()), false);
  assert.ok(result.waitingFor, JSON.stringify(result));
  assert.deepEqual(renderJobs(v.db, v.id), []);
});

test('say it again: a copy stands right after; the closing line gets its copy before it, so it stays last', () => {
  const v = made('twice-a');
  const before = scenes(v);
  repeatPoint(v.db, v.settings, v.id, before[1].id);
  assert.equal(scenes(v)[2].narration, before[1].narration);
  assert.notEqual(scenes(v)[2].id, before[1].id);
  const last = scenes(v).at(-1);
  assert.equal(last.role, 'cta');
  repeatPoint(v.db, v.settings, v.id, last.id);
  assert.equal(scenes(v).at(-1).id, last.id);
  assert.equal(scenes(v).at(-2).narration, last.narration);
});

test('a video holds ten lines: the eleventh is refused in words and nothing is saved', () => {
  const v = made('twice-full');
  while (scenes(v).length < 10) repeatPoint(v.db, v.settings, v.id, scenes(v)[1].id);
  const count = versionCount(v.db, v.id);
  assert.throws(() => repeatPoint(v.db, v.settings, v.id, scenes(v)[1].id), /at most 10/);
  assert.throws(() => splitLine(v.db, v.settings, v.id, scenes(v)[1].id, 1), /at most 10/);
  assert.equal(versionCount(v.db, v.id), count);
});

test('a recording gets neither: his own voice, takes joined together, or a video the app does not speak', () => {
  const plain = planVideo({ name: 'split-plain' });
  assert.equal(lineTools(plain.db, plain.settings, plain.id, plain.pkg()), null);
  assert.throws(() => splitLine(plain.db, plain.settings, plain.id, scenes(plain)[1].id, 2), /AI voice/);

  const read = made('split-read');
  read.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES ('ast_read', 'audio_narration', 'none.wav', 'me.wav', 'x', 'owner', 'own', '[]', 1, ?, '2026-12-01T00:00:00Z', '{}')", read.id);
  assert.equal(lineTools(read.db, read.settings, read.id, read.pkg()), null);
  const count = versionCount(read.db, read.id);
  assert.throws(() => repeatPoint(read.db, read.settings, read.id, scenes(read)[1].id), /recorded voice|AI voice/);
  assert.equal(versionCount(read.db, read.id), count);
});

test('what it costs him, by the voice this video uses', () => {
  for (const [engine, again] of [['kokoro', 'here'], ['zonos', 'here'], ['indicf5', 'kaggle'], ['voxcpm2', 'kaggle'], ['elevenlabs', 'paid']]) {
    const v = made(`split-voice-${engine}`, { voice: { engine } });
    assert.deepEqual(lineTools(v.db, v.settings, v.id, v.pkg()), { again }, engine);
  }
});

test('the routes: the screen names the version it showed, and the plan answer says whether the two are offered', async () => {
  const v = made('split-route');
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: { has: () => false }, getSettings: () => v.settings });
  const call = (method, path, body) => callRoute(router, method, `/api/content/${v.id}${path}`, body);
  assert.deepEqual((await call('GET', '/storyboard')).data.lineTools, { again: 'here' });
  const count = scenes(v).length;
  const old = v.version().id;
  const id = scenes(v)[1].id;
  rewrite(v, (pkg) => pkg);
  assert.equal((await call('POST', `/points/${id}/split`, { wordIndex: 2, versionId: old })).status, 409);
  assert.equal((await call('POST', `/points/${id}/again`, { versionId: old })).status, 409);
  assert.equal((await call('POST', `/points/${id}/split`, { wordIndex: '2', versionId: v.version().id })).status, 422);
  assert.equal((await call('POST', `/points/${id}/split`, { wordIndex: 2, versionId: v.version().id })).status, 200);
  assert.equal((await call('POST', `/points/${id}/again`, { versionId: v.version().id })).status, 200);
  assert.equal(scenes(v).length, count + 2);
});
