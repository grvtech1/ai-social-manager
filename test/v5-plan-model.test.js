// UI3 step 11 (B1): the picture plan screen's model. Every state of the plan, the words of the button and the question before
// approving, seconds ("about" until measured), flags and the check of scene 1 in plain words, and what an approve answer means.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf, planError, approveOutcome, approveError, startLine, clock, STATES } from '../public/v5/features/plan/plan.model.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { plainProblems } from './v5-strings-scan.js';

const MADE = '2026-12-25T10:00:00.000Z';
const point = (n, o = {}) => ({ n, sceneId: `s${n}`, role: 'explanation', narration: `Line ${n} is said here.`, kind: 'face', show: 'face', storyboard: { kind: 'face', by: 'rules', why: 'Your face.', notes: [], changed: false }, page: null, motion: null, start: (n - 1) * 4, seconds: 4, approx: true, flags: [], ...o });
const checks = [['hook.length', 'pass'], ['hook.formula', 'pass'], ['hook.opener_style', 'warn'], ['hook.early_value', 'pass']].map(([id, status]) => ({ id, status }));
const answer = (o = {}) => ({
  versionId: 'ver_1',
  storyboard: { madeAt: MADE, by: 'rules', approvedAt: null, outdated: false },
  points: [1, 2, 3, 4].map((n) => point(n)),
  splitOrder: { now: 'faceTop', own: false, presenter: 'none' },
  plan: { approved: false, outdated: false, totalSeconds: 16, approx: true, opening: { sceneId: 's1', checks, notes: [] }, afterApprove: { renders: true, aiClips: null, waitsFor: null } },
  video: { locked: null, working: false, finished: false },
  canWrite: true,
  job: null,
  ...o,
});
const page = (looked) => ({ assetId: 'ast_1', url: '/media/p.png', name: 'page.png', privacyChecked: looked, capturedAt: MADE, marks: [], stamps: [], typing: null, click: null });
const withPlan = (patch) => answer({ plan: { ...answer().plan, ...patch } });

test('the states of the plan: none, making, failed, ready, changed, look, approved, working, locked, finished', () => {
  const none = planOf(answer({ storyboard: null, points: [point(1)], job: null }));
  assert.deepEqual([none.state, none.button.label, none.button.on, none.summary, none.first], ['none', 'Make the plan', true, '', null]);
  const making = planOf(answer({ job: { id: 'j', status: 'running', error: null, result: null, at: MADE } }));
  assert.deepEqual([making.state, making.button.label, making.button.on], ['making', 'Making the plan...', false]);
  assert.equal(planOf(answer({ job: { id: 'j', status: 'queued', error: null, result: null, at: MADE } })).state, 'making');
  const failed = planOf(answer({ storyboard: null, job: { id: 'j', status: 'failed', error: 'The AI did not answer.', result: null, at: MADE } }));
  assert.deepEqual([failed.state, failed.button.label, failed.button.on, failed.note], ['failed', 'Make the plan again', true, 'The AI did not answer.']);
  const later = planOf(answer({ job: { id: 'j', status: 'failed', error: 'Not now.', result: null, at: '2026-12-25T11:00:00.000Z' } }));
  assert.deepEqual([later.state, later.warn.includes('Not now.')], ['ready', true], 'a plan exists: it keeps its state, the failed try is one line');
  assert.equal(planOf(answer({ job: { id: 'j', status: 'failed', error: 'old', result: null, at: '2026-12-25T09:00:00.000Z' } })).state, 'ready', 'an old failure does not hide the plan he has');
  const ready = planOf(answer());
  assert.deepEqual([ready.state, ready.button.label, ready.button.on, ready.versionId], ['ready', 'Approve the plan', true, 'ver_1']);
  const changed = planOf(withPlan({ outdated: true }));
  assert.deepEqual([changed.state, changed.note, changed.button.label, changed.button.on], ['changed', 'The plan changed. Look again.', 'Approve the plan', true]);
  const look = planOf(answer({ points: [point(1), point(2, { kind: 'page', page: page(false) })] }));
  assert.deepEqual([look.state, look.button.label, look.button.on, look.button.why, look.pagesToLook.map((p) => p.n)], ['look', 'Look at the page first', false, PLAN.note.look, [2]]);
  assert.equal(planOf(answer({ points: [point(1), point(2, { kind: 'page', page: page(true) })] })).state, 'ready', 'a page he looked at');
  const approved = planOf(withPlan({ approved: true }));
  assert.deepEqual([approved.state, approved.button.label, approved.button.on, approved.button.go, approved.ask, approved.tools.on], ['approved', 'Plan approved. Open Make', true, 'make', null, true]);
  const working = planOf(answer({ video: { locked: null, working: true, finished: false } }));
  assert.deepEqual([working.state, working.button.on, working.button.why, working.tools.on], ['working', false, 'Work on this video is running. Wait for it to end, or stop it in Make.', false]);
  const locked = planOf(answer({ video: { locked: 'scheduled', working: false, finished: false } }));
  assert.deepEqual([locked.state, locked.button.on], ['locked', false]);
  assert.match(locked.note, /This video is scheduled\. Edit the script first/);
  const finished = planOf(answer({ video: { locked: null, working: false, finished: true } }));
  assert.deepEqual([finished.state, finished.button.on, finished.note], ['finished', false, PLAN.note.finished]);
  for (const s of [none, making, failed, ready, changed, look, approved, working, locked, finished]) assert.ok(STATES.includes(s.state));
});

test('a phone only reads: the main button says to open the laptop; a finished plan still opens Make', () => {
  for (const a of [answer({ storyboard: null, points: [point(1)] }), answer(), withPlan({ outdated: true }), answer({ job: { id: 'j', status: 'failed', error: 'x', result: null, at: '2026-12-25T11:00:00.000Z' } })]) {
    const p = planOf({ ...a, canWrite: false });
    assert.deepEqual([p.button.label, p.button.on, p.readOnly, p.ask, p.tools.on], ['Open this on the laptop', false, true, null, false]);
  }
  const done = planOf({ ...withPlan({ approved: true }), canWrite: false });
  assert.deepEqual([done.button.label, done.button.on], ['Plan approved. Open Make', true]);
});

test('the summary: scenes, the time (about until measured) and how many to look at', () => {
  assert.equal(planOf(answer()).summary, 'Your picture plan is ready: 4 scenes, about 0:16. No scene needs a second look.');
  const flagged = answer({ plan: { ...answer().plan, approx: false }, points: [point(1), point(2, { flags: [{ id: 'scene.too-short', message: 'x' }] }), point(3), point(4)] });
  assert.equal(planOf(flagged).summary, 'Your picture plan is ready: 4 scenes, 0:16. 1 scene to look at.');
  const two = answer({ points: [point(1, { flags: [{ id: 'visual.proof-late', message: 'x' }] }), point(2, { flags: [{ id: 'visual.reading-load', message: 'x' }] })] });
  assert.match(planOf(two).summary, /^Your picture plan is ready: 2 scenes, about 0:16\. 2 scenes to look at\.$/);
  assert.match(planOf(answer({ points: [point(1)] })).summary, /1 scene,/);
});

test('seconds of a scene: "about 0:04" until the voice measured it, then "0:04"', () => {
  const p = planOf(answer({ points: [point(1, { seconds: 3.6 }), point(2, { approx: false, seconds: 4.2, start: 3.6 }), point(3, { approx: false, seconds: 65, start: 8 })] }));
  assert.deepEqual(p.scenes.map((s) => [s.secondsText, s.approx]), [['about 0:04', true], ['0:04', false], ['1:05', false]]);
  assert.deepEqual([clock(0), clock(59.6), clock(-3), clock(undefined)], ['0:00', '1:00', '0:00', '0:00']);
});

test('a scene in words: the kind, who chose it and why, where it plays; faceless videos say "the scene card", not "your face"', () => {
  const a = answer({ points: [point(1, { kind: 'big', show: 'half', storyboard: { kind: 'big', by: 'owner', why: 'Changed by you.', notes: [] } }), point(2, { kind: 'page', show: 'full', page: page(true), storyboard: { kind: 'page', by: 'ai', why: 'The source page.', notes: [] } }), point(3), point(4, { kind: 'mystery' })] });
  const s = planOf(a).scenes;
  assert.deepEqual([s[0].kindText, s[0].byText, s[0].showText, s[0].why], ['Big number card', 'you', 'Half screen', 'Changed by you.']);
  assert.deepEqual([s[1].kindText, s[1].byText, s[1].showText], ['Real page', 'the AI', 'Full screen']);
  assert.deepEqual([s[2].kindText, s[3].kindText], ['The scene card', 'Picture']);
  const own = planOf({ ...a, splitOrder: { now: 'faceTop', own: true, presenter: 'camera' } }).scenes;
  assert.equal(own[2].kindText, 'Your face');
  assert.deepEqual(planOf(a).scenes.map((x) => x.n), [1, 2, 3, 4]);
});

test('flags say what is weak in plain words; one the screen does not know gets a general line', () => {
  const ids = ['visual.repeated-cards', 'visual.repeats-narration', 'visual.reading-load', 'visual.demo-needs-screen', 'visual.proof-late', 'scene.too-short'];
  const p = planOf(answer({ points: [point(1, { flags: ids.map((id) => ({ id, message: 'The server text with render and json.' })) }), point(2, { flags: [{ id: 'new.kind', message: 'x' }] })] }));
  assert.deepEqual(p.scenes[0].flags.map((f) => f.text), ids.map((id) => PLAN.flag[id]));
  assert.deepEqual(p.scenes[1].flags, [{ id: 'new.kind', text: PLAN.flag.other }]);
  assert.ok(p.scenes.every((s) => s.flags.every((f) => !/render|json/i.test(f.text))), 'the server\'s own words are never shown');
});

test('the check of scene 1: each check OK or Look with its fix, the notes, and "advice only"', () => {
  const first = planOf(answer()).first;
  assert.deepEqual([first.from, first.to, first.advice], ['0:00', '0:04', 'This is advice only. It cannot tell how many people will watch.']);
  assert.deepEqual(first.checks.map((c) => [c.label, c.status, c.ok, c.fix]), [
    ['Can be said in 3 seconds', 'OK', true, null], ['Opening words', 'OK', true, null],
    ['Opening style', 'Look', false, 'Start with what the viewer gets, not a warning.'], ['Idea comes early', 'OK', true, null],
  ]);
  const notes = planOf(withPlan({ opening: { sceneId: 's1', checks: [{ id: 'hook.other', status: 'warn' }], notes: [{ id: 'opening.ai-clip' }, { id: 'opening.no-face-card' }, { id: 'opening.unknown' }] } })).first;
  assert.deepEqual(notes.notes, ['An AI clip never opens a video.', 'Scene 1 is a card with no face. The first 3 seconds rest on the words.']);
  assert.deepEqual([notes.checks[0].label, notes.checks[0].fix], ['Opening check', 'Change the first line.']);
});

test('what approving starts, said before the button: on this PC and free, AI clips on Kaggle with their count, or what it waits for', () => {
  assert.equal(startLine({ renders: true, aiClips: null, waitsFor: null }), 'Approving makes the video on this PC. It is free.');
  const clips = (count) => ({ renders: false, aiClips: { engine: 'ltx', label: 'LTX', count, leavesPc: true }, waitsFor: null });
  assert.equal(startLine(clips(3)), 'Approving starts 3 AI clips on Kaggle. It uses your Kaggle time and sends the shot descriptions there.');
  assert.equal(startLine(clips(1)), 'Approving starts 1 AI clip on Kaggle. It uses your Kaggle time and sends the shot description there.');
  assert.match(startLine(clips(0)), /No scene is ready for an AI clip/);
  assert.equal(startLine({ renders: false, aiClips: null, waitsFor: 'your voice recording' }), 'Approving saves your OK. The video is made once your voice recording is there.');
  assert.equal(startLine(null), '');
});

test('the question before approving names what it starts; the safe answer comes first; nothing is asked when approving is not possible', () => {
  const p = planOf(answer());
  assert.deepEqual(p.ask, { title: 'Approve this plan?', lines: ['Approving makes the video on this PC. It is free.', 'You can still change a scene, but then you must approve the plan again.'], no: 'Not yet', yes: 'Approve the plan' });
  assert.equal(p.start, p.ask.lines[0]);
  const kaggle = planOf(withPlan({ afterApprove: { renders: false, aiClips: { engine: 'ltx', label: 'LTX', count: 2, leavesPc: true }, waitsFor: null } }));
  assert.match(kaggle.ask.lines[0], /Kaggle/);
  assert.ok(planOf(withPlan({ outdated: true })).ask);
  for (const a of [answer({ storyboard: null }), answer({ video: { locked: 'approved', working: false, finished: false } }), answer({ video: { locked: null, working: true, finished: false } }), { ...answer(), canWrite: false }]) assert.equal(planOf(a).ask, null);
  assert.equal(planOf(answer({ points: [point(1), point(2, { kind: 'page', page: page(false) })] })).ask, null, 'a page not looked at: no question yet');
});

test('tools for a scene are on only while the plan can change', () => {
  assert.equal(planOf(answer()).tools.on, true);
  assert.equal(planOf(withPlan({ outdated: true })).tools.on, true);
  assert.deepEqual(planOf(answer({ video: { locked: null, working: true, finished: false } })).tools, { on: false, why: PLAN.tools.off });
});

test('a failed read: 409 is a stop with the server\'s words, anything else can be tried again', () => {
  const stop = planError(Object.assign(new Error('There is no script yet'), { status: 409, hint: 'Write the script first.' }));
  assert.deepEqual([stop.state, stop.message, stop.fix], ['blocked', 'There is no script yet', 'Write the script first.']);
  const down = planError(Object.assign(new Error('Could not reach the app'), { status: 503 }));
  assert.deepEqual([down.state, down.message], ['error', 'Could not reach the app']);
  assert.deepEqual([planError(null).state, planError(null).message, planError(null).fix], ['error', 'Something went wrong.', 'Try again. If it keeps failing, reload the page.']);
});

test('what the answer of approve means', () => {
  assert.deepEqual(approveOutcome({ already: true }), { tone: 'ok', text: 'Already approved.', go: 'make' });
  assert.deepEqual(approveOutcome({ versionNo: 4, queued: true }), { tone: 'ok', text: 'Plan approved.', go: 'make' });
  assert.equal(approveOutcome({ queued: 'content.render' }).text, 'Plan approved. The video is being made on this PC.');
  assert.equal(approveOutcome({ queued: 'aiclips.dispatch' }).text, 'Plan approved. The AI clips are on their way.');
  assert.deepEqual(approveOutcome({ queued: null, waitingFor: 'visuals', error: 'internal reason' }), { tone: 'attention', text: PLAN.done.visuals, go: null });
  assert.deepEqual(approveOutcome({ waitingFor: 'your voice recording' }), { tone: 'wait', text: 'Plan approved. The video is made once your voice recording is there.', go: 'make' });
  assert.equal(approveOutcome(undefined).text, 'Plan approved.');
});

test('a refused approve: an older plan says look again and asks to read the plan again; other refusals keep the server\'s words', () => {
  assert.deepEqual(approveError(Object.assign(new Error('This page shows an older version of the script. Reload.'), { status: 409, code: 'plan_outdated' })), { tone: 'attention', text: 'The plan changed while you looked. Look again.', reload: true });
  const page = approveError(Object.assign(new Error('Look over the captured page first.'), { status: 422, hint: 'Then try again.' }));
  assert.deepEqual([page.text, page.reload], ['Look over the captured page first. Then try again.', false]);
  assert.equal(approveError(null).text, 'Something went wrong.');
});

test('the model never changes its input and gives back frozen answers', () => {
  const a = answer();
  const before = JSON.stringify(a);
  const p = planOf(a);
  assert.equal(JSON.stringify(a), before);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.scenes) && Object.isFrozen(p.button) && Object.isFrozen(p.first));
});

test('every word the screen can say is plain English: no tool, file, key or Hinglish words, no internal names', () => {
  const texts = [];
  const walk = (n) => (typeof n === 'string' ? texts.push(n) : n && typeof n === 'object' ? Object.values(n).forEach(walk) : null);
  walk(PLAN);
  for (const t of texts) assert.deepEqual(plainProblems(t), [], t);
  const shownBy = (p) => [p.note, p.summary, p.start, p.button.label, p.button.why, p.ask?.title, ...(p.ask?.lines ?? []), p.ask?.no, p.ask?.yes,
    ...(p.first ? [p.first.advice, ...p.first.notes, ...p.first.checks.flatMap((c) => [c.label, c.status, c.fix])] : []),
    ...p.scenes.flatMap((x) => [x.kindText, x.byText, x.showText, x.secondsText, ...x.flags.map((f) => f.text)])].filter(Boolean);
  const clips = { renders: false, aiClips: { engine: 'ltx', label: 'LTX', count: 2, leavesPc: true }, waitsFor: null };
  const shown = [
    planOf(answer({ points: [point(1, { flags: [{ id: 'scene.too-short', message: 'x' }] })], plan: { ...answer().plan, afterApprove: clips } })),
    planOf(withPlan({ outdated: true })),
  ].flatMap(shownBy);
  for (const t of shown) assert.deepEqual(plainProblems(t), [], t);
  const shownText = shown.join(' | ');
  assert.doesNotMatch(shownText, /storyboard|versionId|hash|render|hook\./i);
});

test('the words a card draws are on the scene, so he sees what the approval covers', () => {
  const scenes = planOf(answer({ points: [{ ...point(1), onScreen: ['  Tokens  ', '', 'Small pieces of a word'] }, point(2)] })).scenes;
  assert.deepEqual(scenes[0].words, ['Tokens', 'Small pieces of a word']);
  assert.deepEqual(scenes[1].words, [], 'an answer with no card words (an older server) shows none');
});

test('approve answers for clips: made with what is there (and how many points have none), or waiting for clips still being made', () => {
  const some = approveOutcome({ queued: 'content.render', withoutClips: 2 });
  assert.deepEqual([some.tone, some.go], ['ok', 'make']);
  assert.match(some.text, /with the AI clips it has/);
  assert.match(some.text, /2 points without one/);
  assert.match(approveOutcome({ queued: 'content.render', withoutClips: 1 }).text, /1 point without one/);
  assert.equal(approveOutcome({ queued: 'content.render', withoutClips: 0 }).text, 'Plan approved. The video is being made on this PC.');
  const busy = approveOutcome({ queued: null, waitingFor: 'the AI clips to come back' });
  assert.deepEqual([busy.tone, busy.text], ['wait', PLAN.done.clipsBusy]);
});

test('the line above the button says before he presses: a new voice first, clips asked again, or the video made with the clips it has', () => {
  assert.match(startLine({ renders: false, aiClips: { count: 2, again: true }, waitsFor: null }), /again/);
  assert.match(startLine({ renders: false, aiClips: { count: 1, again: true }, waitsFor: null }), /again/);
  assert.match(startLine({ renders: true, aiClips: null, withoutClips: 2, waitsFor: null }), /with the AI clips it has.*2 points without one/);
  const voice = startLine({ renders: true, aiClips: null, waitsFor: null, voice: { engine: 'indicf5', leavesPc: true } });
  assert.match(voice, /new voice.*Kaggle/);
  assert.match(voice, /Kaggle time/);
  assert.doesNotMatch(startLine({ renders: true, aiClips: null, waitsFor: null, voice: { engine: 'zonos', leavesPc: false } }), /Kaggle/);
  assert.match(startLine({ renders: false, aiClips: { count: 2 }, waitsFor: null, voice: { engine: 'voxcpm2', leavesPc: true } }), /new voice.*\n?.*2 AI clips/s);
  assert.equal(startLine({ renders: true, aiClips: null, waitsFor: null, voice: null }), PLAN.start.renders);
});

test('approve answer when the new voice was started', () => {
  const r = approveOutcome({ queued: 'voice.run' });
  assert.deepEqual([r.tone, r.text], ['ok', PLAN.done.voice]);
  assert.match(r.text, /new voice/);
  assert.equal(approveOutcome({ queued: null, waitingFor: 'the new voice', error: 'x', tookBack: true }).tone, 'attention', 'the approval was taken back: not "waiting"');
  assert.equal(approveOutcome({ queued: null, waitingFor: 'the new voice' }).tone, 'wait');
});

test('a run his approval waited for failed: the plan says which, Approve is on, and nothing is said to be approved', () => {
  for (const kind of ['voice', 'clips']) {
    const plan = planOf(answer({ plan: { ...answer().plan, failed: kind } }));
    assert.equal(plan.note, PLAN.note.runFailed[kind]);
    assert.deepEqual([plan.state, plan.button.on, plan.button.label], ['ready', true, PLAN.button.approve]);
    assert.match(plan.note, /Approve again/);
  }
  assert.deepEqual(plainProblems(Object.values(PLAN.note.runFailed).join(' ')), []);
});

test('an answer that is also "already approved" still says what the press started', () => {
  assert.match(approveOutcome({ already: true, queued: 'aiclips.dispatch' }).text, new RegExp(PLAN.done.clips.slice(0, 12)));
  assert.equal(approveOutcome({ already: true }).text, PLAN.done.already);
  assert.equal(approveOutcome({ already: true, queued: null, waitingFor: 'the new voice' }).tone, 'wait');
});

test('a run the approval did not start is going: the button is off and says which (not an error after the press)', () => {
  const words = 'A preview is being made. Approve the plan when it is back.';
  for (const edit of [{}, { outdated: true }]) {
    const plan = planOf(answer({ plan: { ...answer().plan, ...edit, blocked: words } }));
    assert.deepEqual([plan.button.on, plan.button.why, plan.ask], [false, words, null]);
  }
  const refused = approveError(Object.assign(new Error(words), { status: 409, code: 'run_going' }));
  assert.deepEqual([refused.reload, refused.text], [false, words]);
  assert.equal(approveError(Object.assign(new Error('x'), { status: 409, code: 'plan_outdated' })).reload, true, 'an older version');
});

test('an answer that says it could not start something is not "Approved"', () => {
  const out = approveOutcome({ queued: null, waitingFor: 'visuals', error: 'No Kaggle token is saved for AI clips', tookBack: true, versionNo: 3 });
  assert.equal(out.tone, 'attention');
  assert.match(out.text, /No Kaggle token is saved for AI clips/);
  assert.doesNotMatch(out.text, /approved/i);
  assert.deepEqual(plainProblems(out.text), []);
});
