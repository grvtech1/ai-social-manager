// UI3, Script screen, "What was wrong?": offered where he changed something himself, five answers or his own words, kept with the video; the rule the
// app could learn is shown in words and used only after "Yes, remember"; a rule that changes a setting says which, and Undo puts it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiError, clone, FIXTURE, makeEnv, settle } from './v5-script-ctl-helpers.js';
import { call, setup, WORDS } from './line-edit-helpers.js';
import { contentDetail } from '../src/content/store.js';
import { getSettings } from '../src/core/settings.js';
import { CHIPS } from '../src/learning/decoder-seed.js';
import { RULES, rulesForTag, TAGS } from '../src/learning/registry.js';
import { registerLearning } from '../src/web/api-learning.js';
import { loadScript, scriptApi } from '../public/v5/features/script/script.api.js';
import { createScriptController } from '../public/v5/features/script/script.controller.js';
import { clickAction, focusSelector } from '../public/v5/features/script/script.events.js';
import { keptWords, notRemembered, rememberedText, rulesOf, TELL_QUIET } from '../public/v5/features/script/tell.model.js';
import { tellView } from '../public/v5/features/script/tell.view.js';
import { TELL as T } from '../public/v5/strings/en.script-tries.js';

const STORY = { key: 'story.keep_lines', text: 'server words', kind: 'prompt' };
const LONGEST = { key: 'length.max_88', text: 'server words', kind: 'setting' };
const planned = () => { const data = clone(FIXTURE.data); data.lines = data.lines.map((l) => ({ ...l, look: l.look ?? 'face' })); data.unplanned = 0; return data; };

/** The Script controller in the fake world, with one line already saved by hand (so the slip is offered on it). */
async function world(answers = {}) {
  const env = makeEnv({ data: planned() });
  env.sent = [];
  const all = {
    lineEdit: async () => ({ queued: true, dropped: [] }), feedback: async () => ({ feedback: { id: 'fb_1' }, ask: null, suggestions: [] }),
    feedbackPick: async () => ({ feedback: { id: 'fb_1' }, suggestions: [STORY, LONGEST] }), rules: async () => ({ rules: [] }),
    ruleYes: async (key) => ({ rule: { key, status: 'confirmed', value: key === 'length.max_88' ? { before: 60, after: 88 } : null } }), ruleUndo: async () => ({ rule: {} }), ...answers,
  };
  const calls = Object.fromEntries(Object.entries(all).map(([name, fn]) => [name, async (...args) => { env.sent.push([name, ...args]); return fn(...args); }]));
  env.ctl = createScriptController({ id: 'cnt_1', calls, redraw: () => {}, timers: { set: () => 1, clear: () => {} }, go: () => {}, pollMs: 1, maxPolls: 1, load: async () => ({ looks: clone(env.data), approved: false, scheduled: false, video: null }) });
  await env.ctl.start();
  await settle();
  env.change = async (lineId = 's4') => { env.ctl.openEdit(lineId); env.ctl.editInput('Bilkul alag line yahan.'); env.ctl.saveEdit(); await env.ctl.confirmEdit(); };
  await env.change();
  env.asked = () => env.sent.filter(([n]) => n !== 'lineEdit');
  return env;
}

test('it is offered on the line he changed, takes no focus, and after "Not now" does not come back', async () => {
  const env = await world();
  assert.equal(env.ctl.ui.tell.at, 's4');
  assert.equal(env.ctl.takeFocus(), '[data-edit="s4"]', 'the focus went back to Edit words, not to the slip');
  assert.equal(env.asked().length, 0, 'nothing is sent by offering it');
  env.ctl.tellLater();
  assert.equal(env.ctl.ui.tell.at, null);
  await env.change('s5');
  assert.equal(env.ctl.ui.tell.at, null);
});

test('one press on an answer: kept, then its subject; the rules come in words, one that he uses already or said no to is not asked again', async () => {
  const env = await world({ rules: async () => ({ rules: [{ key: 'story.keep_lines', status: 'confirmed' }] }) });
  env.ctl.tellType('  the price line ');
  await env.ctl.tellSay('story');
  assert.deepEqual(env.asked().slice(0, 2), [['feedback', 'cnt_1', { rating: 'down', text: 'the price line' }], ['feedbackPick', 'fb_1', 'story']]);
  const { step, kept, rules } = env.ctl.ui.tell;
  assert.deepEqual([step, kept], ['rules', 'Something is missing: the price line']);
  assert.deepEqual(rules.map((r) => [r.text, r.state]), [[T.rules['story.keep_lines'], 'had'], [T.rules['length.max_88'], 'open']]);
  assert.equal(rules[1].note, 'This changes a setting at once: The longest video, in seconds. Undo puts it back.');
  assert.deepEqual(rulesOf([STORY, LONGEST], { rules: [{ key: 'length.max_88', status: 'refuted' }] }).map((r) => r.key), ['story.keep_lines']);
  assert.equal(rulesOf([{ key: 'new.rule', text: 'A new one.', kind: 'prompt' }], null)[0].text, 'A new one.');
});

test('nothing is remembered before his Yes; Yes says what a setting was and is; Undo takes it back', async () => {
  const env = await world();
  await env.ctl.tellSay('story');
  assert.equal(env.sent.filter(([n]) => n === 'ruleYes').length, 0);
  await env.ctl.tellYes(1);
  assert.deepEqual(env.sent.at(-1), ['ruleYes', 'length.max_88']);
  assert.equal(env.ctl.ui.tell.rules[1].message, 'Remembered. The longest video, in seconds: 60 before, 88 now.');
  assert.equal(env.ctl.takeFocus(), '[data-tell-undo="1"]');
  await env.ctl.tellUndo(1);
  assert.deepEqual(env.sent.at(-1), ['ruleUndo', 'length.max_88']);
  assert.deepEqual([env.ctl.ui.tell.rules[1].state, env.ctl.ui.tell.rules[1].message, env.ctl.ui.tell.rules[0].state], ['no', T.undone, 'open']);
  env.ctl.tellClose();
  await env.change('s5');
  assert.equal(env.ctl.ui.tell.at, 's5', 'closing after an answer is not "Not now"');
});

test('his own words the app cannot sort: kept, then he picks what they are about; the answer is not kept twice', async () => {
  const env = await world({ feedback: async () => ({ feedback: { id: 'fb_1' }, ask: { question: 'x', chips: [] }, suggestions: [] }) });
  await env.ctl.tellSay();
  assert.equal(env.ctl.ui.tell.error, T.empty);
  env.ctl.tellType('kuch jama nahi');
  await env.ctl.tellSay();
  assert.equal(env.ctl.ui.tell.step, 'sort');
  await env.ctl.tellSay('literal');
  assert.deepEqual(env.asked().map(([n]) => n), ['feedback', 'feedbackPick', 'rules']);
  assert.equal(env.ctl.ui.tell.kept, 'Picture does not fit: kuch jama nahi');
});

test('when the subject could not be sent, a second press sends only that; an answer that suggests nothing says thank you', async () => {
  let down = true;
  const env = await world({ feedbackPick: async () => { if (down) throw apiError('The app did not answer'); return { suggestions: [] }; } });
  await env.ctl.tellSay('story');
  assert.equal(env.ctl.ui.tell.error, 'Your answer was not kept. The app did not answer');
  down = false;
  await env.ctl.tellSay('story');
  assert.deepEqual(env.asked().map(([n]) => n), ['feedback', 'feedbackPick', 'feedbackPick']);
  assert.ok(String(tellView(env.ctl.ui.tell, 's4')).includes(T.thanks));
});

test('a Yes that changes nothing says why, in his words, and can be pressed again', async () => {
  const env = await world({ ruleYes: async () => { throw apiError('Already as far as it goes (1; limits 1 to 1.05)', { status: 409 }); } });
  await env.ctl.tellSay('pace_down');
  await env.ctl.tellYes(0);
  assert.deepEqual([env.ctl.ui.tell.rules[0].state, env.ctl.ui.tell.rules[0].message], ['open', T.far]);
  assert.equal(notRemembered('Not confirmed: a word is cut'), T.worse);
  assert.equal(notRemembered('The app did not answer.'), 'Nothing was changed. The app did not answer.');
  assert.equal(rememberedText({ key: 'story.keep_lines', value: null }), T.done);
});

test('the words: every rule an answer can suggest is said here, a rule that sets something names it, and the five answers are real subjects', () => {
  for (const { tag } of T.tags) assert.ok(TAGS[tag] && rulesForTag(tag).length, tag);
  assert.equal(T.tags.length, 5);
  for (const [key, rule] of Object.entries(RULES).filter(([, r]) => r.from.length)) {
    assert.ok(T.rules[key], `words for ${key}`);
    if (['setting', 'param'].includes(rule.kind)) assert.ok(T.settings[key], `the setting of ${key}`);
  }
  assert.equal(keptWords('pace_down', ''), 'Too fast');
  assert.equal(keptWords('', ' x '), 'x');
});

test('the choices the server offers for unsure words are simple English too', () => {
  const words = Object.values(CHIPS).flatMap((c) => [c.question, ...c.chips.map(([, label]) => label)]).join(' ');
  assert.doesNotMatch(words, /\b(?:kis|mein|hai|lagi|tez|dheem\w*|kahani|gayab|awaaz|achha|jod|upar)\b/i);
  for (const [tag] of Object.values(CHIPS).flatMap((c) => c.chips)) assert.ok(TAGS[tag], tag);
});

test('the slip stands only where he changed something; its words are escaped; each control has its action', () => {
  const tell = { ...TELL_QUIET, at: 's4', free: true, own: '"><b>' };
  assert.equal(String(tellView(tell, 's5')), '');
  assert.equal(String(tellView(TELL_QUIET, null)), '');
  const html = String(tellView(tell, 's4'));
  assert.equal(html.match(/data-tell-tag=/g).length, 5);
  assert.ok(html.includes('value="&quot;&gt;&lt;b&gt;"'));
  const el = (dataset) => ({ dataset, disabled: false });
  assert.deepEqual([el({ tell: 'say' }), el({ tell: 'later' }), el({ tell: 'close' }), el({ tellTag: 'story' }), el({ tellYes: '0' }), el({ tellUndo: '1' }), el({ tellYes: 'x' })].map(clickAction),
    [{ type: 'tellSay' }, { type: 'tellLater' }, { type: 'tellClose' }, { type: 'tellSay', tag: 'story' }, { type: 'tellYes', index: 0 }, { type: 'tellUndo', index: 1 }, null]);
  assert.equal(focusSelector(el({ tellYes: '0' })), '[data-tell-yes="0"]');
});

test('the slip is one row of answers; the free line is behind the last one, and what he typed there is kept', async () => {
  const closed = String(tellView({ ...TELL_QUIET, at: 's4' }, 's4'));
  assert.ok(!closed.includes('tell-own') && !closed.includes('data-tell="say"') && closed.includes('data-tell="free"') && closed.includes('aria-expanded="false"'));
  const open = String(tellView({ ...TELL_QUIET, at: 's4', free: true, own: 'too many names' }, 's4'));
  assert.ok(open.includes('value="too many names"') && open.includes('data-tell="say"') && open.includes('aria-expanded="true"'));
});

test('his own words after an answer whose subject did not go through are sent as they are; a lost reply is not called a no', async () => {
  let picks = 0;
  const env = await world({ feedbackPick: async () => { picks += 1; throw apiError('The app is busy', { status: 409 }); } });
  await env.ctl.tellSay('length');
  assert.ok(env.ctl.ui.tell.error.includes('The app is busy'));
  env.ctl.tellType('too many names');
  await env.ctl.tellSay('');
  assert.equal(picks, 1);
  assert.equal(env.sent.filter(([n]) => n === 'feedback').at(-1)[2].text, 'too many names');
  assert.ok(!/Cannot read|undefined|null/.test(env.ctl.ui.tell.error), env.ctl.ui.tell.error);

  const lost = await world({ ruleYes: async () => { throw Object.assign(new Error('Failed to fetch'), { status: 0 }); } });
  await lost.ctl.tellSay('length');
  await lost.ctl.tellYes(0);
  assert.ok(!/Nothing was changed/.test(lost.ctl.ui.tell.rules[0].message) && lost.ctl.ui.tell.rules[0].message.length > 10, lost.ctl.ui.tell.rules[0].message);
});

test('what he began to write goes along when he changes another line', async () => {
  const env = await world();
  env.ctl.tellFree();
  env.ctl.tellType('too many names');
  await env.change('s5');
  assert.deepEqual([env.ctl.ui.tell.at, env.ctl.ui.tell.free, env.ctl.ui.tell.own], ['s5', true, 'too many names']);
});

test('on the real routes: a line changed by hand, "Wrong length", the setting changes only on his Yes and is put back by Undo', async () => {
  const f = setup();
  registerLearning(f.router, { db: f.db });
  const id = f.item.id;
  const api = async (method, path, body) => {
    if (method === 'GET' && path === `/api/content/${id}`) return contentDetail(f.db, id);
    const r = await call(f.router, method, path, body);
    if (r.body.ok) return r.body.data;
    throw Object.assign(new Error(r.body.error.message), { ...r.body.error, status: r.status });
  };
  const ctl = createScriptController({ id, load: () => loadScript(api, id), calls: scriptApi(api), redraw: () => {}, timers: { set: () => 1, clear: () => {} }, go: () => {}, pollMs: 1, maxPolls: 1 });
  await ctl.reload();
  ctl.openEdit('s2');
  ctl.editInput(WORDS);
  ctl.saveEdit();
  await ctl.confirmEdit();
  assert.equal(ctl.ui.tell.at, 's2');
  await ctl.tellSay('length');
  const kept = f.db.get("SELECT rating, tags_json FROM feedback WHERE content_id = ? AND source = 'box'", id);
  assert.equal(kept.rating, 'down');
  assert.deepEqual(JSON.parse(kept.tags_json).map((t) => t.tag), ['length']);
  const longest = () => getSettings(f.db).production.durationMaxSeconds;
  const before = longest();
  const at = ctl.ui.tell.rules.findIndex((r) => r.key === 'length.max_88');
  assert.ok(at >= 0);
  await ctl.tellYes(at);
  assert.equal(longest(), 88);
  assert.equal(ctl.ui.tell.rules[at].message, fmtChanged(before));
  await ctl.tellUndo(at);
  assert.equal(longest(), before);
  assert.equal(f.db.get("SELECT status FROM learned_rules WHERE key = 'length.max_88'").status, 'refuted');
});

const fmtChanged = (before) => `Remembered. The longest video, in seconds: ${before} before, 88 now.`;
