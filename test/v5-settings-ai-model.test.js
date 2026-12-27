// App v5 (UI3 Settings slice B2): the pure side of Settings > AI. The group draws the SAME 32 field definitions as the older AI screen
// (public/v2/features/settings/ai.model.js), reachable as #/settings/ai?field=<path>. This file also holds the rules that keep money safe:
// a paid AI is never the default and never picked by a failed or empty model list, a provider pick is only staged from a real list, and
// the three instant switches have their own small, exact patches. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import { ALL_AI_FIELDS, AI_FIELDS } from '../public/v2/features/settings/ai.model.js';
import {
  GROUP_IDS, LIVE_GROUPS, GROUPS, CARDS, defOf, resolveTarget, fieldHref, createEditStore, buildPatch, valueNow, isShown, parseFor,
} from '../public/v5/features/settings/settings.model.js';
import {
  AI_CARDS, AI_DEFS, CHOICE_IDS, SWITCHES, choiceOf, isPaid, readModels, readHealth, keySetOf, stagePlan, chooserModel, switchState, switchPatch, legRows, notesOf,
} from '../public/v5/features/settings/ai.model.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

// The 32 paths of the older AI screen, written out so this list is the one the report names.
const AI_PATHS = Object.freeze([
  'budget.dailyUsd', 'budget.monthlyUsd', 'budget.perJobMaxUsd',
  'ai.freeFallbacks', 'ai.fallbackChain',
  'ai.taskProviders.ideas', 'ai.taskProviders.extract', 'ai.taskProviders.script', 'ai.taskProviders.imagepost', 'ai.taskProviders.scene', 'ai.taskProviders.comments',
  'ai.anthropic.effort', 'ai.anthropic.extractionEffort', 'ai.anthropic.fallbacks', 'ai.anthropic.maxTokens', 'ai.cacheResponses',
  'ai.gemini.freeTier', 'ai.gemini.inputPerMTok', 'ai.gemini.outputPerMTok',
  'ai.openaiCompatible.label', 'ai.openaiCompatible.baseUrl', 'ai.openaiCompatible.inputPerMTok', 'ai.openaiCompatible.outputPerMTok',
  'ai.local.baseUrl', 'ai.local.contextTokens', 'ai.local.maxOutputTokens', 'ai.local.threads', 'ai.local.timeoutSeconds',
  'ai.fallbackModels.gemini', 'ai.fallbackModels.openrouter', 'ai.fallbackModels.groq', 'ai.fallbackModels.cloudflare',
]);

const hashOf = (href) => { // the router's parse, kept tiny
  const [pathPart, query = ''] = href.replace(/^#\//, '').split('?');
  const [, ...rest] = pathPart.split('/');
  return { rest, params: Object.fromEntries(new URLSearchParams(query)) };
};

test('32 of 32: the AI group draws exactly the paths of the older AI screen, each once, none of them one of the older 138', () => {
  assert.equal(AI_PATHS.length, 32);
  assert.deepEqual(AI_DEFS.map((d) => d.path), AI_PATHS, 'the same paths in the older order');
  assert.deepEqual(ALL_AI_FIELDS.map((s) => s.path), AI_PATHS, 'and the older screen itself has these 32');
  assert.equal(new Set(AI_DEFS.map((d) => d.path)).size, 32);
  const older = new Set(Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => d.path));
  assert.equal(older.size, 138);
  for (const p of AI_PATHS) assert.ok(!older.has(p), `${p} is not one of the 138`);
});

test('a definition is the older spec in the shape the screen already draws: same kind, limits and options (and the key for its words)', () => {
  const specs = new Map(ALL_AI_FIELDS.map((s) => [s.path, s]));
  for (const d of AI_DEFS) {
    const s = specs.get(d.path);
    assert.equal(d.kind, s.type, d.path);
    assert.equal(d.key, s.key, d.path);
    assert.equal(d.min, s.min, d.path);
    assert.equal(d.max, s.max, d.path);
    if (s.options) assert.deepEqual(d.options, s.options.map((o) => o.value), d.path); else assert.equal(d.options, undefined, d.path);
    assert.ok(Object.isFrozen(d), d.path);
  }
});

test('the cards follow the older page: free AIs, which AI does each task, spending limits, then Advanced (a fold)', () => {
  assert.deepEqual(AI_CARDS.map((c) => c.id), ['ai-free', 'ai-tasks', 'ai-spending', 'ai-advanced']);
  assert.deepEqual(AI_CARDS.map((c) => c.defs.length), [AI_FIELDS.free.length, AI_FIELDS.tasks.length, AI_FIELDS.spending.length, AI_FIELDS.advanced.length]);
  for (const c of AI_CARDS) { assert.equal(c.group, 'ai'); assert.ok(c.title && c.sub, c.id); }
  assert.ok(AI_CARDS[3].defs.every((d) => d.level === 'more'), 'Advanced is folded');
  assert.match(AI_CARDS[0].sub, /Each one needs its own key, saved under Accounts\./, 'item 6: the keys are under Accounts now, not in the older screens');
  assert.doesNotMatch(AI_CARDS.map((c) => c.sub).join(' '), /older screens?/);
  assert.ok(AI_CARDS.slice(0, 3).every((c) => c.defs.every((d) => d.level !== 'more')));
});

test('the Claude-only settings wait on the main AI being Claude, as in the older screen; every other field always shows', () => {
  const claude = AI_DEFS.filter((d) => d.path.startsWith('ai.anthropic.'));
  assert.equal(claude.length, 4);
  for (const d of claude) assert.deepEqual(d.showIf, { path: 'ai.provider', in: ['anthropic'] }, d.path);
  assert.ok(AI_DEFS.filter((d) => !d.path.startsWith('ai.anthropic.')).every((d) => !d.showIf));
  const on = (provider) => (p) => (p === 'ai.provider' ? provider : undefined);
  assert.equal(isShown(claude[0], on('anthropic')), true);
  assert.equal(isShown(claude[0], on('gemini')), false);
});

test('the group list now has ten groups: Safety, Reel engine, Brand, Voice, AI (older order), Accounts, Personalization, System, Operations, Publishing rules', () => {
  assert.deepEqual(GROUP_IDS, ['brand', 'voice', 'reel-engine', 'personal', 'accounts', 'rules', 'safety', 'ai', 'system', 'operations']);
  assert.deepEqual(GROUPS.map((g) => g.id), GROUP_IDS);
  assert.deepEqual(LIVE_GROUPS, ['safety', 'ai', 'accounts', 'personal', 'operations']);
  assert.deepEqual(GROUPS.find((g) => g.id === 'ai').cards.map((c) => c.id), AI_CARDS.map((c) => c.id));
  for (const id of GROUP_IDS) { assert.ok(W.groups[id], `a name for ${id}`); assert.ok(W.inside[id], `a line about ${id}`); }
  assert.ok(Object.isFrozen(GROUPS.find((g) => g.id === 'ai')));
});

test('every one of the 32 is found by the screen, opens the AI group by its address, and the address opens the field', () => {
  for (const path of AI_PATHS) {
    assert.ok(defOf(path), `${path} is known to the screen`);
    assert.strictEqual(defOf(path), AI_DEFS.find((d) => d.path === path));
    const href = fieldHref(path);
    assert.equal(href, `#/settings/ai?field=${encodeURIComponent(path)}`, path);
    assert.deepEqual(resolveTarget(...Object.values(hashOf(href))), { group: 'ai', field: path }, path);
    assert.deepEqual(resolveTarget(['rules'], { field: path }), { group: 'ai', field: path }, 'a field opens its own group whatever the group part says');
  }
  assert.equal(CARDS.filter((c) => c.group === 'ai').flatMap((c) => c.defs).length, 32);
  assert.deepEqual(resolveTarget(['ai'], {}), { group: 'ai', field: null });
});

test('what is not a field is not found: the chooser and the three instant switches are live parts, not paths the Save bar could send (a switch only has an address)', () => {
  for (const odd of ['ai.provider', 'ai.openaiCompatible.model', 'ai.gemini.model', 'ai.anthropic.model', 'ai.local.model', 'aiEdit.proposals', 'aiEdit.pacingHints', 'imagePosts.designTools', 'ai.apiKey', 'secrets.openai_api_key']) {
    assert.equal(defOf(odd), null, odd);
    const isSwitch = Object.values(SWITCHES).some((s) => s.path === odd); // a link may lead to it: it scrolls there and switches nothing
    assert.equal(fieldHref(odd), isSwitch ? `#/settings/ai?field=${odd}` : '#/settings', odd);
    assert.equal(resolveTarget([], { field: odd }).field, isSwitch ? odd : null, odd);
  }
});

test('the save sends the changed AI fields as the older nested patch, and a typed-back value is no change', () => {
  const store = createEditStore({ settings: { budget: { dailyUsd: 5 }, ai: { freeFallbacks: true, taskProviders: { script: 'gemini' }, fallbackChain: ['gemini', 'openrouter'] } }, memory: {} });
  store.apply('budget.dailyUsd', 2);
  store.apply('ai.taskProviders.script', 'openrouter');
  store.apply('ai.fallbackChain', ['groq']);
  assert.deepEqual(buildPatch(store).settings, { budget: { dailyUsd: 2 }, ai: { taskProviders: { script: 'openrouter' }, fallbackChain: ['groq'] } });
  store.apply('budget.dailyUsd', 5);
  assert.equal(store.count(), 2);
  assert.equal(valueNow(store, 'budget.dailyUsd'), 5);
});

test('a text field of the AI group is trimmed; a number is checked against its limits', () => {
  const url = defOf('ai.local.baseUrl');
  assert.deepEqual(parseFor(url, '  http://127.0.0.1:11434 ', undefined), { value: 'http://127.0.0.1:11434', error: null });
  assert.deepEqual(parseFor(url, '   ', undefined), { value: '', error: null });
  const threads = defOf('ai.local.threads');
  assert.equal(parseFor(threads, '9', undefined).error, 'range');
  assert.deepEqual(parseFor(threads, '2', undefined), { value: 2, error: null });
  assert.equal(parseFor(defOf('budget.dailyUsd'), '', undefined).error, 'number');
  assert.deepEqual(parseFor(defOf('ai.fallbackChain'), ' gemini\n\n groq ', undefined), { value: ['gemini', 'groq'], error: null });
  const older = defOf('brand.name');
  assert.deepEqual(parseFor(older, '  keep my spaces ', undefined), { value: '  keep my spaces ', error: null }, 'the older text fields are not trimmed by this change');
});

test('the five choices, in the older words; the saved provider is current; an unknown or missing provider is "No AI", never a paid one', () => {
  assert.deepEqual(CHOICE_IDS, ['openai', 'gemini', 'anthropic', 'local', 'template']);
  assert.equal(choiceOf({ provider: 'anthropic' }).id, 'anthropic');
  assert.equal(choiceOf({ provider: 'openai_compatible' }).id, 'openai');
  for (const odd of [undefined, null, {}, { provider: '' }, { provider: 'nope' }, { provider: '__proto__' }, { provider: 7 }]) assert.equal(choiceOf(odd).id, 'template', JSON.stringify(odd));
});

test('which choices cost money: ChatGPT and Claude always; Gemini unless its key is on the free plan; the AI on this PC and "No AI" never', () => {
  assert.equal(isPaid('openai', {}), true);
  assert.equal(isPaid('anthropic', {}), true);
  assert.equal(isPaid('gemini', { freeTier: true }), false);
  assert.equal(isPaid('gemini', { freeTier: false }), true);
  assert.equal(isPaid('gemini', {}), true, 'not known to be free: said to cost money');
  assert.equal(isPaid('local', {}), false);
  assert.equal(isPaid('template', {}), false);
  assert.equal(isPaid('nope', {}), false);
});

const base = () => ({ ai: { provider: 'gemini', gemini: { model: 'g-flash', freeTier: true }, anthropic: { model: 'c-sonnet' }, openaiCompatible: { model: 'gpt-x' }, local: { model: 'llama' } } });
const list = (...ids) => ({ status: 'ready', models: ids.map((id) => ({ id, price: null })), source: 'live', keySet: true });

test('stagePlan: a pick becomes edits only from a real list: the provider, the saved model if listed (else the first), and no model edit left for another AI', () => {
  const plan = stagePlan({ choiceId: 'anthropic', list: list('c-opus', 'c-sonnet'), baseline: base() });
  assert.deepEqual(plan, { provider: 'anthropic', modelPath: 'ai.anthropic.model', model: 'c-sonnet', clear: ['ai.openaiCompatible.model', 'ai.gemini.model', 'ai.local.model'] });
  const other = stagePlan({ choiceId: 'anthropic', list: list('c-opus', 'c-haiku'), baseline: base() });
  assert.equal(other.model, 'c-opus', 'the saved model is not in the list: the first listed one is staged, visibly');
  const local = stagePlan({ choiceId: 'local', list: list('llama'), baseline: base() });
  assert.deepEqual({ provider: local.provider, modelPath: local.modelPath }, { provider: 'local', modelPath: 'ai.local.model' });
});

test('stagePlan: no list, an empty list or an unknown choice stages NOTHING (a paid AI is never picked by a failed or empty list)', () => {
  for (const choiceId of ['anthropic', 'openai', 'gemini', 'local']) {
    assert.equal(stagePlan({ choiceId, list: null, baseline: base() }), null, `${choiceId}: no list`);
    assert.equal(stagePlan({ choiceId, list: { status: 'failed', models: [] }, baseline: base() }), null, `${choiceId}: failed`);
    assert.equal(stagePlan({ choiceId, list: list(), baseline: base() }), null, `${choiceId}: empty`);
    assert.equal(stagePlan({ choiceId, list: { status: 'loading', models: [{ id: 'x' }] }, baseline: base() }), null, `${choiceId}: still loading`);
  }
  assert.equal(stagePlan({ choiceId: 'nope', list: list('a'), baseline: base() }), null);
  assert.equal(stagePlan({ choiceId: '__proto__', list: list('a'), baseline: base() }), null);
});

test('stagePlan: "No AI" needs no list; it stages the provider and clears every model edit', () => {
  assert.deepEqual(stagePlan({ choiceId: 'template', list: null, baseline: base() }), { provider: 'template', modelPath: null, model: null, clear: ['ai.openaiCompatible.model', 'ai.gemini.model', 'ai.anthropic.model', 'ai.local.model'] });
});

test('readModels keeps only ids, a few price numbers, the source and whether a key is saved; a damaged answer is null', () => {
  const got = readModels({ models: [{ id: 'm1', price: { inputPerMTok: 1, outputPerMTok: 2, freeTier: false, yours: false, secret: 'x' }, apiKey: 'sk-fake' }, { id: '' }, { nope: 1 }, { id: 'm2', price: null }], source: 'live', keySet: true, note: 'a <b>note</b>', token: 'sk-fake' });
  assert.deepEqual(got, { status: 'ready', models: [{ id: 'm1', price: { inputPerMTok: 1, outputPerMTok: 2, freeTier: false, yours: false } }, { id: 'm2', price: null }], source: 'live', keySet: true });
  assert.doesNotMatch(JSON.stringify(got), /sk-fake|secret|note/);
  assert.equal(readModels({ models: [], source: 'cached', keySet: false }).models.length, 0);
  assert.equal(readModels({ models: [], source: 'weird' }).source, 'saved', 'anything but "live" is the saved list');
  for (const odd of [null, undefined, {}, { models: 'x' }, []]) assert.equal(readModels(odd), null, JSON.stringify(odd));
});

test('readHealth keeps the numbers of each free AI and nothing else; keySetOf keeps NAMES only, never a value', () => {
  assert.deepEqual(readHealth({ legs: [{ id: 'cloudflare', calls: 3, callCap: 50, neurons: 100.4, neuronCap: 8000, limitReached: false, token: 'sk-fake' }, { id: 7 }, null], other: 1 }), [{ id: 'cloudflare', calls: 3, callCap: 50, neurons: 100.4, neuronCap: 8000, limitReached: false }]);
  assert.deepEqual(readHealth(null), []);
  const keys = keySetOf([{ name: 'gemini_api_key', configured: true, value: 'sk-fake-1' }, { name: 'groq_api_key', configured: false }, { name: 'x', configured: 'yes' }, null, { configured: true }]);
  assert.ok(keys instanceof Set);
  assert.deepEqual([...keys], ['gemini_api_key']);
  assert.equal(keySetOf('nope').size, 0);
  assert.doesNotMatch(JSON.stringify([...keys]), /sk-fake/);
});

test('chooserModel: the five choices, the saved one marked, the shown one from a pick, the model list from the list of that AI', () => {
  const settings = base();
  const now = (p) => p.split('.').reduce((o, k) => o?.[k], settings);
  const lists = { gemini: list('g-flash', 'g-pro') };
  const m = chooserModel({ baseline: settings, now, lists, pick: null, keys: new Set(['gemini_api_key']) });
  assert.deepEqual(m.choices.map((c) => c.id), CHOICE_IDS);
  assert.deepEqual(m.choices.filter((c) => c.saved).map((c) => c.id), ['gemini']);
  assert.deepEqual(m.choices.filter((c) => c.shown).map((c) => c.id), ['gemini']);
  assert.deepEqual(m.choices.map((c) => [c.id, c.paid]), [['openai', true], ['gemini', false], ['anthropic', true], ['local', false], ['template', false]]);
  assert.deepEqual(m.choices.map((c) => [c.id, c.key]), [['openai', 'missing'], ['gemini', 'saved'], ['anthropic', 'missing'], ['local', 'none'], ['template', 'none']]);
  assert.deepEqual(m.model.options.map((o) => o.id), ['g-flash', 'g-pro']);
  assert.equal(m.model.shown, 'g-flash');
  assert.equal(m.model.missing, false);
  assert.equal(m.staged, false);
  const loading = chooserModel({ baseline: settings, now, lists, pick: { id: 'anthropic', status: 'loading' }, keys: null });
  assert.deepEqual(loading.choices.filter((c) => c.shown).map((c) => c.id), ['anthropic'], 'the radio follows the click while the list loads');
  assert.equal(loading.model.loading, true);
  assert.ok(loading.choices.every((c) => c.key === 'unknown' || c.key === 'none'), 'no key list: the key state is "unknown", not "missing"');
});

test('chooserModel: a saved model that is no longer listed is shown as such (not staged); a staged change is told apart', () => {
  const settings = base();
  const now = (p) => p.split('.').reduce((o, k) => o?.[k], settings);
  const gone = chooserModel({ baseline: settings, now, lists: { gemini: list('g-new') }, pick: null, keys: null });
  assert.deepEqual(gone.model.options.map((o) => [o.id, o.missing === true]), [['g-flash', true], ['g-new', false]]);
  assert.equal(gone.model.shown, 'g-flash');
  assert.equal(gone.model.missing, true);
  const staged = { ...settings, ai: { ...settings.ai, provider: 'anthropic' } };
  const now2 = (p) => p.split('.').reduce((o, k) => o?.[k], staged);
  assert.equal(chooserModel({ baseline: settings, now: now2, lists: { anthropic: list('c-sonnet') }, pick: null, keys: null }).staged, true);
});

test('chooserModel: no saved model offers "Not chosen" first and shows no price; the first listed model is not shown as if it were chosen', () => {
  for (const gone of [undefined, null, '', 7]) {
    const settings = base();
    settings.ai.gemini.model = gone;
    const now = (p) => p.split('.').reduce((o, k) => o?.[k], settings);
    const m = chooserModel({ baseline: settings, now, lists: { gemini: { ...list('g-flash', 'g-pro'), models: [{ id: 'g-flash', price: { inputPerMTok: 3, outputPerMTok: 15 } }, { id: 'g-pro', price: null }] } }, pick: null, keys: null }).model;
    assert.deepEqual(m.options.map((o) => [o.id, Boolean(o.notChosen)]), [['', true], ['g-flash', false], ['g-pro', false]], String(gone));
    assert.equal(m.shown, '', 'the empty choice is the one shown');
    assert.equal(m.notChosen, true);
    assert.equal(m.price, null, 'no price: nothing is chosen');
    assert.equal(m.missing, false);
  }
  const settings = base();
  const now = (p) => p.split('.').reduce((o, k) => o?.[k], settings);
  const chosen = chooserModel({ baseline: settings, now, lists: { gemini: list('g-flash', 'g-pro') }, pick: null, keys: null }).model;
  assert.deepEqual(chosen.options.map((o) => o.id), ['g-flash', 'g-pro'], 'a saved model that is listed adds no extra option');
  assert.equal(chosen.notChosen, false);
});

test('chooserModel: an empty list offers no option at all (not even the saved model), and a failed list is told apart from an empty one', () => {
  const settings = base();
  const now = (p) => p.split('.').reduce((o, k) => o?.[k], settings);
  const empty = chooserModel({ baseline: settings, now, lists: { gemini: list() }, pick: null, keys: null }).model;
  assert.deepEqual([empty.options.length, empty.failed, empty.loading, empty.shown], [0, false, false, null]);
  const failed = chooserModel({ baseline: settings, now, lists: { gemini: { status: 'failed' } }, pick: null, keys: null }).model;
  assert.deepEqual([failed.options.length, failed.failed, failed.loading], [0, true, false]);
});

test('switches: suggest edits needs a free or local AI Edit to be turned ON; pacing and design tools are on only when exactly true', () => {
  assert.deepEqual(Object.keys(SWITCHES), ['suggest', 'pacing', 'design']);
  assert.deepEqual(switchState('suggest', { aiEdit: { proposals: true } }), { on: true, disabled: false, needsFree: false });
  assert.deepEqual(switchState('suggest', { aiEdit: { proposals: false, ai: 'main' } }), { on: false, disabled: true, needsFree: true });
  assert.deepEqual(switchState('suggest', { aiEdit: { proposals: true, ai: 'main' } }), { on: true, disabled: false, needsFree: true }, 'it can always be turned off');
  assert.equal(switchState('suggest', { aiEdit: { proposals: false, ai: 'free' } }).disabled, false);
  assert.equal(switchState('pacing', { aiEdit: { pacingHints: 'yes' } }).on, false);
  assert.equal(switchState('pacing', { aiEdit: { pacingHints: true } }).on, true);
  assert.equal(switchState('design', { imagePosts: { designTools: true } }).on, true);
  assert.equal(switchState('design', {}).on, false);
  assert.equal(switchState('nope', {}), null);
});

test('switchPatch: each instant switch sends only its own small patch, as the older screen does', () => {
  assert.deepEqual(switchPatch('suggest', true), { aiEdit: { proposals: true } });
  assert.deepEqual(switchPatch('pacing', false), { aiEdit: { pacingHints: false } });
  assert.deepEqual(switchPatch('design', true), { imagePosts: { designTools: true } });
  assert.equal(switchPatch('nope', true), null);
  assert.equal(switchPatch('suggest', 'true'), null, 'only a real true or false is sent');
});

test('legRows: the four free AIs with their key state, place in the order and the numbers of today; no key value anywhere', () => {
  const rows = legRows({ now: (p) => ({ 'ai.fallbackChain': ['groq', 'gemini'], 'ai.fallbackModels.gemini': 'g-free', 'ai.fallbackModels.groq': 'q-free' }[p]), legs: [{ id: 'groq', calls: 2, callCap: 10, neurons: 0, neuronCap: 0, limitReached: false }], keys: new Set(['gemini_api_key', 'cloudflare_api_token']) });
  assert.deepEqual(rows.map((r) => r.id), ['gemini', 'openrouter', 'groq', 'cloudflare']);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.gemini.place, 2);
  assert.equal(by.groq.place, 1);
  assert.equal(by.openrouter.place, null);
  assert.equal(by.gemini.status.code, 'saved');
  assert.equal(by.cloudflare.status.code, 'half');
  assert.equal(by.groq.status.code, 'none');
  assert.equal(by.groq.publicOnly, true);
  assert.equal(by.gemini.publicOnly, false);
  assert.deepEqual(by.groq.budget, { calls: 2, callCap: 10, neurons: 0, neuronCap: 0, limitReached: false });
  assert.equal(by.gemini.budget, null);
  assert.equal(by.gemini.model, 'g-free');
  assert.equal(legRows({ now: () => undefined, legs: [], keys: null })[0].status, null, 'no key list: no status is invented');
});

test('notesOf: the paused main AI (its name only), and the warning about free AIs with no usable key (only when the keys are known)', () => {
  const a = notesOf({ aiPause: { model: 'c-sonnet', reason: 'ENOENT C:\\Users\\x\\key.json', at: 1 }, freeFallbacks: true, keys: new Set() });
  assert.deepEqual(a, { pause: { model: 'c-sonnet' }, warn: 'none' });
  assert.doesNotMatch(JSON.stringify(a), /ENOENT|Users|json/);
  assert.deepEqual(notesOf({ aiPause: null, freeFallbacks: true, keys: new Set(['groq_api_key']) }), { pause: null, warn: 'public_only' });
  assert.deepEqual(notesOf({ aiPause: null, freeFallbacks: true, keys: new Set(['gemini_api_key']) }), { pause: null, warn: null });
  assert.deepEqual(notesOf({ aiPause: null, freeFallbacks: false, keys: new Set() }), { pause: null, warn: null });
  assert.deepEqual(notesOf({ aiPause: { model: 7 }, freeFallbacks: true, keys: null }), { pause: null, warn: null }, 'a damaged pause and unknown keys say nothing');
});
