// Every one-press change that would replace a finished reel with an app render is refused before anything is stored, with the app's own
// words; an uploaded recording is saved and not applied.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REFUSAL } from '../src/content/edit-propose/policy.js';
import { movePoint } from '../src/content/point-order.js';
import { editablePackage, saveAndRender, setCardStyle, setSplitOrder } from '../src/content/presenter-actions.js';
import { approveStoryboard, makeStoryboard } from '../src/content/storyboard-job.js';
import { selectVoiceCandidates } from '../src/content/voice-candidates.js';
import { applyScriptPick } from '../src/scripting/compare-script.js';
import { applySceneRewrite, rewritableScene } from '../src/scripting/variants.js';
import { asFiled, current, finishedReel, runRenderJob, serve, stored, video, withWords } from './finished-reel-fixture.js';

const takePlan = { madeAt: '2026-01-01T00:00:00.000Z', by: 'owner', points: [] };
const storyboard = { madeAt: '2026-01-01T00:00:00.000Z', by: 'rules', approvedAt: null, scenes: [] };
const change = (pkg) => ({ ...asFiled(pkg), takePlan, storyboard });
const decisions = (w) => w.db.get('SELECT COUNT(*) AS n FROM edit_decisions').n;
const SAID = `${REFUSAL.baked}. "Write a new script" makes a new version.`; // also names the way out
const refused = { code: 'conflict', message: SAID };

const ACTIONS = {
  'any save that renders': (w) => saveAndRender(w.db, w.settings(), w.id, w.v1.package, 'x'),
  'the card style': (w) => setCardStyle(w.db, w.settings(), w.id, 'neo'),
  'the half screen order': (w) => setSplitOrder(w.db, w.settings(), w.id, 'clipTop'),
  'moving a point': (w) => movePoint(w.db, w.settings(), w.id, w.v1.package.scenes[1].id, 'down'),
  'approving a storyboard': (w) => approveStoryboard(w.db, w.settings(), w.id),
  'making a storyboard': (w) => makeStoryboard({ db: w.db, secrets: null, settings: w.settings(), contentId: w.id, call: () => assert.fail('no AI is asked') }),
  'a scene rewrite, before the AI is asked': (w) => rewritableScene(w.db, w.id, w.v1.package.scenes[1].id),
  'a scene rewrite that is picked': (w) => applySceneRewrite(w.db, w.id, w.v1.package, { createdBy: 'ai', note: 'x' }),
  'a script that is picked': (w) => applyScriptPick({ db: w.db, settings: w.settings(), run: { content_id: w.id, entries: [] }, entry: {} }),
  'a voice that is picked': (w) => selectVoiceCandidates({ db: w.db, contentId: w.id, versionId: w.v1.id, selections: [{ unitId: 'u', candidateId: 'c' }] }),
};
for (const [what, act] of Object.entries(ACTIONS)) {
  test(`${what}: refused on a finished reel, nothing stored, no decision learned`, async () => {
    const w = finishedReel('import', { change });
    const before = stored(w);
    await assert.rejects(async () => act(w), refused);
    assert.equal(stored(w), before);
    assert.equal(decisions(w), 0);
  });
}

test('the routes of the hook, the cold open and the takes refuse too, also after a caption edit', async (t) => {
  const w = finishedReel('import', { change });
  const { put, choose, coldOpen, takesSpeed } = await serve(t, w);
  const other = (w.v1.package.recommendedHook + 1) % 3;
  const all = async () => [await choose(other), await coldOpen(null), await takesSpeed(1.04)].map((r) => [r.status, r.json.error?.message]);
  const want = [[409, SAID], [409, SAID], [409, SAID]];
  assert.deepEqual(await all(), want);
  await put(withWords(w.v1.package, 'New'));
  assert.deepEqual(await all(), want, 'while its job waits');
  await runRenderJob(w);
  assert.deepEqual(await all(), want, 'and once it ran');
});

test("the app's own video takes these changes as before", async (t) => {
  const w = video('template', { change: (pkg) => ({ ...pkg, takePlan }) });
  const { choose, coldOpen, takesSpeed } = await serve(t, w);
  assert.equal((await choose((w.v1.package.recommendedHook + 1) % 3)).status, 200);
  assert.equal((await coldOpen(null)).status, 200);
  assert.equal((await takesSpeed(1.04)).status, 200);
  assert.equal(setCardStyle(w.db, w.settings(), w.id, 'neo').queued, true);
});

/** Two seconds of silence: 16-bit mono at 16 kHz. */
function silentWav() {
  const data = Buffer.alloc(64_000);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16_000, 24);
  head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

test('a voice uploaded for a finished reel is saved, not applied, and says so; the reel stays', async (t) => {
  const w = finishedReel('import');
  const { put, upload } = await serve(t, w);
  const up = await upload('audio_narration', silentWav(), 'voice.wav');
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.data.applied, null);
  assert.equal(up.json.data.notApplied, `Saved, not applied. ${REFUSAL.baked}.`);
  assert.equal(current(w).id, w.v1.id);
  await put(withWords(w.v1.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
  const own = video('template');
  const applied = await (await serve(t, own)).upload('audio_narration', silentWav(), 'voice.wav');
  assert.equal(applied.json.data.applied.queued, true);
  assert.equal(applied.json.data.notApplied, undefined);
});

test('the Edit screen still takes a draft of a finished reel: only its Apply replaces it, and it says so', () => {
  const w = finishedReel('import');
  assert.equal(editablePackage(w.db, w.id, { draft: true }).topic.title, w.v1.package.topic.title);
  assert.throws(() => editablePackage(w.db, w.id), refused);
});

test('the forced render says before it starts that a finished video is replaced too', async () => {
  const { STRINGS } = await import('../public/v2/strings/en.js');
  assert.match(STRINGS.videos.acts.regen.renderSay, /finished video made in Stage is replaced too/);
});
