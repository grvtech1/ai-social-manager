// UI3 "Before the voice is made", point 4: AI clips too, or none. None is chosen at first and only his own press asks for some; the Kaggle minutes stand
// on every choice, in the question before the start, and again at the yes on the picture plan, in the same words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES } from '../src/cloud/ai-clips-rules.js';
import { costWords, kaggleTime, leftWords } from '../public/v5/core/kaggle-words.js';
import { chosenClips, clipChoices, voiceQuestion } from '../public/v5/features/make/start.model.js';
import { startView } from '../public/v5/features/make/start.view.js';
import { createStart } from '../public/v5/features/make/start.flow.js';
import { startLine } from '../public/v5/features/plan/plan.model.js';
import { START as S } from '../public/v5/strings/en.make-start.js';
import { CLIPS } from '../public/v5/strings/en.plan-watch.js';

const ID = 'cnt_clipsfixture1';
const CLIPS_OK = { ready: true, lines: 3, left: 1200, minutes: { wan: 87, ltx: 45, h3: 105, h3fast: 57 } };
const options = (aiClips) => ({
  engines: [{ id: 'kokoro', label: 'x', ownVoice: false, ready: true, missing: [], estimate: { chars: 640, minutes: 1 } }],
  elevenlabsCredits: null, humanOnly: false, status: { started: false, steps: [] }, voiceRun: null, ...(aiClips ? { aiClips } : {}),
});
const DETAIL = { item: { id: ID, state: 'scripted' }, version: { id: 'ver_1', package: {} } };
const MAKE = { id: ID, canWrite: true, voice: { assetId: null } };
const text = (m) => String(m).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the time of Kaggle reads like a person says it, and an unknown rest is never a number', () => {
  assert.deepEqual([34, 119, 120, 150, 1615, 0, -4].map(kaggleTime), ['34 min', '119 min', '2 hours', '2.5 hours', '27 hours', '0 min', '0 min']);
  assert.equal(leftWords(1615), 'You have about 27 hours left this week.');
  assert.equal(leftWords(0), CLIPS.used);
  for (const unknown of [null, undefined, NaN]) assert.equal(leftWords(unknown), CLIPS.leftUnknown);
  assert.equal(costWords({ minutes: 34, left: 1615 }), 'That is about 34 min. You have about 27 hours left this week.');
  assert.match(costWords({ minutes: 34, left: 20 }), /about 20 min left this week\. That may not be enough\.$/);
  assert.doesNotMatch(costWords({ minutes: 34, left: null }), /enough/);
});

test('none stands first; every model that is no trial has words here; each says the most clips and the most minutes', () => {
  const { list, why } = clipChoices(options(CLIPS_OK));
  assert.equal(why, '');
  assert.deepEqual(list.map((c) => c.id), ['', 'ltx', 'h3fast', 'h3']);
  assert.deepEqual(list.slice(1).map((c) => c.id).sort(), Object.values(ENGINES).filter((e) => !e.trial).map((e) => e.key).sort(), 'a new model needs its words here');
  assert.match(list[1].note, /At most 3 clips, about 45 min of your Kaggle hours\./);
  assert.match(clipChoices(options({ ...CLIPS_OK, lines: 1 })).list[1].note, /At most 1 clip, about 45 min/);
  for (const c of list) assert.doesNotMatch(`${c.name} ${c.note}`, /\{|undefined|NaN/);
});

test('where no clip can be made there is no choice, and one line says why; an answer without them shows nothing', () => {
  assert.equal(clipChoices(options(null)), null);
  assert.equal(clipChoices(options({ ...CLIPS_OK, ready: false, left: null })).why, S.clips.noSignIn);
  assert.equal(clipChoices(options({ ...CLIPS_OK, lines: 0 })).why, S.clips.noLine);
  assert.equal(clipChoices(options({ ...CLIPS_OK, left: 0 })).why, S.clips.used);
  assert.deepEqual(clipChoices(options({ ...CLIPS_OK, left: 0 })).list, []);
  assert.equal(clipChoices(options({ ...CLIPS_OK, left: null })).why, '', 'not known is no reason to refuse');
  assert.equal(chosenClips(clipChoices(options({ ...CLIPS_OK, left: 0 })), 'ltx'), null, 'a choice that is gone is not sent');
  assert.equal(chosenClips(clipChoices(options(CLIPS_OK)), 'wan'), null);
  assert.equal(chosenClips(null, 'ltx'), null);
});

test('the question names the clips, their minutes and what is left, and says when they start', () => {
  const voice = { id: 'kokoro', name: 'Ready-made AI voice', note: 'Free.', paid: false, credits: 0 };
  const opts = options(CLIPS_OK);
  const plain = voiceQuestion(voice, opts, DETAIL).lines.join(' ');
  assert.doesNotMatch(plain, /clip/i);
  const lines = voiceQuestion(voice, opts, DETAIL, chosenClips(clipChoices(opts), 'ltx')).lines.join(' ');
  assert.match(lines, /AI clips: at most 3, about 45 min of your Kaggle hours\. You have about 20 hours left this week\./);
  assert.match(lines, /They start only with your OK on the picture plan\./);
});

function flow(aiClips) {
  const calls = [];
  const call = async (method, path, body) => { calls.push([method, path, body]); return method === 'POST' ? {} : path.endsWith('/full-ai') ? options(aiClips) : DETAIL; };
  return { calls, posts: () => calls.filter(([m]) => m === 'POST'), start: createStart({ id: ID, call, reload: async () => {}, onChange: () => {}, timers: { setTimeout: () => 0, clearTimeout: () => {} } }) };
}
const tick = () => new Promise((r) => { setTimeout(r, 5); });

test('only his own press asks for clips: nothing chosen sends none, and the model he was asked about is the one sent', async () => {
  for (const [picked, sent] of [[null, null], ['h3fast', 'h3fast'], ['none', null]]) {
    const f = flow(CLIPS_OK);
    f.start.act('voice');
    await tick();
    const html = String(startView(f.start.state(), MAKE));
    assert.equal((html.match(/data-startclips=/g) ?? []).length, 4);
    assert.match(html, /data-startclips="none" checked/);
    if (picked) f.start.pickClips(picked);
    f.start.act('ask');
    if (sent) assert.match(text(startView(f.start.state(), MAKE)), /at most 3, about 57 min/);
    f.start.pickClips('h3'); // while the question is open the choice stands
    f.start.answer('go');
    await tick();
    assert.deepEqual(f.posts(), [['POST', `/api/content/${ID}/full-ai`, { voice: { engine: 'kokoro' }, aiClips: { engine: sent } }]]);
  }
});

test('no sign-in: one line with the way to Settings, and no choice', async () => {
  const f = flow({ ...CLIPS_OK, ready: false, left: null });
  f.start.act('voice');
  await tick();
  const html = String(startView(f.start.state(), MAKE));
  assert.doesNotMatch(html, /data-startclips/);
  assert.match(html, /href="#\/settings[^"]*"/);
  assert.match(text(html), /AI clips/);
});

test('the yes on the picture plan says the same: how many, about how many minutes, what is left', () => {
  const after = (aiClips) => ({ renders: false, aiClips: { engine: 'ltx', label: 'x', count: 2, leavesPc: true, ...aiClips }, waitsFor: null });
  assert.match(startLine(after({ minutes: 35, left: 1200 })), /2 AI clips on Kaggle.*That is about 35 min\. You have about 20 hours left this week\.$/);
  assert.match(startLine(after({ minutes: 35, left: null, again: true })), /asked for again\. That is about 35 min\./);
  assert.doesNotMatch(startLine(after({})), /That is about/, 'an answer without minutes says none');
  assert.doesNotMatch(startLine(after({ count: 0, minutes: 14, left: 9 })), /min/, 'no clip, no minutes');
});
