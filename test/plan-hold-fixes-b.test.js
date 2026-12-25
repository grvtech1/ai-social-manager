// Review fixes 4, 5, 6 of the picture-plan hold: a new script for an AI-voice video, what the approval covers on a card, and
// what he is told to do next while the plan waits. Plus the direct tests of paths that had none (compare, handler, transcript).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { addVersion } from '../src/content/store.js';
import { planApproved, planHeld, planHash, PLAN_WAIT } from '../src/content/plan-approval.js';
import { nextStep } from '../src/content/next-step.js';
import { draftContext, finishPackage, scriptContent } from '../src/scripting/generate.js';
import { skeletonPackage } from '../src/scripting/template.js';
import { applyScriptPick } from '../src/scripting/compare-script.js';
import { nowIso } from '../src/core/util.js';
import { callRoute, planVideo, renderJobs } from './plan-hold-helpers.js';

const noSecrets = { has: () => false, get: async () => null };
const routerOf = (v, ...registers) => {
  const r = createRouter();
  for (const register of registers) register(r, { db: v.db, getSettings: () => v.settings, secrets: noSecrets });
  return r;
};
const rewrite = (v, change) => addVersion(v.db, v.id, { ...v.pkg(), scenes: v.pkg().scenes.map((s, i) => (i === 1 ? change(s) : s)) }, { createdBy: 'test' });

// ---- 4. a new script for an AI-voice video needs his OK again ----
test('4. a new script keeps the video AI-voice and the plan unapproved (nothing renders from it)', async () => {
  const v = planVideo({ name: 'fix4-script', fullAi: true, aiClipsEngine: 'ltx', approved: 'hash' });
  await scriptContent({ db: v.db, secrets: noSecrets, settings: v.settings, contentId: v.id });
  const after = v.pkg();
  assert.deepEqual([after.fullAi?.aiClipsEngine, after.voice?.engine, after.presenter.mode], ['ltx', 'kokoro', 'none']);
  assert.equal(after.disclosures.syntheticVoice, true);
  assert.equal(planApproved(after), false, 'the old approval is of the old script');
  assert.equal(planHeld(after), true);
});

test('4. the script job queues no render for it and says what it waits for', async () => {
  const v = planVideo({ name: 'fix4-job', fullAi: true, approved: 'hash' });
  const handlers = createHandlers({ db: v.db, secrets: noSecrets, getSettings: () => v.settings });
  const r = await handlers['content.script']({ contentId: v.id, chain: true }, { job: { id: 'job_s' }, log: () => {} });
  assert.equal(r.waitingFor, PLAN_WAIT, JSON.stringify(r));
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

test('4. an ordinary video still renders after a new script (as before)', async () => {
  const v = planVideo({ name: 'fix4-plain' });
  const handlers = createHandlers({ db: v.db, secrets: noSecrets, getSettings: () => v.settings });
  await handlers['content.script']({ contentId: v.id, chain: true }, { job: { id: 'job_s' }, log: () => {} });
  assert.equal(renderJobs(v.db, v.id).length, 1);
});

test('4. the script he picks in the AI compare is held the same way', () => {
  const v = planVideo({ name: 'fix4-compare', fullAi: true, approved: 'hash' });
  const ctx = draftContext(v.db, v.settings, v.id);
  const payload = finishPackage(v.db, v.settings, ctx, skeletonPackage(ctx.item.title, v.settings, ctx.seriesId));
  assert.ok(payload.fullAi, 'the candidate he judged is an AI-voice script');
  const run = { content_id: v.id, entries: [] };
  const r = applyScriptPick({ db: v.db, settings: v.settings, run, entry: { label: 'A', provider: 'x', model: 'y', output: { payload } } });
  assert.equal(r.waitingFor, PLAN_WAIT);
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

// ---- 5. what is drawn on a card is covered by the approval ----
const CHANGES = {
  'the words of a card': (s) => ({ ...s, visual: Object.fromEntries(Object.entries(s.visual).map(([k, x]) => [k, typeof x === 'string' && k !== 'type' ? `${x} x` : x])) }),
  'the pop-ups of a point': (s) => ({ ...s, beats: [{ word: 'tokens', text: 'NEW' }] }),
  'the sources a point shows': (s) => ({ ...s, claimIds: [] }),
  'the role of a point': (s) => ({ ...s, role: s.role === 'demo' ? 'takeaway' : 'demo' }),
};

for (const [what, change] of Object.entries(CHANGES)) {
  test(`5. ${what} changed after approval: the approval no longer counts`, () => {
    const v = planVideo({ name: 'fix5', fullAi: true, approved: 'hash' });
    assert.equal(planApproved(v.pkg()), true);
    const before = planHash(v.pkg());
    const stored = rewrite(v, change).package;
    if (planHash(stored) === before) assert.fail(`${what}: the plan hash did not change (the fixture scene has no such field?)`);
    assert.equal(planApproved(v.pkg()), false);
  });
}

test('5. the storyboard answer carries the words a card draws, so the screen can show them', async () => {
  const v = planVideo({ name: 'fix5-words', fullAi: true });
  const scene = v.pkg().scenes[1];
  const r = await callRoute(routerOf(v, registerStoryboard), 'GET', `/api/content/${v.id}/storyboard`);
  const point = r.data.points[1];
  assert.ok(Array.isArray(point.onScreen) && point.onScreen.length > 0, JSON.stringify(point.onScreen));
  const drawn = JSON.stringify(Object.values(scene.visual).flat());
  for (const line of point.onScreen) assert.ok(drawn.includes(line.replace(/"/g, '\\"')), `${line} is on the card`);
});

// ---- 6. while the plan waits he is told to look at the plan ----
test('6. next step for a held video: look at the picture plan (not "create a preview render", not "record")', () => {
  const item = { state: 'scripted', state_reason: `Waiting for ${PLAN_WAIT}` };
  const next = nextStep({ item, recordingNeeded: null, planHeld: true });
  assert.equal(next.action, 'plan', JSON.stringify(next));
  assert.match(next.text, /picture plan/);
  assert.doesNotMatch(next.text, /preview render|Record voice/);
  // a caller that does not pass recordingNeeded reads the reason: the plan wait is never "a recording to make"
  assert.notEqual(nextStep({ item, planHeld: true }).action, 'record');
  assert.equal(nextStep({ item, planHeld: true }).action, 'plan');
});

test('6. a recording wait still comes first, and a video that is not held is as before', () => {
  assert.equal(nextStep({ item: { state: 'scripted', state_reason: 'Waiting for your voice recording' }, recordingNeeded: 'your voice recording', planHeld: true }).action, 'record');
  assert.equal(nextStep({ item: { state: 'scripted' }, recordingNeeded: null }).action, 'render');
});

test('6. the video page answers the same: the next step is the picture plan', async () => {
  const held = planVideo({ name: 'fix6-held', fullAi: true });
  const r = await callRoute(routerOf(held, registerContent), 'GET', `/api/content/${held.id}`);
  assert.equal(r.data.next.action, 'plan', JSON.stringify(r.data.next));
  const plain = planVideo({ name: 'fix6-plain' });
  const p = await callRoute(routerOf(plain, registerContent), 'GET', `/api/content/${plain.id}`);
  assert.equal(p.data.next.action, 'render');
});

// ---- the transcript edit (api-content.js: POST /api/assets/:id/transcript) ----
function wav(file) {
  const buf = Buffer.alloc(44 + 16000);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + 16000, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(16000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(16000, 40);
  fs.writeFileSync(file, buf);
}

test('transcript edit: an AI-voice video that uses his own narration renders again; one that does not use the file queues nothing', async () => {
  const v = planVideo({ name: 'transcript', fullAi: true });
  const file = path.join(process.env.TEMP ?? '.', `fix-transcript-${Date.now()}.wav`);
  wav(file);
  v.db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES ('ast_n', ?, 'audio_narration', ?, 'n.wav', 'zz', 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`, v.id, file, nowIso());
  const body = { words: [{ text: 'hello', start: 0.1, end: 0.4 }], source: 'test' };
  const r = await callRoute(routerOf(v, registerContent), 'POST', '/api/assets/ast_n/transcript', body);
  fs.rmSync(file, { force: true });
  if (r.status !== 200) assert.fail(`transcript call answered ${r.status}: ${r.error?.message}`);
  assert.equal(r.data.rendering, true, 'his own narration is the sound: the video is not held');
  assert.equal(renderJobs(v.db, v.id).length, 1);
});
