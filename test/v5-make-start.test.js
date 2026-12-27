// UI3 step 5b (parity gap): begin an AI voice video or an animated video from Make. The free voice is chosen at first; a paid one says its
// credits before the click and again in the question; nothing starts without the question; the routes and bodies are the older look's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_ENGINES } from '../src/media/voice-engines.js';
import { animatedStop, chosenVoice, startSteps, startStop, voiceChoices, voiceQuestion, voiceStop } from '../public/v5/features/make/start.model.js';
import { startView } from '../public/v5/features/make/start.view.js';
import { createStart, POLL_MS } from '../public/v5/features/make/start.flow.js';
import { START as S } from '../public/v5/strings/en.make-start.js';

const ID = 'cnt_startfixture1';
const engine = (id, over = {}) => ({ id, label: VOICE_ENGINES[id].label, ownVoice: VOICE_ENGINES[id].ownVoice, ready: true, missing: [], estimate: { chars: 640, minutes: VOICE_ENGINES[id].timeEstimateMinutes, ...(id === 'elevenlabs' ? { credits: 1640 } : {}) }, ...over });
const OPTIONS = { engines: Object.keys(VOICE_ENGINES).map((id) => engine(id)), elevenlabsCredits: { left: 12000, limit: 30000 }, humanOnly: false, status: { started: false, steps: [] }, voiceRun: null };
const steps = (...states) => ({ started: true, steps: ['script', 'voice', 'storyboard', 'ai_clips', 'render', 'review'].map((id, i) => ({ id, label: 'x', status: states[i] ?? 'pending', error: null })) });
const DETAIL = { item: { id: ID, state: 'scripted' }, version: { id: 'ver_1', package: { presenter: { mode: 'animated' } } }, next: { who: 'you' } };
const MAKE = { id: ID, canWrite: true, voice: { assetId: 'ast_1' } };
const text = (m) => String(m).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ---------- the rules ----------
test('the free voice that needs nothing is chosen at first; a paid voice is never chosen by itself', () => {
  assert.equal(chosenVoice(voiceChoices(OPTIONS)).id, 'kokoro');
  assert.equal(chosenVoice(voiceChoices(OPTIONS), 'elevenlabs').id, 'elevenlabs', 'only when he picks it');
  const onlyPaid = voiceChoices({ engines: [engine('elevenlabs'), engine('kokoro', { ready: false })] });
  assert.equal(chosenVoice(onlyPaid), null);
});

test('voices: every engine of the server has words here, ready ones first, paid last of them, and no engine name of the server leaks', () => {
  const all = voiceChoices(OPTIONS);
  assert.deepEqual(all.map((v) => v.id).sort(), Object.keys(VOICE_ENGINES).sort());
  assert.equal(all.at(-1).id, 'elevenlabs');
  for (const v of all) assert.doesNotMatch(`${v.name} ${v.note}`, /kokoro|zonos|voxcpm|indicf5|\{/i);
  const some = voiceChoices({ engines: [engine('zonos', { ready: false }), engine('voxcpm2', { ready: false }), engine('elevenlabs', { ready: false }), engine('kokoro'), { id: 'newone', ready: true }] });
  assert.deepEqual(some.map((v) => [v.id, v.ready]), [['kokoro', true], ['zonos', false], ['voxcpm2', false]], 'a paid voice that is not set up is not offered, an unknown one neither');
  assert.match(some[2].fix, /Kaggle sign-in in Settings/);
});

test('a paid voice names its credits on the choice, in the question and on the button; a free one never talks about money', () => {
  const paid = voiceChoices(OPTIONS).find((v) => v.paid);
  assert.match(paid.note, /Paid\. About 1,640 credits/);
  const q = voiceQuestion(paid, OPTIONS);
  assert.match(q.title, /1,640 paid ElevenLabs credits/);
  assert.match(q.lines[0], /12,000 credits left/);
  assert.equal(q.yes, S.voice.yesPaid);
  assert.equal(voiceQuestion(paid, { ...OPTIONS, elevenlabsCredits: null }).lines[0], S.voice.leftUnknown);
  const free = voiceQuestion(chosenVoice(voiceChoices(OPTIONS)), OPTIONS);
  assert.doesNotMatch(JSON.stringify(free), /credit|paid/i);
  assert.match(free.lines.join(' '), /picture plan waits for your OK/, 'he knows about the picture plan before he starts');
});

test('a paid voice that needs more credits than he has cannot be started', () => {
  const paid = voiceChoices(OPTIONS).find((v) => v.paid);
  assert.equal(voiceStop(paid, OPTIONS), '');
  assert.match(voiceStop(paid, { ...OPTIONS, elevenlabsCredits: { left: 100 } }), /needs about 1,640 credits and you have 100/);
});

test('not while the video is approved, posted, being worked on or without a script, and never from the phone', () => {
  const code = (over, extra = {}) => startStop({ detail: { ...DETAIL, ...over }, ...extra }).code;
  assert.equal(code({}), '');
  for (const state of ['approved', 'scheduled']) assert.equal(code({ item: { state } }), 'approved');
  for (const state of ['uploading', 'published']) assert.equal(code({ item: { state } }), 'posted');
  assert.equal(code({ item: { state: 'cancelled' } }), 'cancelled');
  assert.equal(code({ item: { state: 'rejected' } }), '', 'a rejected one may be made again');
  assert.equal(code({ working: true }), 'busy', 'also while the worker is paused and the next step names him');
  assert.equal(code({ working: false, next: { who: 'app' } }), '', 'only a shot of this screen is being made: it never changes the video, and the server takes the start');
  assert.equal(code({ version: null }), 'noScript');
  assert.equal(code({}, { canWrite: false }), 'phone');
});

test('the animated video: set up, written for it, with a voice, and in a state the server takes', () => {
  const ok = { animated: { configured: true }, detail: DETAIL, hasVoice: true };
  assert.equal(animatedStop(ok), '');
  assert.equal(animatedStop({ ...ok, animated: { configured: false } }), S.animated.notSetUp);
  assert.equal(animatedStop({ ...ok, detail: { ...DETAIL, version: { package: { presenter: { mode: 'photo' } } } } }), S.animated.notPlanned);
  assert.equal(animatedStop({ ...ok, hasVoice: false }), S.animated.noVoice);
  assert.notEqual(animatedStop({ ...ok, detail: { ...DETAIL, item: { state: 'rendered' } } }), '');
});

test('the steps: skipped ones are left out, the plan that waits for him is said, a finished voice cannot be stopped', () => {
  assert.equal(startSteps(OPTIONS), null);
  const s = startSteps({ status: steps('done', 'running', 'pending', 'skipped'), voiceRun: { id: 'run_1', cancellable: true } });
  assert.deepEqual(s.rows.map((r) => r.id), ['voice', 'storyboard', 'render', 'review']);
  assert.equal(s.moving, true);
  assert.equal(s.run, 'run_1');
  const waits = startSteps({ status: steps('done', 'done', 'needs-review', 'skipped'), voiceRun: { id: 'run_1', cancellable: false } });
  assert.deepEqual([waits.moving, waits.note, waits.run], [false, 'plan', null]);
  assert.equal(startSteps({ status: steps('done', 'failed') }).note, 'failed');
});

test('a finished reel has no start, whatever else is true of the video, and the approved one is not sent to Check for nothing', () => {
  const code = (over) => startStop({ detail: { ...DETAIL, keepsFinishedReel: true, ...over } }).code;
  assert.equal(code({}), 'finished');
  assert.equal(code({ finishedVideo: false, working: true, next: { who: 'app' } }), 'finished', 'its caption was edited: the copy job still waits');
  assert.equal(code({ item: { state: 'approved' } }), 'finished');
});

test('the question says where his voice goes, and what happens to the OK and the posts that wait', () => {
  const lines = (id, detail = DETAIL) => voiceQuestion(voiceChoices(OPTIONS).find((v) => v.id === id), OPTIONS, detail).lines.join(' ');
  for (const id of ['voxcpm2', 'indicf5']) assert.match(lines(id), new RegExp(`About ${VOICE_ENGINES[id].timeEstimateMinutes} min of your Kaggle hours\\. Your voice sample and script go to Kaggle\\.`));
  assert.doesNotMatch(lines('kokoro'), /Kaggle/);
  const failed = { ...DETAIL, item: { id: ID, state: 'failed', approved_version_id: 'ver_1' } };
  assert.match(lines('kokoro', failed), /OK is taken back and posts that are waiting are cancelled/);
  assert.doesNotMatch(lines('kokoro'), /OK is taken back/);
});

// ---------- the flow ----------
function screen({ options = OPTIONS, detail = DETAIL, animated = { configured: true }, fail = {} } = {}) {
  const log = { calls: [], focus: [], reloads: 0, timers: [] };
  const now = { options, detail, animated };
  const call = async (method, path, body) => {
    log.calls.push([method, path, body]);
    if (fail[`${method} ${path}`]) throw fail[`${method} ${path}`];
    if (method === 'POST') return {};
    return path.endsWith('/full-ai') ? now.options : path.endsWith('/animated/status') ? now.animated : now.detail;
  };
  const timers = { setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return log.timers.length; }, clearTimeout: (n) => { if (n) log.timers[n - 1] = null; } };
  const flow = createStart({ id: ID, call, reload: async () => { log.reloads += 1; }, onChange: (f) => { if (f) log.focus.push(f); }, timers });
  const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  return { flow, log, now, settle, posts: () => log.calls.filter(([m]) => m === 'POST'), html: (state = MAKE) => String(startView(flow.state(), state)) };
}

test('nothing is read until he opens a way; opening reads only what that way needs; pressing again closes it', async () => {
  const s = screen();
  assert.equal(s.log.calls.length, 0);
  assert.doesNotMatch(s.html(), /type="radio"/);
  s.flow.act('voice');
  assert.ok(s.html().includes(S.loading));
  await s.settle();
  assert.deepEqual(s.log.calls.map(([, p]) => p), [`/api/content/${ID}`, `/api/content/${ID}/full-ai`]);
  assert.match(s.html(), /value="kokoro"[^>]* checked/);
  s.flow.act('voice');
  assert.equal(s.flow.state().open, '');
  s.flow.act('animated');
  await s.settle();
  assert.deepEqual(s.log.calls.slice(2).map(([, p]) => p), [`/api/content/${ID}`, '/api/presenter/animated/status']);
});

test('the AI voice video: the question first, the safe answer sends nothing, Start sends the older look\'s body once', async () => {
  const s = screen();
  s.flow.act('voice');
  await s.settle();
  s.flow.act('ask');
  assert.equal(s.log.focus.at(-1), 'safe');
  const q = s.html();
  assert.ok(q.indexOf('data-startask="no"') < q.indexOf('data-startask="go"'), 'the safe button first');
  assert.match(q, /class="confirm ms-ask"/);
  s.flow.answer('no');
  assert.deepEqual([s.posts().length, s.log.focus.at(-1)], [0, 'opener']);
  s.flow.act('ask');
  s.now.options = { ...OPTIONS, status: steps('done', 'pending', 'queued', 'skipped') };
  s.now.detail = { ...DETAIL, working: true, next: { who: 'app' } };
  s.flow.answer('go');
  s.flow.answer('go');
  await s.settle();
  assert.deepEqual(s.posts(), [['POST', `/api/content/${ID}/full-ai`, { voice: { engine: 'kokoro' }, aiClips: { engine: null } }]]);
  assert.equal(s.log.reloads, 1, 'the Make screen is read again: the video has a new version');
  assert.ok(text(s.html()).includes(S.voice.done));
  assert.ok(s.html().includes(S.steps.title), 'and they are');
  assert.match(s.html(), /data-start="ask" aria-disabled="true"/, 'no second start on top of it');
  assert.equal(s.log.focus.at(-1), 'status');
});

test('a paid voice: the cost stands on the choice before the click, and the voice he was asked about is the one sent', async () => {
  const s = screen();
  s.flow.act('voice');
  await s.settle();
  assert.match(text(s.html()), /Paid\. About 1,640 credits/);
  s.flow.pick('elevenlabs');
  s.flow.act('ask');
  assert.match(text(s.html()), /Use about 1,640 paid ElevenLabs credits\?/);
  s.flow.pick('kokoro'); // the choice is locked while the question is open
  s.flow.answer('go');
  await s.settle();
  assert.equal(s.posts()[0][2].voice.engine, 'elevenlabs');
});

test('too few credits: the button is off and even a press asks nothing', async () => {
  const s = screen({ options: { ...OPTIONS, elevenlabsCredits: { left: 3 } } });
  s.flow.act('voice');
  await s.settle();
  s.flow.pick('elevenlabs');
  assert.match(s.html(), /data-start="ask" aria-disabled="true" aria-describedby="ms-shut"/);
  s.flow.act('ask');
  assert.equal(s.flow.state().ask.asking, null);
});

test('a refusal is told in the server\'s words, a lost answer never says it failed, and a failed look says nothing was started', async () => {
  const path = `POST /api/content/${ID}/full-ai`;
  const run = async (err) => { const s = screen({ fail: { [path]: err } }); s.flow.act('voice'); await s.settle(); s.flow.act('ask'); s.flow.answer('go'); await s.settle(); return s.flow.state().ask; };
  const no = await run(Object.assign(new Error('This video is approved'), { status: 409, code: 'conflict' }));
  assert.deepEqual([no.said, no.bad], ['Not started: This video is approved', true]);
  assert.equal((await run(Object.assign(new Error('x'), { status: 0, code: 'offline' }))).said, S.lost);
  const s = screen({ fail: { [`GET /api/content/${ID}/full-ai`]: new Error('x') } });
  s.flow.act('voice');
  await s.settle();
  assert.ok(s.html().includes(S.loadFailed));
  assert.match(s.html(), /data-start="retry"/);
});

test('while a step is moving it looks again every 15 s and stops when nothing moves, when he closes it, or when he leaves', async () => {
  const s = screen({ options: { ...OPTIONS, status: steps('done', 'running'), voiceRun: { id: 'run_1', cancellable: true } } });
  s.flow.act('voice');
  await s.settle();
  const wait = s.log.timers.at(-1);
  assert.equal(wait.ms, POLL_MS);
  assert.match(s.html(), /data-start="ask" aria-disabled="true"/, 'no second start while it moves');
  s.now.options = { ...OPTIONS, status: steps('done', 'done', 'needs-review', 'skipped') };
  wait.fn();
  await s.settle();
  assert.ok(text(s.html()).includes('The picture plan waits for your OK.'));
  assert.match(String(s.html()), /href="#\/plan\/[^"]+"[^>]*>See the picture plan</);
  assert.equal(s.log.timers.filter(Boolean).filter((x) => x !== wait).length, 0, 'nothing moves: no next look');
  s.flow.dispose();
});

test('finished steps never open the way past a job that is at work: no choice, no question, a paid voice neither', async () => {
  for (const status of [steps('done', 'done', 'done', 'skipped', 'done', 'done'), steps('done', 'failed'), steps('done', 'done', 'needs-review', 'skipped')]) {
    for (const busy of [{ working: true, next: { who: 'app' } }, { working: true }]) {
      const s = screen({ options: { ...OPTIONS, status }, detail: { ...DETAIL, ...busy } });
      s.flow.act('voice');
      await s.settle();
      assert.ok(text(s.html()).includes(S.busy));
      assert.doesNotMatch(s.html(), /type="radio"|data-start="ask"/);
      s.flow.pick('elevenlabs');
      s.flow.act('ask');
      assert.equal(s.flow.state().ask.asking, null);
    }
  }
});

test('while other work holds the start it looks again at the same pace, and the button comes back by itself; closing the panel stops it', async () => {
  for (const way of ['voice', 'animated']) {
    const s = screen({ detail: { ...DETAIL, working: true } });
    s.flow.act(way);
    await s.settle();
    assert.ok(text(s.html()).includes(S.busy));
    const wait = s.log.timers.at(-1);
    assert.equal(wait?.ms, POLL_MS, way);
    s.now.detail = DETAIL;
    wait.fn();
    await s.settle();
    assert.match(s.html(), /<button type="button" class="btn y" data-start="ask">/, 'on again');
    assert.equal(s.log.timers.filter(Boolean).filter((x) => x !== wait).length, 0, 'nothing to wait for: no next look');
    const left = screen({ detail: { ...DETAIL, working: true } });
    left.flow.act(way);
    await left.settle();
    left.flow.act(way);
    assert.equal(left.log.timers.filter(Boolean).length, 0, 'closed');
  }
});

test('a finished reel: both ways say so before any question, with the button off and the way to a new script', async () => {
  for (const way of ['voice', 'animated']) {
    const s = screen({ detail: { ...DETAIL, keepsFinishedReel: true, next: { who: 'app' } } });
    s.flow.act(way);
    await s.settle();
    assert.match(text(s.html()), /finished video.*Write a new script.*makes a new version/);
    assert.match(s.html(), /data-start="ask" aria-disabled="true" aria-describedby="ms-shut"/);
    assert.match(s.html(), new RegExp(`href="#/script/${ID}"`));
    assert.doesNotMatch(s.html(), /type="radio"/);
    s.flow.act('ask');
    assert.equal(s.flow.state().ask.asking, null);
  }
});

test('started, but the steps could not be read: it does not point at steps that are not there', async () => {
  const fail = {};
  const s = screen({ fail });
  s.flow.act('voice');
  await s.settle();
  s.flow.act('ask');
  fail[`GET /api/content/${ID}/full-ai`] = new Error('x');
  s.flow.answer('go');
  await s.settle();
  assert.deepEqual([s.posts().length, s.flow.state().ask.said], [1, S.noRefresh]);
});

test('Stop the voice: one cancel request, then the steps are read again', async () => {
  const s = screen({ options: { ...OPTIONS, status: steps('done', 'running'), voiceRun: { id: 'run_1', cancellable: true } }, detail: { ...DETAIL, working: true, next: { who: 'app' } } });
  s.flow.act('voice');
  await s.settle();
  assert.match(s.html(), /data-start="stop"/, 'the app is at work on this very video: its steps are shown, not "wait"');
  s.flow.act('stop');
  s.flow.act('stop');
  await s.settle();
  assert.deepEqual(s.posts(), [['POST', '/api/voice-runs/run_1/cancel', undefined]]);
});

test('the animated video: asks, then sends an empty body to its own route; a video that cannot have it shows why and no button', async () => {
  const s = screen();
  s.flow.act('animated');
  await s.settle();
  s.flow.act('ask');
  s.flow.answer('go');
  await s.settle();
  assert.deepEqual(s.posts(), [['POST', `/api/content/${ID}/animated-render`, {}]]);
  const other = screen({ detail: { ...DETAIL, version: { package: { presenter: { mode: 'none' } } } } });
  other.flow.act('animated');
  await other.settle();
  assert.match(other.html(), /href="#\/settings\/brand\?field=presenter\.defaultMode"/);
  assert.doesNotMatch(other.html(), /data-start="ask"/);
});

test('an approved video has no start, and the way to Check; on the phone both ways are off with the reason', async () => {
  const s = screen({ detail: { ...DETAIL, item: { state: 'approved' } } });
  s.flow.act('voice');
  await s.settle();
  assert.match(s.html(), new RegExp(`href="#/review/${ID}"`));
  assert.doesNotMatch(s.html(), /type="radio"|data-start="ask"/);
  const shut = String(startView(screen().flow.state(), MAKE));
  assert.doesNotMatch(shut, /<details class="mk-startbox" open>/);
  assert.match(String(startView({ ...screen().flow.state(), unfolded: true }, MAKE)), /<details class="mk-startbox" open>/, 'he opened it: closing a way inside it does not shut it under his focus');
  const phone = String(startView(screen().flow.state(), { ...MAKE, canWrite: false }));
  assert.equal([...phone.matchAll(/data-start="(?:voice|animated)"[^>]* disabled/g)].length, 2);
  assert.match(text(phone), /laptop/);
});

test('human-only rules are said before he starts', async () => {
  const s = screen({ options: { ...OPTIONS, humanOnly: true } });
  s.flow.act('voice');
  await s.settle();
  assert.match(text(s.html()), /allow only human voices/);
});
