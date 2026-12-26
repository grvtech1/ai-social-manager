// UI3 "Before the voice is made", point 5: when a step of an AI voice video stopped, Make says which one and why in our own words, what it means for
// the video, and the one button that goes on. A reason the app does not know is "It stopped" with the list of jobs, never a guess and never the
// server's own sentence. The voice is made again from the same page: the voice row opens the panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startSteps, stopOf } from '../public/v5/features/make/start.model.js';
import { startView } from '../public/v5/features/make/start.view.js';
import { voiceView } from '../public/v5/features/make/voice.view.js';
import { createStart } from '../public/v5/features/make/start.flow.js';
import { createVoiceWords } from '../public/v5/features/make/voice-words.actions.js';
import { fromPending } from '../public/v5/features/make/voice-words.model.js';
import { START as S } from '../public/v5/strings/en.make-start.js';

const ID = 'cnt_stoppedfixture1';
const NAMES = ['script', 'voice', 'storyboard', 'ai_clips', 'render', 'review'];
/** steps('done', 'failed') or steps('done', ['failed', 'why']). */
const steps = (...states) => ({ started: true, steps: NAMES.map((id, i) => { const [status, error = null] = [states[i] ?? 'pending'].flat(); return { id, label: 'x', status, error }; }) });
const voice = (id, ready = true) => ({ id, label: 'x', ownVoice: true, ready, missing: [], estimate: { minutes: 10 } });
const ENGINES = [voice('kokoro'), voice('zonos'), voice('voxcpm2')];
const QUOTA = "Kaggle account someone has nearly used this week's free GPU";
const run = (over = {}) => ({ id: 'vr_1', status: 'failed', error: null, cancellable: false, needsWords: [], ...over });
const answer = (status, voiceRun = null) => ({ engines: ENGINES, elevenlabsCredits: null, humanOnly: false, status, voiceRun });
const DETAIL = { item: { id: ID, state: 'scripted' }, version: { id: 'ver_1', package: {} } };
const tookBack = (kind) => ({ ...DETAIL, version: { id: 'ver_2', package: { storyboard: { approvedAt: null, waiting: { kind, runId: 'vr_1', failed: true } } } } });
const MAKE = { id: ID, canWrite: true, voice: { assetId: null }, lines: [] };
const text = (m) => String(m).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const panel = (options, detail = DETAIL) => String(startView({ open: 'voice', loading: false, error: false, data: { options, detail, animated: null }, picked: '', stopping: false, stopError: false, ask: { asking: null, busy: false, said: '', bad: false } }, MAKE));

// ---------- the rules ----------
test('nothing stopped: no note, also while a step moves, while the plan waits for his OK, and when the video is made', () => {
  assert.equal(stopOf(answer({ started: false, steps: [] }), DETAIL), null);
  assert.equal(stopOf(answer(steps('done', 'done', 'needs-review', 'skipped')), DETAIL), null);
  assert.equal(stopOf(answer(steps('done', 'failed', 'running', 'skipped')), DETAIL), null, 'the plan is made again: something moves');
  assert.equal(stopOf(answer(steps('done', 'done', 'done', 'failed', 'done', 'needs-review')), DETAIL), null, 'a clip that failed later does not hold a made video');
});

test('the reasons the app knows, each told in our words: words, the Kaggle week, no sign-in, no free computer, too long, he stopped it', () => {
  const why = (voiceRun, status = steps('done', ['failed', `Poori AI video: voice failed — ${voiceRun.error}`])) => stopOf(answer(status, voiceRun), DETAIL);
  assert.equal(why(run({ needsWords: [{ key: 'a' }, { key: 'b' }] })).code, 'words');
  assert.match(why(run({ needsWords: [{ key: 'a' }, { key: 'b' }] })).why, /2 words/);
  assert.match(why(run({ needsWords: [{ key: 'a' }] })).why, /1 word /);
  assert.equal(why(run({ error: QUOTA })).code, 'quota');
  assert.equal(why(run({ error: 'No saved Kaggle token belongs to someone (Setup → Secrets)' })).code, 'signIn');
  assert.equal(why(run({ error: 'Kaggle refused the request (GetKernel: 401)' })).code, 'signIn');
  assert.equal(why(run({ error: 'GPU busy — no free Kaggle GPU found after 5 tries (try again later)' })).code, 'busy');
  assert.equal(why(run({ error: 'Kaggle took longer than 60 minutes' })).code, 'slow');
  assert.equal(why(run({ status: 'cancelled' }), steps('done', 'cancelled')).code, 'you');
});

test('a reason the app does not know is "It stopped" with the list of jobs; the server\'s own words are never shown', () => {
  for (const error of [null, '', 'EPERM: open C:/x/y.wav', 'Poori AI video: voice failed — zonos exited 3', 'constructor']) {
    const stop = stopOf(answer(steps('done', ['failed', error]), run({ error })), DETAIL);
    assert.deepEqual([stop.code, stop.why, stop.log], ['other', S.stopped.why.other, true]);
    const html = panel(answer(steps('done', ['failed', error]), run({ error })));
    assert.match(html, /href="#\/settings\/operations\?field=jobs"/);
    assert.doesNotMatch(html, /EPERM|Poori|zonos exited|y\.wav/);
  }
  assert.equal(stopOf(answer(steps('done', ['failed', QUOTA]), run({ error: QUOTA })), DETAIL).log, false, 'a known reason needs no list of jobs');
});

test('the sentences it recognises are the ones the app writes (a changed sentence turns this red)', () => {
  const file = (name) => readFileSync(new URL(`../src/cloud/${name}`, import.meta.url), 'utf8');
  for (const [name, words] of [
    ['voice-runs.js', "nearly used this week's free GPU"], ['ai-clips.js', "nearly used this week's free GPU"], ['voice-runs.js', 'No saved Kaggle token belongs to'],
    ['voice-runs.js', 'No Kaggle token is saved'], ['ai-clips.js', 'No Kaggle token is saved'], ['kaggle.js', 'No Kaggle API token is saved'], ['kaggle.js', 'Kaggle refused the request'],
    ['kaggle.js', 'token is not active'], ['voice-runs.js', 'no free Kaggle GPU found'], ['ai-clips.js', 'Kaggle did not start the run within'], ['ai-clips.js', 'Kaggle took longer than'],
  ]) {
    assert.ok(file(name).includes(words), `${name} no longer says: ${words}`);
    const error = `x ${words} 3 y`;
    assert.notEqual(stopOf(answer(steps('done', ['failed', error]), run({ error })), DETAIL).code, 'other', words);
  }
  assert.ok(readFileSync(new URL('../src/content/approval-step.js', import.meta.url), 'utf8').includes('no eligible illustrative shot'));
});

test('the one way on: words here, the voice here, the plan on its page, the video on Check; an OK that was taken back goes to the plan', () => {
  const go = (options, detail = DETAIL) => stopOf(options, detail).go;
  const failed = answer(steps('done', ['failed', 'x']), run({ error: 'x' }));
  assert.equal(go(failed), 'again');
  assert.equal(go(failed, tookBack('voice')), 'plan');
  assert.equal(go(answer(steps('done', 'failed'), run({ needsWords: [{ key: 'a' }] })), tookBack('voice')), 'words', 'words first: another OK would stop at them again');
  assert.equal(go(answer(steps('done', 'done', ['failed', 'x'], 'skipped'))), 'plan');
  assert.equal(go(answer(steps('done', 'done', 'needs-review', ['failed', 'x'])), tookBack('clips')), 'plan');
  assert.equal(go(answer(steps('done', 'done', 'done', 'skipped', ['failed', 'x']))), 'check');
  assert.equal(go(answer(steps('done', 'done', 'done', ['needs-review', 'AI clips selected, but the storyboard has no eligible illustrative shot. Choose…']))), 'again', 'no picture can be a clip: without this the video waits for ever');
  assert.equal(stopOf(answer(steps('done', 'done', 'needs-review', ['failed', 'x'])), DETAIL), null, 'a clip run made by hand: the plan just waits for his OK');
});

test('the Kaggle reasons name a voice made on this laptop only when there is one', () => {
  const quota = (engines) => stopOf({ ...answer(steps('done', ['failed', QUOTA]), run({ error: QUOTA })), engines }, DETAIL).means;
  assert.match(quota(ENGINES), /made on this laptop/);
  assert.doesNotMatch(quota([voice('voxcpm2')]), /made on this laptop/);
});

// ---------- what is drawn ----------
test('the note stands first in the panel, with one main button; a start from here is the main one only when that is the way on', () => {
  const mains = (html) => [...html.matchAll(/class="btn y"[^>]*(?:data-start="([^"]+)"|href="([^"]+)")/g)].map((m) => m[1] ?? m[2]);
  const words = panel(answer(steps('done', 'failed'), run({ needsWords: [{ key: 'a' }] })));
  assert.deepEqual(mains(words), ['words']);
  const again = panel(answer(steps('done', ['failed', 'x']), run({ error: 'x' })));
  assert.deepEqual(mains(again), ['ask']);
  assert.ok(again.indexOf('ms-stopped') < again.indexOf('ms-voices'), 'what stopped is read before the choice');
  assert.deepEqual(mains(panel(answer(steps('done', 'done', ['failed', 'x'], 'skipped')))), [`#/plan/${ID}`]);
  assert.deepEqual(mains(panel(answer(steps('done', 'done', 'done', 'skipped', ['failed', 'x'])))), [`#/review/${ID}`]);
  assert.match(panel(answer(steps('done', ['failed', QUOTA]), run({ error: QUOTA }))), /The voice was not made/);
  assert.equal(startSteps(answer(steps('done', 'failed'))).note, 'failed');
});

test('no sentence of this panel sends him to the older app', () => {
  const all = [];
  const walk = (v) => { if (typeof v === 'string') all.push(v); else Object.values(v).forEach(walk); };
  walk(S);
  for (const line of all) assert.doesNotMatch(line, /older app/i);
  const animated = String(startView({ open: 'animated', loading: false, error: false, data: { options: null, detail: { ...DETAIL, version: { package: { presenter: { mode: 'animated' } } } }, animated: { configured: true } }, picked: '', ask: { asking: null, said: '' } }, MAKE));
  assert.match(animated, /data-start="voice"/, 'a video without a voice: the button for the AI voice is there');
});

// ---------- the voice row ----------
test('the voice row: no voice yet, or an older one, has the button that opens the AI voice panel; from a phone there is none', () => {
  const row = (voiceState, canWrite = true) => String(voiceView({ id: ID, canWrite, lines: [], voice: voiceState }, {}));
  const none = row({ assetId: null, matches: null });
  assert.match(none, /<button type="button" class="btn sm" data-start="aivoice">Make the voice<\/button>/);
  const old = row({ assetId: 'ast_1', matches: false });
  assert.match(old, /data-start="aivoice">Make the voice again</);
  assert.doesNotMatch(`${none}${old}`, /older app/);
  assert.doesNotMatch(row({ assetId: null, matches: null }, false), /<button/);
  assert.doesNotMatch(row({ assetId: 'ast_1', matches: true }), /<button/);
});

function flow({ options = answer(steps('done', ['failed', 'x']), run({ error: 'x' })) } = {}) {
  const log = { calls: [], focus: [], words: 0 };
  const call = async (method, path) => { log.calls.push(`${method} ${path}`); return path.endsWith('/full-ai') ? options : DETAIL; };
  const start = createStart({ id: ID, call, reload: async () => {}, onChange: (f) => { if (f) log.focus.push(f); }, showWords: () => { log.words += 1; }, timers: { setTimeout: () => 1, clearTimeout: () => {} } });
  return { start, log, settle: async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); } };
}

test('its button opens the panel and brings the focus there; a second press never closes it; the words button shows the list', async () => {
  const { start, log, settle } = flow();
  start.act('aivoice');
  assert.deepEqual([start.state().open, log.focus.at(-1)], ['voice', 'panel']);
  await settle();
  start.act('aivoice');
  assert.equal(start.state().open, 'voice', 'it stays open');
  assert.equal(log.calls.length, 2, 'and is not read again');
  start.act('words');
  assert.equal(log.words, 1);
});

test('after the words are saved the open panel is read again, so an old stop does not stay; a closed one reads nothing', async () => {
  const { start, log, settle } = flow();
  await start.refresh();
  assert.equal(log.calls.length, 0);
  start.act('voice');
  await settle();
  await start.refresh();
  assert.equal(log.calls.length, 4);
});

test('"Write the words": the list comes back after Not now, also when the voice stopped while the page was open', async () => {
  const pending = { stopped: true, words: [{ key: 'agentic', word: 'agentic', times: 1, firstLine: 1 }], twoReadings: [] };
  const box = { focused: 0, focus() { this.focused += 1; } };
  let reads = 0;
  const ctx = { id: ID, ui: { vw: null }, set(patch) { this.ui = { ...this.ui, ...patch }; }, alive: () => true, draw() {}, $: (sel) => (sel === '[data-vw]' ? box : null), calls: { voiceWords: async () => { reads += 1; return pending; } } };
  const words = createVoiceWords(ctx);
  await words.show();
  assert.deepEqual([ctx.ui.vw.stopped, reads, box.focused], [true, 1, 1]);
  words.dismiss();
  assert.equal(ctx.ui.vw.hidden, true);
  await words.show();
  assert.deepEqual([ctx.ui.vw.hidden, reads, box.focused], [false, 1, 2], 'known already: only shown again');
  assert.equal(fromPending(pending).hidden, false);
});
