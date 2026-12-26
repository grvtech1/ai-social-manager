// UI3, Script screen, "Other ways" to say a line: which lines get the button, what he reads before he asks (who, what it costs, why not), the
// answers beside his line (new words marked, left-out words named, a changed figure first), and when one press is enough.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { videoOf } from '../public/v5/features/script/versions.model.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { scriptApi } from '../public/v5/features/script/script.api.js';
import { noAnswer, planWords, whyNot } from '../public/v5/features/script/compare.model.js';
import { askOf, fitsLine, mayAsk, mustAsk, takeQuestion, waysOf, WAYS_QUIET } from '../public/v5/features/script/ways.model.js';
import { AIS as A, WAYS as W } from '../public/v5/strings/en.script-tries.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const detail = (over = {}) => ({ item: { state: 'scripted', ...over.item }, versions: [], approvals: [], ...over });
const stateOf = ({ data = {}, video = detail(), approved = false, scheduled = false } = {}) => fromLooks({ ...DATA, ...data }, { approved, scheduled, video: videoOf(video) });
const provider = (id, name, whyCode = null) => ({ id, name, model: 'x', eligible: whyCode === null, whyCode, why: whyCode });
const PLAN = { canRun: true, calls: 2, geminiCalls: 1, extraCalls: 0, usd: 0, notice: 'x', providers: [provider('gemini', 'Gemini'), provider('openrouter', 'OpenRouter')] };
const OWN = 'India mein free hai, bina subscription.';
const answer = (label, narration, over = {}) => ({ label, outcome: 'ok', factProblems: 0, checks: [], preview: { narration, visualType: 'title', visualText: 'x', bullets: [], why: 'y' }, error: null, ...over });
const RUN = { id: 'acr_1', status: 'ready', subject: { kind: 'scene', sceneNo: 4, before: OWN, ask: 'x' }, entries: [
  answer('A', 'India mein yeh free hai, subscription nahi chahiye.'),
  answer('B', 'India mein ab 500 rupaye ka hai.', { factProblems: 2, checks: ['“500 rupaye” is not in your line: these words add it.', 'Your line says “bina”. These words do not: check that they still mean the same.', 'game changer → naya tareeka', 'narration rhythm (spread 0.10) → Mix lengths', 'claim c9 is not in this video: it is left out'] }),
] };
const page = (state, ways) => String(scriptView(state, { ways: { ...WAYS_QUIET, ...ways } }, { id: 'cnt_1' }));
const line = (state, id) => state.lines.find((l) => l.lineId === id);

test('the button is on the lines an AI may write again; a line with his own clip says why not; no button on the rest', () => {
  const state = stateOf();
  assert.deepEqual(state.lines.map((l) => mayAsk(state, l)), ['no', 'yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'no'], 'not the hook, not the call to action');
  const clip = stateOf({ video: detail({ version: { package: { scenes: [{ id: 's3', visual: { type: 'media' } }] } } }) });
  assert.equal(mayAsk(clip, line(clip, 's3')), 'clip');
  assert.ok(page(clip, {}).includes(W.ownClip));
  for (const shut of [stateOf({ video: detail({ finishedVideo: true }) }), stateOf({ video: detail({ item: { state: 'published' } }) }), stateOf({ video: detail({ item: { state: 'uploading' } }) }), stateOf({ video: { item: null } }), stateOf({ data: { lineVoice: 'own' } }), stateOf({ data: { lineVoice: 'baked' } }), stateOf({ data: { canWrite: false } })]) {
    assert.ok(shut.lines.every((l) => mayAsk(shut, l) === 'no'));
    assert.doesNotMatch(page(shut, {}), /data-ways-open/);
  }
  assert.equal(page(state, {}).match(/data-ways-open/g).length, 6);
});

test('what is asked: the slip he picked, his own words, or both; nothing and too much are said before any call', () => {
  assert.equal(askOf({ pick: 'short', own: '' }).text, W.picks[0].ask);
  assert.equal(askOf({ pick: '', own: '  give an example ' }).text, 'give an example');
  assert.equal(askOf({ pick: 'short', own: 'give an example' }).text, `${W.picks[0].ask} give an example`);
  assert.deepEqual(askOf({ pick: '', own: ' x ' }), { ok: false, text: '', error: W.askEmpty });
  assert.equal(askOf({ pick: '', own: 'x'.repeat(501) }).ok, false);
  assert.ok(W.picks.every((p) => /every figure, every name and every "not"/.test(p.ask)));
});

test('before he asks: who writes, that it costs nothing, and that his words go through another company', () => {
  assert.deepEqual(planWords(PLAN, W.sent), { who: 'Gemini and OpenRouter', n: 2, cost: 'This costs nothing: 2 free AI calls. OpenRouter belongs to another company, so your line and your request go through its server.' });
  assert.equal(planWords({ ...PLAN, notice: null }, W.sent).cost, 'This costs nothing: 2 free AI calls.');
  const html = page(stateOf(), { line: 's4', phase: 'ready', plan: PLAN, own: '<b>' });
  assert.ok(html.includes('Gemini and OpenRouter each write one way. This costs nothing: 2 free AI calls.'));
  assert.ok(html.includes('Write 2 other ways'));
  assert.ok(html.includes('value="&lt;b&gt;"'), 'his words are escaped');
});

test('why it cannot run: what is missing, each AI that could take part, and the way to Settings', () => {
  const plan = { canRun: false, providers: [provider('gemini', 'Gemini'), provider('openrouter', 'OpenRouter', 'no_key'), provider('groq', 'Groq', 'private'), provider('agentrouter', 'AgentRouter', 'off')] };
  assert.deepEqual(whyNot(plan), ['This needs two free AIs, and only Gemini is ready now.', 'OpenRouter has no key yet.'], 'an AI that may never see private work is not named');
  assert.equal(whyNot({ providers: [provider('gemini', 'Gemini', 'quota'), provider('openrouter', 'OpenRouter', 'busy')] })[0], 'This needs two free AIs, and none is ready now.');
  assert.deepEqual(whyNot({ providers: [provider('gemini', 'Gemini', 'free_off')] }), [A.why.free_off]);
  assert.match(page(stateOf(), { line: 's4', phase: 'cannot', plan }), /<li>OpenRouter has no key yet\.<\/li>.*href="#\/settings\/ai"/s);
});

test('an answer fits only the words it was written for, also when the line is long', () => {
  assert.equal(fitsLine(RUN, { narration: OWN }), true);
  assert.equal(fitsLine(RUN, { narration: `${OWN} Aur kuch.` }), false);
  const long = 'x '.repeat(200).trim();
  assert.equal(fitsLine({ subject: { before: `${long.slice(0, 299).trimEnd()}…` } }, { narration: long }), true);
  assert.equal(fitsLine({ subject: null }, { narration: OWN }), false);
});

test('an answer beside his line: new words marked, his words that are gone named, a changed figure and a lost "not" first', () => {
  const [a, b] = waysOf(RUN, { narration: OWN });
  assert.deepEqual(a.parts.filter((p) => !p.same).map((p) => p.text), ['yeh', 'nahi chahiye.']);
  assert.deepEqual(a.left, ['bina']);
  assert.deepEqual([a.facts, a.notes, a.same, a.error], [[], [], false, '']);
  assert.equal(b.facts.length, 2);
  assert.deepEqual(b.notes, ['This sounds like an AI: "game changer"'], 'the rhythm of one line and a claim number say nothing to him');
  assert.equal(waysOf({ entries: [answer('A', OWN)] }, { narration: OWN })[0].same, true);
});

test('an AI that gave nothing: said in plain words, no codes', () => {
  assert.deepEqual(['busy (HTTP 503)', 'free daily quota used up', 'no response in time', 'JSON parse failed'].map((error) => noAnswer({ error })), [A.none.busy, A.none.quota, A.none.late, A.none.other]);
  assert.equal(waysOf({ entries: [{ label: 'A', outcome: 'failed', error: 'busy (HTTP 503)', checks: null, preview: null }] }, { narration: OWN })[0].error, A.none.busy);
});

test('one press is enough when nothing is lost by it; an OK, a post, a paid or saved voice, or a changed figure is asked first', () => {
  const [a, b] = waysOf(RUN, { narration: OWN });
  assert.equal(mustAsk(stateOf(), a), false);
  assert.equal(mustAsk(stateOf(), b), true);
  assert.equal(mustAsk(stateOf({ approved: true }), a), true);
  assert.equal(mustAsk(stateOf({ data: { lineVoice: 'paid' } }), a), true);
  assert.equal(mustAsk(stateOf({ data: { lineVoice: 'something new' } }), a), true);
  const q = takeQuestion(stateOf({ approved: true, scheduled: true }), b);
  assert.equal(q.title, 'Take way 2?');
  assert.match(q.why, /^“500 rupaye” is not in your line: these words add it\. Your line says “bina”.*The OK is taken back\..*Your scheduled post will stop\.$/s);
});

test('the answers on the page: strips under the line, no AI named, the question on the strip it is about', () => {
  const html = page(stateOf(), { line: 's4', phase: 'results', plan: PLAN, run: RUN });
  assert.match(html, /<b class="ways-n">Way 1<\/b>.*<mark>yeh<\/mark>.*<b class="ways-n">Way 2<\/b>/s);
  assert.ok(html.includes('Left out of your line: bina'));
  assert.ok(html.includes(W.facts));
  assert.doesNotMatch(html.slice(html.indexOf('class="ways"'), html.indexOf('data-ways="more"')), /gemini|openrouter/i);
  const asked = page(stateOf({ approved: true }), { line: 's4', phase: 'results', plan: PLAN, run: RUN, take: 'B' });
  assert.match(asked, /data-ways-take="A".*Take way 2\?.*data-ways="confirm"/s);
  assert.doesNotMatch(asked, /data-ways-take="B"/);
  const moved = page(stateOf(), { line: 's5', phase: 'results', plan: PLAN, run: RUN });
  assert.ok(moved.includes(W.old), 'the line has other words by now');
  assert.doesNotMatch(moved, /data-ways-take/);
});

test('Undo stands on the line while the script is still the one it made; while the line is edited by hand there is no second button', () => {
  const state = stateOf();
  const done = { line: 's4', old: 'x', versionId: state.versionId, dropped: false, message: 'Words saved.', undo: true };
  assert.match(page(state, { done }), /<b>Words saved\.<\/b><\/span><button[^>]*data-ways="undo"/);
  assert.doesNotMatch(page(state, { done: { ...done, versionId: 'ver_other' } }), /data-ways="undo"/);
  const editing = String(scriptView(state, { editLine: 's4', editText: 'x' }, { id: 'cnt_1' }));
  assert.equal(editing.match(/data-ways-open/g).length, 5);
});

test('the calls: the plan and the runs of one line, a start with his request, one run', async () => {
  const seen = [];
  const calls = scriptApi(async (...args) => { seen.push(args); return {}; });
  const query = { task: 'scene', contentId: 'cnt_1', target: 's4' };
  await calls.comparePlan(query);
  await calls.compareRuns({ task: 'script', contentId: 'cnt_1' });
  await calls.compareStart({ ...query, instructions: 'shorter' });
  await calls.compareRun('acr_1');
  assert.deepEqual(seen, [
    ['GET', '/api/ai/compare/plan?task=scene&contentId=cnt_1&target=s4'], ['GET', '/api/ai/compare/runs?task=script&contentId=cnt_1'],
    ['POST', '/api/ai/compare', { ...query, instructions: 'shorter' }], ['GET', '/api/ai/compare/acr_1'],
  ]);
});
