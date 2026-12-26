// UI3, Script screen, "Two new scripts": the rules and the sheets, the controller in a fake world, and the same controller on the app's real routes with
// made-up AI answers. No AI is asked before his press; the names stay hidden until he picks; a pick always asks first, because it takes the OK with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { loadScript, scriptApi } from '../public/v5/features/script/script.api.js';
import { createScriptController } from '../public/v5/features/script/script.controller.js';
import { askingOf, clickAction, focusSelector, keyAction, runAction } from '../public/v5/features/script/script.events.js';
import { keyOf, mayCompare, sheetsOf, twoQuestion, twoResult, TWO_QUIET } from '../public/v5/features/script/two.model.js';
import { twoView } from '../public/v5/features/script/two.view.js';
import { AIS as A, OLD as O, TWO as T, WAYS as W } from '../public/v5/strings/en.script-tries.js';

const LINES = FIXTURE.data.lines.map((l) => l.narration);
const video = (over = {}) => ({ state: 'scripted', working: false, finished: false, ownClips: [], versions: [], ...over });
const stateOf = (over = {}, data = {}) => fromLooks({ ...clone(FIXTURE.data), ...data }, { approved: false, scheduled: false, video: video(), ...over });
const provider = (id, name) => ({ id, name, eligible: true, whyCode: null });
const PLAN = { canRun: true, calls: 2, extraCalls: 0, usd: 0, providers: [provider('gemini', 'Gemini'), provider('openrouter', 'OpenRouter')] };
const script = (label, lines, over = {}) => ({ label, outcome: 'ok', factProblems: 0, checks: [], preview: { title: `Title ${label}`, hook: lines[0], hooks: [], lines }, error: null, ...over });
const RUN = (over = {}) => ({ id: 'acr_1', status: 'ready', createdAt: '2026-12-26T15:44:00.000Z', entries: [script('A', ['Bilkul nayi baat yahan se shuru.', LINES[1]]), script('B', ['Doosri script ka pehla vaakya.'])], ...over });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ---- the rules ----

test('offered only where a new script can still take the place of the old one', () => {
  assert.equal(mayCompare(stateOf()), true);
  assert.equal(mayCompare(stateOf({}, { canWrite: false })), false, 'on a phone there is no writing');
  assert.equal(mayCompare(stateOf({ video: null })), false);
  assert.equal(mayCompare(stateOf({ video: video({ finished: true }) })), false);
  for (const state of ['uploading', 'published', 'cancelled']) assert.equal(mayCompare(stateOf({ video: video({ state }) })), false, state);
});

test('what is the same is found by the words, wherever the line stands', () => {
  const run = RUN({ entries: [script('A', ['Bilkul nayi baat yahan se shuru.', LINES[2], `${LINES[1]} Abhi.`]), script('B', ['x'], { outcome: 'failed', preview: null, error: 'HTTP 429 quota' })] });
  const { mine, news } = sheetsOf(run, stateOf());
  assert.equal(mine.lines.length, LINES.length);
  assert.match(mine.size, new RegExp(`^${LINES.length} lines, \\d+ words$`));
  assert.deepEqual(news[0].lines.map((l) => l.kind), ['new', 'same', 'near'], 'his third line stands second here and is still found');
  assert.deepEqual(news[0].lines[2].parts.filter((p) => !p.same).map((p) => p.text), ['Abhi.']);
  assert.equal(news[1].lines.length, 0);
  assert.ok(news[1].error.length > 10 && !/429|quota/.test(news[1].error), 'why an AI gave nothing, without the technical words');
  assert.deepEqual(keyOf(news), { same: true, near: true, allNew: false });
  assert.equal(keyOf(sheetsOf(RUN({ entries: [script('A', ['Bilkul nayi baat yahan se shuru.'])] }), stateOf()).news).allNew, true);
});

test('facts that no source backs are counted, and the remarks are ones he can use', () => {
  const facts = (n) => sheetsOf(RUN({ entries: [script('A', ['x y z'], { factProblems: n, checks: ['claim c1: no source', 'delve → look at', 'game changer → useful', 'a → b', 'c → d', 'line 3 ends without a verb'] })] }), stateOf()).news[0];
  assert.equal(facts(0).facts, '');
  assert.equal(facts(1).facts, T.outsideOne);
  assert.match(facts(3).facts, /^3 facts /);
  assert.equal(facts(3).notes.length, 3);
  assert.ok(facts(3).notes[0].includes('delve') && !facts(3).notes.some((n) => /claim|→/.test(n) || n === W.early));
});

test('the question says what is lost, and the answer who wrote it', () => {
  assert.equal(twoQuestion(stateOf(), 2).title, 'Use new script 2?');
  assert.ok(!twoQuestion(stateOf(), 2).why.includes(O.confirm.approved));
  const { why } = twoQuestion(stateOf({ approved: true, scheduled: true }), 1);
  assert.ok(why.includes(O.confirm.approved) && why.includes(O.confirm.scheduled) && why.includes('Earlier versions'));
  const answer = { waitingFor: null, view: { entries: [{ label: 'A', providerLabel: 'Gemini' }, { label: 'B', providerLabel: 'OpenRouter' }] } };
  const asked = { approval: { approved: true, scheduled: false } };
  const said = twoResult({ run: RUN(), label: 'B', answer, asked });
  assert.ok(said.startsWith('New script 2 is in use now. OpenRouter wrote it.') && said.includes(O.okBack.trim()) && !said.includes(O.postStopped.trim()));
  assert.equal(twoResult({ run: RUN(), label: 'A', answer: null, asked: { approval: {} } }), 'New script 1 is in use now.');
});

// ---- the sheets ----

test('closed it is one row with one button; before the press it says who is asked, what is sent and what it costs', () => {
  const closed = String(twoView(stateOf(), TWO_QUIET));
  assert.equal((closed.match(/<button/g) ?? []).length, 1);
  assert.ok(closed.includes('data-two="open"') && !closed.includes('data-hold="twop"'));
  const ready = String(twoView(stateOf(), { ...TWO_QUIET, phase: 'ready', plan: PLAN }));
  assert.ok(textOf(ready).includes('Gemini and OpenRouter') && textOf(ready).includes('Write 2 new scripts') && ready.includes('data-two="ask"'));
  assert.ok(textOf(ready).includes(T.sent) && /free/i.test(textOf(ready)));
  assert.ok(!ready.includes('sums up'));
  assert.ok(textOf(twoView(stateOf(), { ...TWO_QUIET, phase: 'ready', plan: { ...PLAN, extraCalls: 2 } })).includes('sums up 2 of its sources'));
  assert.equal(String(twoView(stateOf({ video: video({ finished: true }) }), TWO_QUIET)), '');
});

test('three sheets, no name of an AI on them, the shared words marked, the question on the sheet he picked', () => {
  const named = { ...PLAN, providers: [provider('one', 'Firstname'), provider('two', 'Secondname')] };
  const shown = String(twoView(stateOf(), { ...TWO_QUIET, phase: 'results', plan: named, run: RUN() }));
  assert.equal((shown.match(/<article/g) ?? []).length, 3);
  assert.ok(!/Firstname|Secondname/.test(shown), 'hidden until he picks');
  assert.ok(textOf(shown).includes(T.mine) && textOf(shown).includes('New script 1') && textOf(shown).includes('New script 2') && textOf(shown).includes(T.same));
  assert.ok(shown.includes('data-two-take="A"') && shown.includes('data-two-take="B"') && shown.includes('data-two="none"') && shown.includes('data-two="more"'));
  const asked = String(twoView(stateOf({ approved: true }), { ...TWO_QUIET, phase: 'results', plan: PLAN, run: RUN(), take: 'A' }));
  assert.ok(asked.includes('data-two="confirm"') && asked.includes('data-two="cancel"') && !asked.includes('data-two-take="A"') && asked.includes('data-two-take="B"'));
  assert.ok(!asked.includes('data-two="none"') && !asked.includes('data-two="more"'), 'one question at a time');
  const refused = String(twoView(stateOf(), { ...TWO_QUIET, phase: 'results', plan: PLAN, run: RUN(), take: 'B', error: 'Not now.' }));
  assert.ok(refused.indexOf('Not now.') > refused.indexOf('id="two-B"'), 'a refusal stands on the sheet he pressed, not at the top');
  const evil = String(twoView(stateOf(), { ...TWO_QUIET, phase: 'results', plan: PLAN, run: RUN({ entries: [script('A', ['<img src=x onerror=1>'], { preview: { title: '<b>t</b>', lines: ['<img src=x onerror=1>'] } })] }) }));
  assert.ok(!evil.includes('<img') && !evil.includes('<b>t</b>'));
  const lost = String(twoView(stateOf(), { ...TWO_QUIET, phase: 'failed', plan: PLAN }));
  assert.ok(textOf(lost).includes(A.failed) && lost.includes('data-two="again"'));
});

// ---- the controller in a fake world ----

async function world(over = {}) {
  const data = clone(FIXTURE.data);
  data.lines = data.lines.map((l) => ({ ...l, look: l.look ?? 'face' }));
  data.unplanned = 0;
  const env = makeEnv({ data, ...over });
  env.video = video(over.video);
  env.sent = [];
  const pick = async (runId, label) => {
    if (label === 'none') return { versionId: null, view: { entries: [] } };
    env.data = { ...env.data, versionId: 'ver_new', unplanned: 1, lines: env.data.lines.map((l, i) => (i === 0 ? { ...l, look: null, narration: 'Bilkul nayi baat yahan se shuru.' } : l)) };
    env.approved = false;
    return { versionId: 'ver_new', versionNo: 4, waitingFor: null, view: { entries: [{ label: 'A', providerLabel: 'Gemini' }, { label: 'B', providerLabel: 'OpenRouter' }] } };
  };
  const plan = async () => { env.data = { ...env.data, unplanned: 0, lines: env.data.lines.map((l) => ({ ...l, look: l.look ?? 'face' })) }; return { planned: 1, pickId: 'pck_1' }; };
  const answers = { draft: async () => ({ rev: 3, dirty: false, stale: false }), draftReset: async () => ({ rev: 4 }), comparePlan: async () => PLAN, compareRuns: async () => [], compareStart: async () => ({ runId: 'acr_1' }), compareRun: async () => RUN(), comparePick: pick, plan, ...over.answers };
  const calls = Object.fromEntries(Object.entries(answers).map(([name, fn]) => [name, async (...args) => { env.sent.push([name, ...args]); return fn(...args); }]));
  env.ctl = createScriptController({
    id: 'cnt_1', calls, redraw: () => {}, timers: { set: (fn) => setTimeout(fn, 0), clear: clearTimeout }, go: () => {}, pollMs: 1, maxPolls: 1,
    load: async () => ({ looks: clone(env.data), approved: env.approved, scheduled: env.scheduled, video: env.video }),
  });
  env.did = (name) => env.sent.filter(([n]) => n === name);
  await env.ctl.start();
  await settle();
  return env;
}
const opened = async (over) => { const env = await world(over); await env.ctl.twoOpen(); return env; };
const answered = async (over) => { const env = await opened(over); await env.ctl.twoAsk(); return env; };

test('opening only looks who is free; both AIs are asked on his press; a run he left is shown again and not paid for twice', async () => {
  const env = await opened();
  assert.deepEqual(env.sent.map(([n]) => n), ['comparePlan', 'compareRuns']);
  assert.equal(env.ctl.ui.two.phase, 'ready');
  assert.equal(env.ctl.takeFocus(), '[data-hold="twop"]');
  await env.ctl.twoAsk();
  assert.deepEqual(env.did('compareStart'), [['compareStart', { task: 'script', contentId: 'cnt_1' }]]);
  assert.equal(env.ctl.ui.two.phase, 'results');
  const back = await opened({ answers: { compareRuns: async () => [{ id: 'acr_1', status: 'ready' }] } });
  assert.deepEqual([back.ctl.ui.two.phase, back.did('compareStart').length], ['results', 0]);
  back.ctl.twoMore();
  assert.deepEqual([back.ctl.ui.two.phase, back.did('compareStart').length], ['ready', 0], 'new ones are asked for on the next press, not on this one');
  const phone = await opened({ data: { ...clone(FIXTURE.data), canWrite: false } });
  assert.equal(phone.sent.filter(([n]) => n.startsWith('compare')).length, 0);
});

test('one is used only after the question; then the video is read again, its lines get looks, and he hears who wrote it', async () => {
  const env = await answered({ approved: true });
  env.ctl.twoTake('A');
  assert.equal(env.ctl.ui.two.take, 'A');
  assert.equal(env.ctl.takeFocus(), '[data-hold="two"]');
  assert.equal(askingOf(env.ctl.ui), 'two');
  env.ctl.twoKeep();
  assert.deepEqual([env.ctl.ui.two.take, env.did('comparePick').length], [null, 0]);
  assert.equal(env.ctl.takeFocus(), '[data-two-take="A"]');
  env.ctl.twoTake('A');
  await env.ctl.twoConfirm();
  assert.deepEqual(env.did('comparePick'), [['comparePick', 'acr_1', 'A']]);
  assert.equal(env.ctl.state.lines[0].narration, 'Bilkul nayi baat yahan se shuru.');
  assert.equal(env.did('plan').length, 1, 'the new lines get their looks');
  assert.equal(env.ctl.ui.two.phase, '');
  assert.ok(env.ctl.ui.two.message.startsWith('New script 1 is in use now. Gemini wrote it.') && env.ctl.ui.two.message.includes(O.okBack.trim()));
  assert.equal(env.ctl.ui.tell.at, null, 'nothing was wrong: he is not asked');
});

test('the video changed while the question stood: it is asked again with what is at stake now', async () => {
  const env = await answered();
  env.ctl.twoTake('B');
  env.approved = true;
  await env.ctl.twoConfirm();
  assert.equal(env.did('comparePick').length, 0);
  assert.deepEqual([env.ctl.ui.two.take, env.ctl.ui.two.error, env.ctl.ui.two.busy], ['B', O.changed, false]);
  await env.ctl.twoConfirm();
  assert.equal(env.did('comparePick').length, 1);
});

test('changes in Edit that are not saved stop it before the script is replaced; "None of these" is free of that', async () => {
  const env = await answered({ answers: { draft: async () => ({ rev: 3, dirty: true, stale: false }) } });
  env.ctl.twoTake('A');
  await env.ctl.twoConfirm();
  assert.deepEqual([env.did('comparePick').length, env.ctl.ui.two.error, env.ctl.ui.two.toEdit, env.ctl.ui.two.busy], [0, O.unsaved, 'cnt_1', false]);
  assert.ok(String(twoView(env.ctl.state, env.ctl.ui.two)).includes('href="#/edit/cnt_1"'));
  env.ctl.twoKeep();
  await env.ctl.twoNone();
  assert.equal(env.did('comparePick').length, 1);
});

test('none of these: his script stays, that is his verdict, and he may say what was wrong', async () => {
  const env = await answered();
  const before = env.ctl.state.versionId;
  await env.ctl.twoNone();
  assert.deepEqual(env.did('comparePick'), [['comparePick', 'acr_1', 'none']]);
  assert.equal(env.ctl.state.versionId, before);
  assert.deepEqual([env.ctl.ui.two.phase, env.ctl.ui.two.message, env.ctl.ui.tell.at], ['', T.doneNone, 'two']);
});

test('a refused pick says why and keeps the sheets; a reply that got lost is looked up, not sent twice', async () => {
  const refused = await answered({ answers: { comparePick: async () => { throw apiError('This video is already posted.', { status: 409 }); } } });
  refused.ctl.twoTake('A');
  await refused.ctl.twoConfirm();
  assert.deepEqual([refused.ctl.ui.two.phase, refused.ctl.ui.two.error, refused.ctl.ui.two.busy], ['results', 'This video is already posted.', false]);
  let runs = 0;
  const lost = await answered({ answers: { compareRun: async () => { runs += 1; return runs === 1 ? RUN() : RUN({ status: 'decided', pickedLabel: 'A' }); }, comparePick: async () => { throw Object.assign(new Error('Failed to fetch'), { status: 0 }); } } });
  lost.ctl.twoTake('A');
  await lost.ctl.twoConfirm();
  assert.equal(lost.did('comparePick').length, 1);
  assert.equal(lost.ctl.ui.two.message, 'New script 1 is in use now.');
});

test('closing stops the wait and the run goes on; a script that failed cannot be used', async () => {
  const env = await opened({ answers: { compareRun: async () => RUN({ status: 'running', entries: [] }) } });
  const asking = env.ctl.twoAsk();
  await settle();
  assert.equal(env.ctl.ui.two.phase, 'writing');
  env.ctl.twoClose();
  await asking;
  assert.equal(env.ctl.ui.two.phase, '');
  assert.equal(env.ctl.takeFocus(), '[data-two="open"]');
  const half = await answered({ answers: { compareRun: async () => RUN({ entries: [script('A', ['x']), script('B', [], { outcome: 'failed', preview: null, error: 'x' })] }) } });
  half.ctl.twoTake('B');
  assert.equal(half.ctl.ui.two.take, null);
});

test('the presses: each control has its action, keeps the focus, and Escape means keep mine', async () => {
  const el = (dataset) => ({ dataset, disabled: false });
  assert.deepEqual(['open', 'close', 'ask', 'more', 'again', 'none', 'confirm', 'cancel'].map((v) => clickAction(el({ two: v })).type), ['twoOpen', 'twoClose', 'twoAsk', 'twoMore', 'twoAgain', 'twoNone', 'twoConfirm', 'twoKeep']);
  assert.deepEqual(clickAction(el({ twoTake: 'A' })), { type: 'twoTake', label: 'A' });
  assert.equal(focusSelector(el({ twoTake: 'A' })), '[data-two-take="A"]');
  assert.equal(focusSelector(el({ two: 'none' })), '[data-two="none"]');
  const env = await answered();
  runAction(env.ctl, { type: 'twoTake', label: 'A' });
  const act = keyAction({ key: 'Escape' }, { menuOpen: false, asking: askingOf(env.ctl.ui) });
  assert.equal(act?.type, 'twoKeep');
  runAction(env.ctl, act);
  assert.equal(env.ctl.ui.two.take, null);
});

// ---- the same controller on the app's real routes; the two AIs are made up ----

for (const shut of [false, true]) test(`on the real routes: two scripts are written, one is used with its looks, and the old one stays in the earlier versions${shut ? '; also for a video that Edit cannot open' : ''}`, async (t) => {
  resetAllCircuits();
  clearProviderHealth();
  const f = setup();
  const settings = settingsFor(f.db, { ai: { cacheResponses: false }, audience: { language: 'hinglish' } });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key']);
  registerAiCompare(f.router, { db: f.db, secrets, getSettings: () => settings });
  registerEditor(f.router, { db: f.db, getSettings: () => settings });
  const id = f.item.id;
  const made = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
  const reply = (data) => () => json(200, { model: 'x', choices: [{ message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', reply(made)], ['openrouter.ai', reply({ ...made, youtube: { ...made.youtube, title: 'Another title' } })]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const api = async (method, path, body) => {
    if (method === 'GET' && path === `/api/content/${id}`) return { ...contentDetail(f.db, id), working: isWorking(f.db, id) };
    const r = await call(f.router, method, path, body);
    if (r.body.ok) return r.body.data;
    throw Object.assign(new Error(r.body.error.message), { ...r.body.error, status: r.status });
  };
  const ctl = createScriptController({ id, load: () => loadScript(api, id), calls: scriptApi(api), redraw: () => {}, timers: { set: (fn) => setTimeout(fn, 5), clear: clearTimeout }, go: () => {}, pollMs: 1, maxPolls: 1 });
  if (shut) { // the marks for speaking belong to other words, as on a video from before Edit checked them
    const { id: at, package: pkg } = currentVersion(f.db, id);
    f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, delivery: { cue: 'quite other words' } })) }), at);
    await assert.rejects(api('GET', `/api/content/${id}/editor`), { status: 422 });
  }
  await ctl.reload();
  await ctl.twoOpen();
  assert.equal(ctl.ui.two.phase, 'ready', JSON.stringify(ctl.ui.two));
  assert.equal(fetch.requests.length, 0, 'no AI before his press');
  const asking = ctl.twoAsk();
  await settle();
  await runCompareJob({ db: f.db, secrets, settings, runId: f.db.get('SELECT id FROM ai_compare_runs').id, order: (list) => list });
  await asking;
  assert.equal(ctl.ui.two.phase, 'results', JSON.stringify(ctl.ui.two));
  const before = currentVersion(f.db, id);
  const versions = f.versions();
  const { news } = sheetsOf(ctl.ui.two.run, ctl.state);
  assert.deepEqual(news.map((s) => s.name), [made.youtube.title, 'Another title']);
  ctl.twoTake('B');
  assert.equal(f.versions(), versions, 'nothing is written before his Yes');
  await ctl.twoConfirm();
  assert.equal(ctl.ui.two.error, '');
  assert.equal(f.versions(), versions + 1);
  assert.deepEqual(ctl.state.lines.map((l) => l.narration), news[1].lines.map((l) => l.parts.map((p) => p.text).join(' ')), 'the script on the page is the sheet he picked');
  assert.match(ctl.ui.two.message, /^New script 2 is in use now\. OpenRouter/);
  assert.ok(ctl.state.video.versions.some((v) => v.id === before.id), 'the script he had is in the pile');
  assert.equal(f.db.get('SELECT status, picked_label FROM ai_compare_runs').picked_label, 'B');
});
