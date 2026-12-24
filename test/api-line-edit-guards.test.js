// UI3 step 4, part A, review fixes: what a hand edit must refuse or hold back so the voice, the captions and the video never disagree
// with the new words. Stored voices (made before the render, matched to the whole script), a paid voice, an animated video, his own
// recording, custom captions; plus the words that are not words, a cancelled video and a write that fails halfway.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion, getItem } from '../src/content/store.js';
import { settingsFor } from './helpers.js';
import { approvalState, approveAndSchedule } from './looks-make-helpers.js';
import { WORDS, addNarrationUpload, setup, withScene } from './line-edit-helpers.js';

const voice = (engine, extra = {}) => (p) => ({ ...p, voice: { engine, ...extra } });
const jobs = (f) => f.db.get('SELECT COUNT(*) AS n FROM jobs').n;
const RECORDING = 'This video uses your recording. Change it in Edit.';

test('a stored voice (zonos, indicf5, voxcpm2): the words are saved, no render is queued, it waits for a new AI voice, the OK is taken back', async () => {
  for (const engine of ['zonos', 'indicf5', 'voxcpm2']) {
    const f = setup({ mutate: voice(engine) });
    assert.equal((await f.looks()).lineVoice, 'stored', engine);
    approveAndSchedule(f);
    const r = await f.edit('s3', WORDS, { confirm: true, confirmPosts: true });
    assert.equal(r.status, 200, engine);
    assert.equal(r.body.data.waitingFor, 'a new AI voice', engine);
    assert.equal(r.body.data.queued, undefined);
    assert.equal(r.body.data.approvalTakenBack, true);
    assert.equal(currentVersion(f.db, f.item.id).package.scenes[2].narration, WORDS);
    assert.equal(f.renders(), 0, `${engine}: no render that would fail with "Script has changed"`);
    assert.equal(getItem(f.db, f.item.id).state_reason, 'Waiting for a new AI voice');
  }
});

test('the voice he set in Setup counts too, and so does a voice pinned to this script', async () => {
  const setupDefault = setup();
  settingsFor(setupDefault.db, { production: { voice: { provider: 'zonos' } } });
  assert.equal((await setupDefault.looks()).lineVoice, 'stored');
  const pinned = setup({ mutate: voice('kokoro', { narrationAssetId: 'ast_pinned1' }) });
  assert.equal((await pinned.looks()).lineVoice, 'stored');
  const r = await pinned.edit('s3', WORDS);
  assert.equal(r.body.data.waitingFor, 'a new AI voice');
  assert.equal(pinned.renders(), 0);
});

test('the kind of voice the question must name: free, paid, or unknown engines', async () => {
  assert.equal((await setup({ mutate: voice('kokoro') }).looks()).lineVoice, 'free');
  assert.equal((await setup({ mutate: voice('piper') }).looks()).lineVoice, 'free');
  assert.equal((await setup({ mutate: voice('elevenlabs') }).looks()).lineVoice, 'paid');
  assert.equal((await setup({ mutate: voice('openai') }).looks()).lineVoice, 'paid');
  const f = setup();
  settingsFor(f.db, { production: { voice: { provider: 'elevenlabs' } } });
  assert.equal((await f.looks()).lineVoice, 'paid', 'a paid voice from Setup, never rendered');
});

test('an animated video is saved but its render is skipped, so nothing is queued and it waits for a new animated video', async () => {
  const f = setup({ presenter: { mode: 'animated', assetId: null } });
  assert.equal((await f.looks()).lineVoice, 'animated');
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.waitingFor, 'a new animated video');
  assert.equal(f.renders(), 0);
  assert.equal(getItem(f.db, f.item.id).state_reason, 'Waiting for a new animated video');
});

test('a video still waiting for his clip or voice recording says it waits (nothing to disagree with yet)', async () => {
  const f = setup({ presenter: { mode: 'camera', assetId: null } });
  assert.equal((await f.looks()).lineVoice, 'waiting');
});

test('his own recording would keep its old sound: a camera or avatar clip, or an uploaded narration, is refused before any write', async () => {
  const cases = [
    ['camera clip', () => setup({ presenter: { mode: 'camera', assetId: 'ast_face1' } })],
    ['avatar clip', () => setup({ presenter: { mode: 'avatar', assetId: 'ast_avatar1' } })],
    ['uploaded narration', () => { const f = setup(); addNarrationUpload(f.db, f.item.id); return f; }],
  ];
  for (const [name, make] of cases) {
    const f = make();
    assert.equal((await f.looks()).lineVoice, 'own', name);
    const state = approvalState(f.db, f.item.id);
    const r = await f.edit('s3', WORDS);
    assert.equal(r.status, 409, name);
    assert.equal(r.body.error.message, RECORDING, name);
    assert.equal(approvalState(f.db, f.item.id), state, `${name}: nothing written`);
  }
});

test('custom caption texts would keep the old words on screen: refused like the editor, nothing written', async () => {
  const f = setup({ mutate: (p) => ({ ...p, editSettings: { captions: { cues: [{ start: 0, end: 1, text: 'Old words' }] } } }) });
  const state = approvalState(f.db, f.item.id);
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 409);
  assert.match(r.body.error.message, /^Reset custom caption timings before changing the words of a line/);
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('words must hold a letter or a digit and no control or direction characters; the joiners Hindi needs stay allowed', async () => {
  const f = setup();
  const state = approvalState(f.db, f.item.id);
  const bad = ['!!! ... ???', '   ---   ', 'fine words\u0000 here', 'fine\u0007 words', 'fine \u202Ewords here', 'fine \u2066words\u2069 here', 'fine\u200E words here', 'fine\u061C words'];
  for (const words of bad) {
    const r = await f.edit('s3', words);
    assert.equal(r.status, 422, JSON.stringify(words));
    assert.equal(approvalState(f.db, f.item.id), state);
  }
  const hindi = '\u0915\u094D\u200D\u0937 aur \u0915\u094D\u200C\u0937 words';
  const r = await f.edit('s3', hindi);
  assert.equal(r.status, 200);
  assert.equal(currentVersion(f.db, f.item.id).package.scenes[2].narration, hindi);
  assert.equal((await f.edit('s3', '12 34')).status, 200, 'digits are words too');
});

test('a cancelled video is refused', async () => {
  const f = setup();
  f.db.run("UPDATE content_items SET state = 'cancelled' WHERE id = ?", f.item.id);
  const state = approvalState(f.db, f.item.id);
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'cancelled');
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('a write that fails halfway (the render cannot be queued) loses nothing: the OK, the post and the versions stay', async () => {
  const f = setup();
  approveAndSchedule(f);
  const state = approvalState(f.db, f.item.id);
  f.db.run("CREATE TRIGGER no_more_jobs BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'queue is down'); END");
  const r = await f.edit('s3', WORDS, { confirm: true, confirmPosts: true });
  assert.ok(r.status >= 400);
  f.db.run('DROP TRIGGER no_more_jobs');
  assert.equal(approvalState(f.db, f.item.id), state);
  assert.equal(jobs(f), 0);
});

test('a script with pop-ups and a stored voice still names what was dropped', async () => {
  const f = setup({ mutate: (p) => voice('zonos')(withScene('s3', { beats: [{ word: 'workflow', text: 'Workflow', kind: 'keyword' }] })(p)) });
  const r = await f.edit('s3', 'An agent decides each step by itself.');
  assert.deepEqual(r.body.data.dropped, ['Workflow']);
});
