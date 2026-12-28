// An AI-voice video is never made from a picture plan that was not approved in exactly that form. Every way a render gets
// queued is tried on four videos: an AI-voice video with no approved plan (held), one whose plan is approved (allowed; a
// change to a scene takes the approval back, so it waits again until he approves), one approved before the hash existed
// (the same), and an ordinary video (exactly as before).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter } from '../src/web/http.js';
import { registerColdOpen } from '../src/web/api-cold-open.js';
import { registerContent } from '../src/web/api-content.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { PLAN_WAIT, planApproved } from '../src/content/plan-approval.js';
import { saveAndRender, setCardStyle, setSceneMotion, holdIfWaiting } from '../src/content/presenter-actions.js';
import { chatChange, quickLayout } from '../src/content/edit-chat.js';
import { movePoint, removePoint } from '../src/content/point-order.js';
import { chooseHookVersion } from '../src/content/hook-apply.js';
import { approveStoryboard } from '../src/content/storyboard-job.js';
import { onStoryboardApproved } from '../src/content/full-ai.js';
import { regenerate } from '../src/content/produce.js';
import { applySceneRewrite } from '../src/scripting/variants.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { callRoute, planVideo, renderJobs, versionCount } from './plan-hold-helpers.js';

const noSecrets = { has: () => false, get: async () => null };
const scene = (v, id) => v.pkg().scenes.find((s) => s.id === id);
const router = (v, ...registers) => {
  const r = createRouter();
  for (const register of registers) register(r, { db: v.db, getSettings: () => v.settings, secrets: noSecrets });
  return r;
};

// plan: true = the path changes a scene or the script, so it takes an approval back; false = it leaves the plan as it is.
const PATHS = [
  { name: 'saveAndRender (presenter-actions.js:78: presenter, look, split order, page, clip, stock, narration, looks apply)', plan: false,
    act: (v) => saveAndRender(v.db, v.settings, v.id, v.pkg(), 'Saved') },
  { name: 'card style (presenter-actions.js:176)', plan: false, act: (v) => setCardStyle(v.db, v.settings, v.id, 'blue') },
  { name: 'a motion card on a scene (setSceneMotion, presenter-actions.js:266)', plan: true,
    act: (v) => setSceneMotion(v.db, v.settings, v.id, { sceneId: 's2', motion: { type: 'big', value: '7' } }) },
  { name: 'a scene\'s layout button (quickLayout, edit-chat.js:131)', plan: true,
    act: (v) => quickLayout({ db: v.db, settings: v.settings, contentId: v.id, sceneId: 's1', layout: 'face' }) },
  { name: 'the chat box (chatChange, edit-chat.js:131)', plan: true,
    act: (v) => chatChange({ db: v.db, secrets: noSecrets, settings: v.settings, contentId: v.id, text: 'point 2 face' }) },
  { name: 'move a scene (point-order.js:59)', plan: true, act: (v) => movePoint(v.db, v.settings, v.id, 's3', 'down') },
  { name: 'take a scene out (point-order.js:59)', plan: true, act: (v) => removePoint(v.db, v.settings, v.id, 's2') },
  { name: 'pick another hook (hook-apply.js:27)', plan: true, act: (v) => chooseHookVersion({ db: v.db, settings: v.settings }, v.id, 0) },
  { name: 'a scene written again (variants.js:110)', plan: true,
    act: (v) => applySceneRewrite(v.db, v.id, { ...v.pkg(), scenes: v.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, narration: `${s.narration} Again.` } : s)) }, { createdBy: 'owner', note: 'Scene again' }) },
  { name: 'AI clips come back and are attached (ai-clips-import.js:240)', plan: false,
    act: (v) => attachClips({ db: v.db, settings: v.settings, run: { content_id: v.id, version_id: v.version().id }, engine: { label: 'LTX' }, kept: [{ sceneId: 's3', assetId: 'ast_clip', shot: 'A quiet desk with a lamp.' }] }) },
  { name: 'Render again button (produce.js:57)', plan: false, act: (v) => regenerate(v.db, v.id, 'render') },
  { name: 'approval of a plan that starts the full-AI step (full-ai.js:189)', plan: false, act: (v) => onStoryboardApproved(v.db, v.settings, noSecrets, v.id) },
  { name: 'cold open choice (api-cold-open.js:96)', plan: false,
    act: (v) => callRoute(router(v, registerColdOpen), 'PUT', `/api/content/${v.id}/cold-open`, { sceneId: null }) },
  { name: 'saving the package: captions, music, anything (api-content.js:353)', plan: false,
    act: (v) => callRoute(router(v, registerContent), 'PUT', `/api/content/${v.id}/package`, { package: { ...v.pkg(), topic: { ...v.pkg().topic, title: 'Tokens, again' } }, note: 'Caption' }) },
];

const run = async (path, v) => {
  try {
    return (await path.act(v)) ?? {};
  } catch (error) {
    if (error.status === 409 || error.status === 422) return { refused: error.message };
    throw error;
  }
};
const said = (r, v) => [r.waitingFor, r.data?.waitingFor].includes(PLAN_WAIT) || Boolean(r.refused) || v.db.get('SELECT state_reason FROM content_items WHERE id = ?', v.id).state_reason === `Waiting for ${PLAN_WAIT}`;

for (const p of PATHS) {
  test(`render path: ${p.name}: held before approval, allowed after`, async () => {
    // 1. AI-voice video, plan not approved: nothing is queued; the change is kept and the answer says it waits for the plan
    const a = planVideo({ name: 'hold-a', fullAi: true });
    const versions = versionCount(a.db, a.id);
    const ra = await run(p, a);
    assert.equal(renderJobs(a.db, a.id).length, 0, `queued a render: ${JSON.stringify(ra).slice(0, 200)}`);
    assert.ok(said(ra, a), `nothing says it waits: ${JSON.stringify(ra).slice(0, 300)}`);
    if (!ra.refused && p.name.startsWith('card style')) assert.equal(ra.heldForPlan, true);
    if (!ra.refused) assert.ok(versionCount(a.db, a.id) >= versions, 'the change is kept');
    // 2. AI-voice video, plan approved
    const b = planVideo({ name: 'hold-b', fullAi: true, approved: 'hash' });
    await run(p, b);
    if (p.plan) {
      assert.equal(renderJobs(b.db, b.id).length, 0, 'a change to a scene takes the approval back');
      assert.equal(planApproved(b.pkg()), false);
      approveStoryboard(b.db, b.settings, b.id);
      assert.equal(renderJobs(b.db, b.id).length, 1, 'approved again: it is made');
    } else {
      assert.equal(renderJobs(b.db, b.id).length, 1, 'approved plan: made as before');
      assert.equal(planApproved(b.pkg()), true, 'the approval still counts');
    }
    // 3. AI-voice video approved before the hash existed: a change to a scene ends that approval too
    const c = planVideo({ name: 'hold-old', fullAi: true, approved: 'old' });
    await run(p, c);
    assert.equal(renderJobs(c.db, c.id).length, p.plan ? 0 : 1, 'old approval');
    // 4. an ordinary video: exactly as before
    const d = planVideo({ name: 'hold-plain' });
    await run(p, d);
    assert.equal(renderJobs(d.db, d.id).length, 1, 'plain: unchanged from before');
  });
}

test('a held change says on the item that it waits for the plan', () => {
  const v = planVideo({ name: 'hold-reason', fullAi: true });
  assert.equal(holdIfWaiting(v.db, v.settings, v.id), PLAN_WAIT);
  assert.equal(v.db.get('SELECT state_reason FROM content_items WHERE id = ?', v.id).state_reason, `Waiting for ${PLAN_WAIT}`);
  const ok = planVideo({ name: 'hold-reason-ok', fullAi: true, approved: 'hash' });
  assert.equal(holdIfWaiting(ok.db, ok.settings, ok.id), null);
});

test('the answer of a held save: version kept, waitingFor and heldForPlan; the AI clip flow keeps its approval', async () => {
  const v = planVideo({ name: 'hold-answer', fullAi: true });
  const r = saveAndRender(v.db, v.settings, v.id, v.pkg(), 'Saved');
  assert.deepEqual([r.versionNo, r.waitingFor, r.heldForPlan, r.queued], [v.version().version_no, PLAN_WAIT, true, undefined]);
  const w = planVideo({ name: 'hold-clips', fullAi: true, aiClipsEngine: 'ltx', approved: 'hash' });
  const done = await run(PATHS.find((p) => p.name.startsWith('AI clips')), w);
  assert.ok(done.attached?.includes('s3'), JSON.stringify(done));
  assert.equal(scene(w, 's3').broll.kind, 'ai');
  assert.equal(planApproved(w.pkg()), true, 'the clips are what he approved: still approved');
  assert.equal(renderJobs(w.db, w.id).length, 1);
});

test('the render job itself refuses an unapproved AI-voice plan (a path no one thought of, or a job queued before)', async () => {
  const v = planVideo({ name: 'hold-handler', fullAi: true });
  const handlers = createHandlers({ db: v.db, secrets: noSecrets, getSettings: () => v.settings });
  const logs = [];
  const r = await handlers['content.render']({ contentId: v.id, force: true }, { job: { id: 'job_x' }, log: (m) => logs.push(m) });
  assert.deepEqual(r, { held: 'plan' });
  assert.match(logs.join(' '), /picture plan/);
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', v.id).n, 0);
});

test('the Render again button says why it does nothing', async () => {
  const v = planVideo({ name: 'hold-again', fullAi: true });
  await assert.rejects(async () => regenerate(v.db, v.id, 'render'), (e) => e.status === 409 && /picture plan/.test(e.message));
});

test('what the older screens print for a held change is not "making the video"', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js', 'views');
  const editor = fs.readFileSync(path.join(root, 'studio-editor.js'), 'utf8');
  assert.match(editor, /r\.waitingFor \? `Saved v\$\{r\.versionNo\} — waiting for \$\{r\.waitingFor\}`/, 'the editor said "Re-rendering" whatever the answer');
  const hooks = fs.readFileSync(path.join(root, 'studio-hooks.js'), 'utf8');
  assert.doesNotMatch(hooks, /renders when your recording arrives/, 'a hook held for the plan is not waiting for a recording');
});

test('every place that queues a render is known: a new one must be guarded too', () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const found = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'))
    .filter((f) => /type:\s*'content\.render'/.test(fs.readFileSync(path.join(src, f), 'utf8'))).map((f) => f.replaceAll('\\', '/')).sort();
  assert.deepEqual(found, [
    'cloud/batches.js', 'content/approval-step.js', 'content/finished-reel.js', 'content/hook-apply.js', 'content/make-queue.js', 'content/presenter-actions.js', // make-queue.js: asked by make-video.js, which looks at the plan first
    'content/produce.js', 'content/recording-route.js', 'jobs/handlers.js', 'media/screen-analyze.js', 'scripting/compare-script.js',
    'scripting/variants.js', 'web/api-cold-open.js', 'web/api-content.js',
  ]);
});
