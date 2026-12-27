// Settings > AI (release 11): the one answer at the top (which AI writes his scripts, is it free, does it work) follows the app's own rule (src/ai/llm.js
// taskPick, availableFallbacks): the AI on this PC first, then the free AI picked for scripts, then the main AI, then the free AIs in order. Everything but the
// choice of the main AI stands behind "More options"; a link to a field or a switch in there opens it. Made-up data, no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ai as A } from '../public/v5/strings/en.ai.js';
import { writerOf, changesReader, switchOf } from '../public/v5/features/settings/ai.model.js';
import { answerText, aiView } from '../public/v5/features/settings/ai.view.js';
import { switchWords } from '../public/v5/features/settings/ai.words.js';
import { createEditStore, fieldHref, openModel, resolveTarget } from '../public/v5/features/settings/settings.model.js';
import { pageView } from '../public/v5/features/settings/settings.view.js';
import { createAiController } from '../public/v5/features/settings/ai.ctl.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';

const settings = (ai = {}) => ({ ai: { provider: 'gemini', gemini: { model: 'gemini-4-hydrogen', freeTier: true }, openaiCompatible: { model: 'gpt-6' }, local: { model: 'llama' }, freeFallbacks: true, fallbackChain: ['gemini', 'openrouter'], taskProviders: { script: 'gemini' }, ...ai } });
const keys = (...names) => new Set(names);
const live = { gemini: { status: 'ready', source: 'live', models: [{ id: 'gemini-4-hydrogen' }] } };
const said = (args) => answerText(writerOf({ legs: [], lists: {}, pause: null, ...args }));

test('the main AI writes when it is the free Gemini: free, and it works only when its key was really used', () => {
  assert.equal(said({ settings: settings(), keys: keys('gemini_api_key'), lists: live }), 'Gemini 4 Hydrogen writes your scripts. It is free, and its key works.');
  assert.equal(said({ settings: settings(), keys: keys('gemini_api_key') }), 'Gemini 4 Hydrogen writes your scripts. It is free, and its key is saved.');
  assert.match(said({ settings: settings({ gemini: { model: 'gemini-4-hydrogen', freeTier: false } }), keys: keys('gemini_api_key') }), /It costs money for every use/);
  assert.match(said({ settings: settings(), keys: null }), /is set to write your scripts\. Its key was not checked\./);
});

test('a paid main AI does not write the scripts while a free AI is picked for them: the answer names the one that writes', () => {
  const paid = settings({ provider: 'openai_compatible' });
  const w = writerOf({ settings: paid, keys: keys('gemini_api_key', 'openai_api_key'), legs: [], lists: {}, pause: null });
  assert.equal(w.kind, 'free');
  assert.equal(w.leg, 'gemini');
  assert.equal(w.instead, 'openai');
  assert.match(answerText(w), /^Gemini writes your scripts\. It is free, and its key is saved\. ChatGPT \(OpenAI\) is the main AI, but the free AI picked for scripts comes first\.$/);
  assert.equal(writerOf({ settings: settings({ provider: 'openai_compatible', freeFallbacks: false }), keys: keys('openai_api_key'), legs: [], lists: {}, pause: null }).kind, 'main');
  assert.equal(writerOf({ settings: settings({ provider: 'openai_compatible', taskProviders: { script: 'openrouter' } }), keys: keys('openrouter_api_key', 'openai_api_key'), legs: [], lists: {}, pause: null }).leg, 'openrouter');
});

test('what needs him is said first: no key at all, a missing key, a pause, a day that is used up', () => {
  assert.equal(writerOf({ settings: settings(), keys: keys(), legs: [], lists: {}, pause: null }).kind, 'stuck');
  assert.match(said({ settings: settings(), keys: keys() }), /^No AI can write a script now/);
  assert.match(said({ settings: settings(), keys: keys('openrouter_api_key') }), /^OpenRouter writes your scripts/);
  assert.equal(writerOf({ settings: settings({ provider: 'template' }), keys: keys(), legs: [], lists: {}, pause: null }).kind, 'none');
  assert.match(said({ settings: settings({ provider: 'local' }), keys: keys() }), /AI on this PC writes your scripts\. It is free, and nothing is sent/);
  const two = keys('gemini_api_key', 'openrouter_api_key');
  assert.equal(writerOf({ settings: settings(), keys: two, legs: [], lists: {}, pause: { model: 'gemini-4-hydrogen' } }).leg, 'gemini', 'the free Gemini is the first of the order even while the main one is skipped');
  assert.match(said({ settings: settings({ provider: 'template' }), keys: keys('gemini_api_key'), legs: [{ id: 'gemini', limitReached: true }] }), /has used up its free calls of today/);
});

async function drawn(s, { names = [], phone = false } = {}) {
  const request = async (method, path) => (path.startsWith('/api/secrets') ? names.map((name) => ({ name, configured: true })) : path.startsWith('/api/ai/models') ? { models: [{ id: 'gemini-4-hydrogen' }], source: 'live', keySet: true } : { legs: [] });
  const ctl = createAiController({ request, store: createEditStore({ settings: s, memory: {} }), phone: () => phone });
  await ctl.load();
  return ctl.view();
}

test('the first part is the answer and the one choice; the free AIs and the switches are in the second', async () => {
  const view = await drawn(settings(), { names: ['gemini_api_key'] });
  const main = String(aiView(view, { part: 'main' }));
  const more = String(aiView(view, { part: 'more' }));
  assert.ok(main.indexOf('id="ai-answer"') >= 0 && main.indexOf('id="ai-answer"') < main.indexOf('data-ai="choice"'));
  assert.doesNotMatch(main, /data-ai="flip"|ai-legs/);
  assert.match(more, /data-ai="flip"[\s\S]*data-ai="flip"/);
  assert.doesNotMatch(more, /data-ai="choice"/);
  const none = String(aiView(await drawn(settings()), { part: 'main' }));
  assert.match(none, /No AI can write a script now/);
  assert.equal((none.match(/no key is saved|has a key/g) ?? []).length, 1, 'the missing key is said once');
});

test('the page: every card of the AI section is inside one closed fold, with a line that says what is in it, and no list of parts above', () => {
  const model = openModel({ data: { settings: settings(), memory: {} }, hostname: 'localhost' });
  const page = String(pageView(model, { current: 'ai' }));
  const panel = page.slice(page.indexOf('id="set-p-ai"'), page.indexOf('</section><section class="set-panel"', page.indexOf('id="set-p-ai"')) + 1 || undefined);
  const fold = panel.indexOf('<details class="set-fold" id="ai-more">');
  assert.ok(fold > panel.indexOf('data-slot="ai"'), 'closed, under the answer');
  for (const id of ['data-slot="ai-more"', 'set-c-ai-free', 'set-c-ai-tasks', 'set-c-ai-spending', 'set-c-ai-advanced']) assert.ok(panel.indexOf(id) > fold, id);
  assert.ok(!panel.slice(0, fold).includes('set-jumps'));
  assert.ok(panel.includes(A.fold.inside));
});

test('a link to a switch of the AI section is an address, and the search knows it by its new name', () => {
  assert.equal(switchOf('aiEdit.proposals'), 'suggest');
  assert.equal(switchOf('constructor'), null);
  assert.deepEqual(resolveTarget(['ai'], { field: 'aiEdit.proposals' }), { group: 'ai', field: 'aiEdit.proposals' });
  assert.equal(fieldHref('aiEdit.proposals'), '#/settings/ai?field=aiEdit.proposals');
  assert.ok(INDEX.some((e) => e.part === 'suggest' && e.live === 'ai' && e.label === switchWords('suggest').title));
});

test('Ask for changes: what he gets, where it is, who reads; no "beta"', async () => {
  const w = switchWords('suggest');
  assert.match(w.label, /Ask for changes in Edit/);
  assert.match(w.help, /tick/);
  assert.match(w.help, /No video is made or posted/);
  assert.doesNotMatch(JSON.stringify(w), /beta/i);
  const google = { ai: 'free', freeTier: true, keys: keys('gemini_api_key') };
  assert.equal(changesReader(google), 'google');
  assert.equal(changesReader({ ...google, keys: keys('groq_api_key') }), 'noKey', 'only the free Gemini reads for Edit (src/ai/edit-ai.js)');
  assert.equal(changesReader({ ...google, freeTier: false }), 'billed');
  assert.equal(changesReader({ ...google, ai: 'local' }), 'here');
  assert.equal(changesReader({ ...google, ai: 'main' }), 'main');
  assert.equal(changesReader({ ...google, keys: null }), 'unknown');
  const more = String(aiView(await drawn({ ...settings(), aiEdit: { ai: 'free' } }, { names: ['gemini_api_key'] }), { part: 'more' }));
  assert.ok(more.includes(A.changes.reader.google.replaceAll("'", '&#39;')));
});
