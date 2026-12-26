// UI3, Script screen, "Other ways": the controller in a fake world, and the same controller on the app's real routes with made-up AI answers. No AI is
// asked before his press on the button that names them; a run that still writes is found again; taking one is one press (or a question), Undo another.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSecrets, json, routedFetch } from './ai-leg-helpers.js';
import { apiError, clone, FIXTURE, makeEnv, settle } from './v5-script-ctl-helpers.js';
import { settingsFor } from './helpers.js';
import { call, setup } from './line-edit-helpers.js';
import { contentDetail, currentVersion } from '../src/content/store.js';
import { isWorking } from '../src/content/working.js';
import { runCompareJob } from '../src/jobs/compare-job.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { registerAiCompare } from '../src/web/api-ai-compare.js';
import { registerEditor } from '../src/web/api-editor.js';
import { loadScript, scriptApi } from '../public/v5/features/script/script.api.js';
import { createScriptController } from '../public/v5/features/script/script.controller.js';
import { askingOf, clickAction, focusSelector, keyAction, runAction } from '../public/v5/features/script/script.events.js';
import { LINE_EDIT as L } from '../public/v5/strings/en.line-edit.js';
import { OLD as O, WAYS as W } from '../public/v5/strings/en.script-tries.js';
import { WRITE } from '../public/v5/strings/en.write.js';

const OWN = 'India mein free hai, bina subscription.';
const video = (over = {}) => ({ state: 'scripted', working: false, finished: false, ownClips: [], versions: [], ...over });
const provider = (id, name, whyCode = null) => ({ id, name, eligible: whyCode === null, whyCode });
const PLAN = { canRun: true, calls: 2, usd: 0, notice: 'x', providers: [provider('gemini', 'Gemini'), provider('openrouter', 'OpenRouter')] };
const way = (label, narration, over = {}) => ({ label, outcome: 'ok', factProblems: 0, checks: [], preview: { narration }, error: null, ...over });
const RUN = (over = {}) => ({ id: 'acr_1', status: 'ready', subject: { before: OWN }, entries: [way('A', 'India mein yeh bina subscription free hai.'), way('B', 'Ab 500 rupaye ka hai.', { factProblems: 1, checks: ['“500 rupaye” is not in your line: these words add it.'] })], ...over });
const planned = () => { const data = clone(FIXTURE.data); data.lines = data.lines.map((l) => ({ ...l, look: l.look ?? 'face' })); data.unplanned = 0; return data; };

/** The Script controller in the fake world. Timers fire at once, so a wait for the AIs is a few turns. */
async function world(over = {}) {
  const env = makeEnv({ data: planned(), ...over });
  env.video = video(over.video);
  env.sent = [];
  const put = async (id, lineId, body) => { env.data.versionId = `ver_${env.sent.length}`; env.data.lines = env.data.lines.map((l) => (l.lineId === lineId ? { ...l, narration: body.words } : l)); const had = env.approved; env.approved = false; return { versionId: env.data.versionId, queued: true, approvalTakenBack: had, postsStopped: 0, dropped: [] }; };
  const answers = { draft: async () => ({ rev: 3, dirty: false, stale: false }), draftReset: async () => ({ rev: 4 }), comparePlan: async () => PLAN, compareRuns: async () => [], compareStart: async () => ({ runId: 'acr_1' }), compareRun: async () => RUN(), lineEdit: put, ...over.answers };
  const calls = Object.fromEntries(Object.entries(answers).map(([name, fn]) => [name, async (...args) => { env.sent.push([name, ...args]); return fn(...args); }]));
  env.ctl = createScriptController({
    id: 'cnt_1', calls, redraw: () => {}, timers: { set: (fn) => setTimeout(fn, 0), clear: clearTimeout }, go: () => {}, pollMs: 1, maxPolls: 1,
    load: async () => { if (env.down) throw apiError('The app did not answer'); return { looks: clone(env.data), approved: env.approved, scheduled: env.scheduled, video: env.video }; },
  });
  env.did = (name) => env.sent.filter(([n]) => n === name);
  env.line = (id = 's4') => env.ctl.state.lines.find((l) => l.lineId === id);
  await env.ctl.start();
  await settle();
  return env;
}
const opened = async (over) => { const env = await world(over); await env.ctl.waysOpen('s4'); return env; };
const answered = async (over) => { const env = await opened(over); env.ctl.waysPick('short'); await env.ctl.waysAsk(); return env; };

test('opening only looks who is free; the AIs are asked on his press, with the slip he picked; the answers come', async () => {
  const env = await opened();
  assert.deepEqual(env.sent.map(([n]) => n), ['comparePlan', 'compareRuns']);
  assert.equal(env.ctl.ui.ways.phase, 'ready');
  assert.equal(env.ctl.takeFocus(), '[data-hold="waysp"]');
  await env.ctl.waysAsk();
  assert.equal(env.ctl.ui.ways.error, W.askEmpty);
  assert.equal(env.did('compareStart').length, 0, 'nothing picked, nothing written: nothing is sent');
  env.ctl.waysPick('short');
  env.ctl.waysType('with an example');
  const asking = env.ctl.waysAsk();
  assert.equal(env.ctl.ui.ways.phase, 'writing');
  await asking;
  assert.deepEqual(env.did('compareStart'), [['compareStart', { task: 'scene', contentId: 'cnt_1', target: 's4', instructions: `${W.picks[0].ask} with an example` }]]);
  assert.equal(env.ctl.ui.ways.phase, 'results');
});

test('a run that still writes is found again, not started again; one that is ready is shown at once; one for older words is not', async () => {
  let turns = 0;
  const running = await opened({ answers: { compareRuns: async () => [{ id: 'acr_1', status: 'running' }, { id: 'acr_9', status: 'failed' }], compareRun: async () => { turns += 1; return turns < 3 ? RUN({ status: 'running', entries: [] }) : RUN(); } } });
  assert.equal(running.ctl.ui.ways.phase, 'results');
  assert.equal(running.did('compareStart').length, 0);
  const ready = await opened({ answers: { compareRuns: async () => [{ id: 'acr_1', status: 'ready' }] } });
  assert.equal(ready.ctl.ui.ways.phase, 'results');
  const old = await opened({ answers: { compareRuns: async () => [{ id: 'acr_1', status: 'ready' }], compareRun: async () => RUN({ subject: { before: 'Purani line.' } }) } });
  assert.equal(old.ctl.ui.ways.phase, 'ready');
});

test('nothing at stake: one press takes the words through the hand edit of the line; Undo puts the old ones back; the run stays undecided', async () => {
  const env = await answered();
  await env.ctl.waysTake('A');
  assert.deepEqual(env.did('lineEdit'), [['lineEdit', 'cnt_1', 's4', { words: 'India mein yeh bina subscription free hai.', versionId: 'ver_fixture01', confirm: false, confirmPosts: false }]]);
  assert.equal(env.line().narration, 'India mein yeh bina subscription free hai.');
  assert.equal(env.ctl.ui.ways.done.message, L.saved);
  assert.equal(env.ctl.ui.ways.phase, '');
  assert.equal(env.ctl.takeFocus(), '[data-ways="undo"]');
  const now = env.ctl.state.versionId;
  await Promise.all([env.ctl.waysUndo(), env.ctl.waysUndo()]);
  assert.deepEqual(env.did('lineEdit').slice(1), [['lineEdit', 'cnt_1', 's4', { words: OWN, versionId: now, confirm: false, confirmPosts: false }]]);
  assert.equal(env.line().narration, OWN);
  assert.equal(env.ctl.ui.ways.done.message, W.undone);
  assert.equal(env.ctl.ui.ways.done.undo, false);
  assert.deepEqual([...new Set(env.sent.map(([n]) => n))], ['comparePlan', 'compareRuns', 'compareStart', 'compareRun', 'draft', 'lineEdit', 'draftReset'], 'no verdict on the run');
});

test('a changed figure, an OK or a post: asked first; Keep sends nothing; Yes says that he read it', async () => {
  const env = await answered({ approved: true, scheduled: true });
  await env.ctl.waysTake('B');
  assert.equal(env.ctl.ui.ways.take, 'B');
  assert.equal(env.ctl.takeFocus(), '[data-hold="ways"]');
  assert.equal(askingOf(env.ctl.ui), 'ways');
  await runAction(env.ctl, keyAction({ key: 'Escape' }, { menuOpen: false, asking: 'ways' }));
  assert.equal(env.ctl.ui.ways.take, null);
  assert.equal(env.ctl.takeFocus(), '[data-ways-take="B"]');
  assert.equal(env.did('lineEdit').length, 0);
  await env.ctl.waysTake('B');
  await env.ctl.waysConfirm();
  assert.deepEqual(env.did('lineEdit')[0][3], { words: 'Ab 500 rupaye ka hai.', versionId: 'ver_fixture01', confirm: true, confirmPosts: true });
  assert.ok(env.ctl.ui.ways.done.message.endsWith(L.okBack));
});

test('an OK that came meanwhile: the server refuses, the video is read again and the question names it', async () => {
  let refused = false;
  const env = await answered({ answers: { lineEdit: async () => { if (refused) return { queued: true, approvalTakenBack: true, dropped: [] }; refused = true; env.approved = true; throw Object.assign(apiError('This video has your OK. Say yes to take it back.', { status: 409 }), { code: 'needs_confirm' }); } } });
  await env.ctl.waysTake('A');
  assert.equal(env.ctl.ui.ways.take, 'A');
  assert.equal(env.ctl.ui.ways.error, 'This video has your OK. Say yes to take it back.');
  await env.ctl.waysConfirm();
  assert.equal(env.did('lineEdit')[1][3].confirm, true);
});

test('a lost reply is looked up: taken when the line has the words now, else "no clear reply" and the ways stay', async () => {
  const lost = Object.assign(new Error('timeout'), { code: 'timeout', status: 0 });
  const went = await answered({ answers: { lineEdit: async (id, lineId, body) => { went.data.lines = went.data.lines.map((l) => (l.lineId === lineId ? { ...l, narration: body.words } : l)); throw lost; } } });
  await went.ctl.waysTake('A');
  assert.equal(went.ctl.ui.ways.done.message, L.saved);
  const not = await answered({ answers: { lineEdit: async () => { throw lost; } } });
  await not.ctl.waysTake('A');
  assert.equal(not.ctl.ui.ways.error, WRITE.unknown);
  assert.equal(not.ctl.ui.ways.phase, 'results');
});

test('Undo is refused in words he can use; what was left out with the change is named', async () => {
  let n = 0;
  const env = await answered({ answers: { lineEdit: async () => { n += 1; if (n > 1) throw apiError('A post is being sent now', { status: 409 }); return { queued: true, dropped: ['Zoom'] }; } } });
  await env.ctl.waysTake('A');
  await env.ctl.waysUndo();
  assert.equal(env.ctl.ui.ways.done.message, 'Your old words are not back. A post is being sent now. "Earlier versions" at the end of this page has them too.');
  assert.equal(env.ctl.ui.ways.done.undo, true, 'he can press it again when the post is out');
  const fine = await answered({ answers: { lineEdit: async () => ({ queued: true, dropped: ['Zoom'] }) } });
  await fine.ctl.waysTake('A');
  await fine.ctl.waysUndo();
  assert.equal(fine.ctl.ui.ways.done.message, `${W.undone}${W.undoneDropped}`);
});

test('what can go wrong with the asking: no free AI, all of them silent, a start that is refused, the phone', async () => {
  const cannot = await opened({ answers: { comparePlan: async () => ({ ...PLAN, canRun: false, providers: [provider('gemini', 'Gemini', 'no_key')] }) } });
  assert.equal(cannot.ctl.ui.ways.phase, 'cannot');
  await cannot.ctl.waysAsk();
  assert.equal(cannot.did('compareStart').length, 0);
  const silent = await answered({ answers: { compareRun: async () => RUN({ status: 'failed', entries: [], error: 'all failed' }) } });
  assert.deepEqual([silent.ctl.ui.ways.phase, silent.ctl.ui.ways.error], ['failed', ''], 'the technical reason is not shown');
  const refused = await answered({ answers: { compareStart: async () => { throw apiError('At least 2 free AIs are needed', { status: 409 }); } } });
  assert.equal(refused.ctl.ui.ways.error, 'At least 2 free AIs are needed');
  await refused.ctl.waysAgain();
  assert.deepEqual([refused.ctl.ui.ways.phase, refused.ctl.ui.ways.pick], ['ready', 'short'], 'what he asked for is kept');
  const phone = await opened({ data: { ...planned(), canWrite: false } });
  assert.equal(phone.sent.length, 0);
});

test('closing stops the wait; another line has its own panel; Next waits only while the words go in', async () => {
  const env = await opened({ answers: { compareRun: async () => RUN({ status: 'running' }) } });
  env.ctl.waysPick('short');
  const asking = env.ctl.waysAsk();
  await settle();
  env.ctl.waysClose();
  await asking;
  assert.equal(env.ctl.ui.ways.line, null);
  assert.equal(env.ctl.takeFocus(), '[data-ways-open="s4"]');
  await env.ctl.waysOpen('s5');
  assert.equal(env.ctl.ui.ways.line, 's5');
  await env.ctl.waysOpen('s1');
  assert.equal(env.ctl.ui.ways.line, 's5', 'the hook has no other ways here');
});

test('new words lose the planned look of the old ones: it is planned again at once, but not when he took the looks back himself', async () => {
  const over = (env) => ({
    lineEdit: async (id, lineId, body) => {
      env.now.data = { ...env.now.data, versionId: `ver_${env.now.sent.length}`, unplanned: 1, lines: env.now.data.lines.map((l) => (l.lineId === lineId ? { ...l, narration: body.words, look: null } : l)) };
      return { versionId: env.now.data.versionId, queued: true, approvalTakenBack: false, postsStopped: 0, dropped: [] };
    },
    plan: async () => { env.now.data = { ...env.now.data, unplanned: 0, lines: env.now.data.lines.map((l) => ({ ...l, look: l.look ?? 'card' })) }; return { planned: 1, pickId: 'pck_1' }; },
  });
  const box = {};
  const env = await world({ answers: over(box) });
  box.now = env;
  await env.ctl.waysOpen('s4');
  env.ctl.waysPick('short');
  await env.ctl.waysAsk();
  await env.ctl.waysTake('A');
  assert.equal(env.did('plan').length, 1);
  assert.equal(env.line().look, 'card');
  assert.equal(env.ctl.ui.ways.done.undo, true, 'Undo is still there');
  await env.ctl.waysUndo();
  assert.equal(env.line().narration, OWN);
  assert.equal(env.did('plan').length, 2);
  assert.equal(env.ctl.ui.tell.at, null, 'his own words are back: he is not asked what was wrong');

  const other = {};
  const undone = await world({ answers: { ...over(other), undo: async () => ({ undone: ['s5'], kept: [] }) } });
  other.now = undone;
  await undone.ctl.undo('pck_1');
  await undone.ctl.waysOpen('s4');
  undone.ctl.waysPick('short');
  await undone.ctl.waysAsk();
  await undone.ctl.waysTake('A');
  assert.equal(undone.did('plan').length, 0, 'he took the looks back himself: they stay as they are');
});

test('changes in Edit that are not saved stop it: nothing is sent; without any, the empty draft goes on the new version', async () => {
  const env = await answered({ answers: { draft: async () => ({ rev: 3, dirty: true, stale: false }) } });
  await env.ctl.waysTake('A');
  assert.equal(env.did('lineEdit').length, 0);
  assert.deepEqual([env.ctl.ui.ways.error, env.ctl.ui.ways.toEdit, env.ctl.ui.ways.busy, env.ctl.ui.ways.phase], [O.unsaved, 'cnt_1', false, 'results']);
  const clean = await answered();
  await clean.ctl.waysTake('A');
  assert.deepEqual(clean.did('draftReset'), [['draftReset', 'cnt_1', 3]]);
  const old = await answered({ answers: { draft: async () => ({ rev: 3, dirty: true, stale: true }) } });
  await old.ctl.waysTake('A');
  assert.deepEqual([old.did('lineEdit').length, old.did('draftReset').length], [1, 0], 'changes on an older version are not thrown away by us');
  const unread = await answered({ answers: { draft: async () => { throw apiError('The app did not answer'); } } });
  await unread.ctl.waysTake('A');
  assert.deepEqual([unread.did('lineEdit').length, unread.ctl.ui.ways.error], [0, 'The app did not answer']);
});

test('a video that Edit cannot open keeps no changes there: the new words go in, and no draft is put on them', async () => {
  for (const status of [422, 409]) {
    const env = await answered({ answers: { draft: async () => { throw apiError('This edit would make the project invalid', { status }); } } });
    await env.ctl.waysTake('A');
    assert.deepEqual([env.did('lineEdit').length, env.did('draftReset').length, env.ctl.ui.ways.error], [1, 0, ''], String(status));
  }
});

test('Undo stays while he looks at another line, and after an Undo that did not go through', async () => {
  let fails = 0;
  const env = await answered({ answers: {} });
  await env.ctl.waysTake('A');
  await env.ctl.waysOpen('s5');
  assert.equal(env.ctl.ui.ways.done?.line, 's4');
  env.ctl.waysClose();
  assert.equal(env.ctl.ui.ways.done?.undo, true);
  const real = env.ctl.waysUndo;
  await real();
  assert.equal(env.line().narration, OWN);

  const off = await answered({ answers: { lineEdit: async (id, lineId, body) => {
    fails += 1;
    if (fails === 2) throw apiError('The app is busy', { status: 409 });
    off.data = { ...off.data, versionId: `ver_${fails}`, lines: off.data.lines.map((l) => (l.lineId === lineId ? { ...l, narration: body.words } : l)) };
    return { versionId: off.data.versionId, queued: true, approvalTakenBack: false, postsStopped: 0, dropped: [] };
  } } });
  await off.ctl.waysTake('A');
  await off.ctl.waysUndo();
  assert.equal(off.ctl.ui.ways.done.undo, true, 'he can press it again');
  await off.ctl.waysUndo();
  assert.equal(off.line().narration, OWN);
});

test('only the newest run is shown again: one before it was written for something older', async () => {
  const env = await opened({ answers: { compareRuns: async () => [{ id: 'acr_9', status: 'failed' }, { id: 'acr_1', status: 'ready' }] } });
  assert.deepEqual([env.ctl.ui.ways.phase, env.did('compareRun').length], ['ready', 0]);
});

test('the video page that could not be read again does not take the older versions off the screen', async () => {
  const env = await world({ video: { versions: [{ id: 'ver_a', no: 1 }] } });
  env.video = null;
  await env.ctl.reload();
  assert.equal(env.ctl.state.video?.versions.length, 1);
});

test('the presses: each control has its action and keeps the focus', () => {
  const el = (dataset) => ({ dataset, disabled: false });
  assert.deepEqual(['close', 'ask', 'more', 'again', 'confirm', 'cancel', 'undo'].map((v) => clickAction(el({ ways: v })).type), ['waysClose', 'waysAsk', 'waysMore', 'waysAgain', 'waysConfirm', 'waysKeep', 'waysUndo']);
  assert.deepEqual(clickAction(el({ waysOpen: 's4' })), { type: 'waysOpen', lineId: 's4' });
  assert.deepEqual(clickAction(el({ waysTake: 'A' })), { type: 'waysTake', label: 'A' });
  assert.deepEqual(clickAction(el({ waysPick: 'short' })), { type: 'waysPick', key: 'short' });
  assert.equal(focusSelector(el({ waysPick: 'short' })), '[data-ways-pick="short"]');
});

// ---- the same controller on the app's real routes; the two AIs are made up ----

test('on the real routes: asked, written, one taken with a changed figure named first, and the old words back with Undo; picture and look stay', async (t) => {
  resetAllCircuits();
  clearProviderHealth();
  const f = setup();
  const settings = settingsFor(f.db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key']);
  registerAiCompare(f.router, { db: f.db, secrets, getSettings: () => settings });
  registerEditor(f.router, { db: f.db, getSettings: () => settings });
  const id = f.item.id;
  const before = currentVersion(f.db, id).package.scenes.find((s) => s.id === 's2');
  const scene = (narration) => ({ narration, visual: { type: 'title', headline: 'Another picture' }, claimIds: [], why: 'x' });
  const reply = (data) => () => json(200, { model: 'x', choices: [{ message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', reply(scene(`${before.narration} In 90 minutes.`))], ['openrouter.ai', reply(scene('An agent plans its own steps. A workflow follows yours.'))]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const api = async (method, path, body) => {
    if (method === 'GET' && path === `/api/content/${id}`) return { ...contentDetail(f.db, id), working: isWorking(f.db, id) };
    const r = await call(f.router, method, path, body);
    if (r.body.ok) return r.body.data;
    throw Object.assign(new Error(r.body.error.message), { ...r.body.error, status: r.status });
  };
  const ctl = createScriptController({ id, load: () => loadScript(api, id), calls: scriptApi(api), redraw: () => {}, timers: { set: (fn) => setTimeout(fn, 5), clear: clearTimeout }, go: () => {}, pollMs: 1, maxPolls: 1 });
  await ctl.reload();
  await ctl.waysOpen('s2');
  assert.equal(ctl.ui.ways.phase, 'ready', JSON.stringify(ctl.ui.ways));
  assert.equal(fetch.requests.length, 0, 'no AI before his press');
  ctl.waysPick('short');
  const asking = ctl.waysAsk();
  await settle();
  const run = f.db.get('SELECT id FROM ai_compare_runs');
  await runCompareJob({ db: f.db, secrets, settings, runId: run.id, order: (list) => list });
  await asking;
  const versions = f.versions();
  assert.equal(ctl.ui.ways.phase, 'results');
  await ctl.waysTake('A');
  assert.equal(ctl.ui.ways.take, 'A', 'a figure he did not write is asked about');
  assert.equal(f.versions(), versions);
  await ctl.waysConfirm();
  const now = currentVersion(f.db, id).package.scenes.find((s) => s.id === 's2');
  assert.equal(now.narration, `${before.narration} In 90 minutes.`);
  assert.deepEqual(now.visual, before.visual, 'only the words are taken');
  await ctl.waysUndo();
  assert.equal(currentVersion(f.db, id).package.scenes.find((s) => s.id === 's2').narration, before.narration);
  assert.equal(ctl.ui.ways.done.message, W.undone);
  assert.equal(f.db.get('SELECT status FROM ai_compare_runs').status, 'ready', 'no verdict was given against either AI');
});
