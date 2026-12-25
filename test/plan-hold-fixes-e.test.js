// Fourth re-review of the picture-plan hold, points 2-6 (point 1 is the "earlierScript" row of plan-hold-fixes-d's table):
// every end of a run tells the approval, a cancelled preview is not a failure, a hand-made run does not render while the voice
// is made, a phone does not save an approval it cannot carry out, a next run that cannot start takes the approval back.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callRoute } from './plan-hold-helpers.js';
import { cancelClipRun, queueAiClips } from '../src/cloud/ai-clips.js';
import { cancelVoiceRun } from '../src/cloud/voice-runs.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { runBack } from '../src/jobs/run-back.js';
import { planHeld } from '../src/content/plan-approval.js';
import { drain, pressRaw, endVoiceRunForTest, restoreEndsRunsForTest, routerWith, attach, count, get, kaggleSecrets, points, press, rig, settle, totals } from './plan-hold-rig.js';

const SHOT = 'A quiet wooden desk with a small lamp and an open notebook, seen from above.';
const noSecrets = { has: () => false, get: async () => null };
const nextJobs = (r) => r.db.all("SELECT payload_json FROM jobs WHERE type = 'fullai.next'").map((j) => JSON.parse(j.payload_json));
const failedWith = async (r, kind) => {
  const plan = (await get(r)).plan;
  return [plan.approved, plan.failed, (await get(r)).storyboard.approvedAt];
};

// Round 6 replaces the round-5 test 3 ("a cancelled preview goes on to the next step under the same press"): an approval only waits for a run
// its own press started, so a preview that is going REFUSES the press (the table in plan-hold-fixes-d), and a preview started AFTER the press is none of its business.
test('3. a preview he starts after approving, then cancels: the approval (waiting for its own voice run) is not touched', async () => {
  const r = rig({ name: 'e3', engine: 'indicf5', clips: true });
  assert.equal((await press(r)).queued, 'voice.run');
  const preview = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, [{ sceneId: points(r)[0], shot: SHOT }], { engine: 'ltx', preview: true });
  cancelClipRun(r.db, preview.id);
  await drain(r);
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed, count(r, 'ai_clip_runs'), totals(r).renders], [true, null, 1, 0]);
});

test('3b. the first start\'s voice run goes: Approve is refused with its words, on the laptop and on the phone, and nothing is saved', async () => {
  const r = rig({ name: 'e3b', engine: 'indicf5' });
  const { queueVoiceRun } = await import('../src/cloud/voice-runs.js');
  queueVoiceRun(r.db, r.settings, kaggleSecrets, { contentId: r.id, versionId: r.version().id, refAssetId: null, engine: 'indicf5' });
  const words = 'The voice is being made. Approve the plan when it is back.';
  assert.equal((await get(r)).plan.blocked, words);
  for (const viaPhone of [false, true]) {
    const refused = await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId }, { viaPhone });
    assert.deepEqual([refused.status, refused.error?.message], [409, words]);
  }
  assert.deepEqual([(await get(r)).storyboard.approvedAt, count(r, 'voice_runs')], [null, 1]);
});

test('3c. a second press while the approval\'s OWN run goes is not refused: nothing new starts, no error', async () => {
  const r = rig({ name: 'e3c', engine: 'indicf5' });
  await press(r);
  const again = await pressRaw(r);
  assert.deepEqual([again.status, again.data.error, (await get(r)).plan.blocked, count(r, 'voice_runs')], [200, undefined, null, 1]);
});

test('4. a hand-made clips run that returns while the voice is made does not render; the one video comes when the voice is back', async () => {
  const r = rig({ name: 'e4', engine: 'indicf5', clips: true });
  const pts = points(r);
  assert.equal((await press(r)).queued, 'voice.run');
  const hand = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, pts.map((sceneId) => ({ sceneId, shot: SHOT })), { engine: 'ltx' });
  await attach(r, pts, hand.id);
  assert.equal(totals(r).renders, 0, 'the voice is still being made: no video yet');
  r.db.run("UPDATE ai_clip_runs SET status = 'done' WHERE id = ?", hand.id);
  runBack(r.db, { contentId: r.id, kind: 'clips', runId: hand.id, ok: true });
  await settle(r);
  assert.equal(totals(r).renders, 1, 'one video, made after the voice came back');
  assert.equal(r.db.get("SELECT COUNT(*) AS n FROM voice_runs WHERE status = 'done'").n, 1);
});

test('5. the phone cannot start a new voice or AI clips: it says so plainly and saves no approval', async () => {
  const r = rig({ name: 'e5', engine: 'indicf5' });
  const answer = await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId }, { viaPhone: true });
  assert.equal(answer.error?.message, 'This video needs a new voice or AI clips. Approve it on the laptop.');
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).storyboard.approvedAt, totals(r)], [false, null, { voice: 0, clips: 0, renders: 0 }]);
  const plain = rig({ name: 'e5b' });
  const ok = await callRoute(plain.router, 'POST', `/api/content/${plain.id}/storyboard/approve`, { versionId: (await get(plain)).versionId }, { viaPhone: true });
  assert.equal(ok.status, 200, 'a video that only renders can be approved from the phone');
  assert.equal(totals(plain).renders, 1);
});

test('6. the next run cannot start inside a continuation: the approval is taken back like a failed run, Approve is back', async () => {
  const r = rig({ name: 'e6', engine: 'indicf5', clips: true, handlerSecrets: noSecrets });
  assert.equal((await press(r)).queued, 'voice.run');
  await settle(r);
  assert.deepEqual([...(await failedWith(r))].slice(0, 2), [false, 'clips']);
  assert.deepEqual([(await get(r)).storyboard.approvedAt, totals(r).clips, totals(r).renders], [null, 0, 0]);
  assert.equal(planHeld(r.pkg()), true);
});

test('6b. a first press that cannot start its run does not leave an approval standing either', async () => {
  const r = rig({ name: 'e6b', engine: 'indicf5' });
  const bare = await callRoute(routerWith(r, noSecrets), 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId });
  assert.ok(bare.data.error, JSON.stringify(bare.data));
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed], [false, 'voice']);
});

// ---- 2. every place that ends a run tells the approval ----
test('2. a voice run that ends in "kept for recovery" (an import failure after the notebook finished) tells the approval it failed', async () => {
  const r = rig({ name: 'e2', engine: 'indicf5' });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  await endVoiceRunForTest(r, run.id);
  assert.ok(nextJobs(r).some((p) => p.runId === run.id && p.ok === false), JSON.stringify(nextJobs(r)));
  await settle(r, { ok: false });
  assert.deepEqual((await failedWith(r)).slice(0, 2), [false, 'voice']);
});

test('2. cancelling a voice run or a clips run tells the approval at once', async () => {
  const r = rig({ name: 'e2c', engine: 'indicf5', clips: true });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  r.db.run("UPDATE voice_runs SET status = 'running', owner = 'tester' WHERE id = ?", run.id);
  cancelVoiceRun(r.db, run.id);
  assert.ok(nextJobs(r).some((p) => p.step === 'voice_done' && p.runId === run.id && p.ok === false));
});

/** The SQL statements of a source text that update a run table, each read whole (they may run over several lines). */
function runStatements(text) {
  const out = [];
  for (const m of text.matchAll(/UPDATE (voice_runs|ai_clip_runs)\b/g)) {
    let start = m.index;
    while (start > 0 && !'`\'"'.includes(text[start - 1])) start -= 1;
    const quote = text[start - 1];
    let depth = 0;
    let end = m.index;
    for (; end < text.length; end += 1) {
      if (text[end] === '$' && text[end + 1] === '{') depth += 1;
      else if (text[end] === '}' && depth) depth -= 1;
      else if (text[end] === quote && !depth && text[end - 1] !== '\\') break;
    }
    out.push(text.slice(m.index, end));
  }
  return out;
}

test('2. no code sets a voice or clips run to a final status without telling the approval', () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => f.replaceAll('\\', '/'));
  const raw = [];
  for (const f of files) {
    for (const st of runStatements(fs.readFileSync(path.join(src, f), 'utf8'))) {
      const set = st.split(/\bWHERE\b/)[0];
      if (/\bstatus\s*=/.test(set)) raw.push(`${f}: ${st.replace(/\s+/g, ' ').slice(0, 60)}`);
    }
  }
  // the only raw status writes are the restore's two; its approvals are taken back by their `waiting` field (tested below)
  assert.deepEqual(raw.map((w) => w.split(':')[0]), ['ops/after-restore.js', 'ops/after-restore.js'], raw.join('\n'));
  for (const f of ['cloud/voice-runs.js', 'cloud/ai-clips.js']) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    assert.match(text, /endedRun\(/, `${f} tells the approval when a run ends`);
    const helpers = runStatements(text).filter((st) => /\$\{cols/.test(st));
    assert.equal(helpers.length, 2, `${f}: only the two helpers write a run's fields`);
  }
});

// ---- a restore: every approval that waits for a run is taken back, by its `waiting` field, whatever happened to the run ----
for (const trust of ['local', 'stranger']) {
  for (const [kind, opts] of [['voice', { engine: 'indicf5' }], ['clips', { clips: true }]]) {
    for (const runState of ['still going', 'finished']) {
      test(`2. restore (${trust} trust), approval waiting for a ${kind} run that is ${runState}: the approval is taken back and nothing starts`, async () => {
        const r = rig({ name: 'e2r', ...opts });
        await press(r);
        const waiting = r.pkg().storyboard.waiting;
        assert.equal(waiting.kind, kind);
        if (runState === 'finished') r.db.run(`UPDATE ${kind === 'voice' ? 'voice_runs' : 'ai_clip_runs'} SET status = 'done'`);
        r.db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'fullai.next'"); // an unknown restore cancels what was queued
        const before = totals(r);
        await restoreEndsRunsForTest(r, trust);
        await drain(r);
        assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed, (await get(r)).storyboard.approvedAt], [false, kind, null]);
        assert.deepEqual(totals(r), before, 'nothing is started by a restore');
      });
    }
  }
}

test('the older AI Edit tab shows the reason on Approve and does not say "Approved" for an answer with an error', () => {
  const text = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/js/views/studio-aiedit.js'), 'utf8');
  assert.match(text, /sb\.plan\?\.blocked/, 'the button is off with the reason');
  assert.match(text, /storyboard\/approve`\);\s*\n\s*if \(r\.error\)/, 'an answer with an error is said as one');
});
