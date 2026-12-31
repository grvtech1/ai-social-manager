// App v5 (UI3 Settings slice B2): the AI group as markup (strings and state in, HTML out; no DOM, no network). What this proves: all 32 fields are
// drawn with the older screen's own words and no dotted key shows; every paid AI says "Costs money" in words next to its name; the chooser draws only
// what the controller gives it (a failed list is a sentence and a retry, never a choice); the three switches say that they save at once and carry
// their own state; a phone gets words only; every value is escaped; nothing carries a style attribute; no key value can reach the markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { ai as A } from '../public/v5/strings/en.ai.js';
import { createEditStore, openModel, CARDS, defOf } from '../public/v5/features/settings/settings.model.js';
import { cardView, controlView, pageView } from '../public/v5/features/settings/settings.view.js';
import { aiView } from '../public/v5/features/settings/ai.view.js';
import { createAiController } from '../public/v5/features/settings/ai.ctl.js';
import { AI_DEFS } from '../public/v5/features/settings/ai.model.js';
import { aiWords, aiOptionLabel, aiLabelsIn, switchWords } from '../public/v5/features/settings/ai.words.js';
import { refusalOf } from '../public/v5/features/settings/settings.refusal.js';
import { FAILURE_CLASSES } from '../src/ai/failure-class.js';

const FAKE_SECRET = 'FAKE-SECRET-123';
const SETTINGS = () => ({
  ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash', freeTier: true }, anthropic: { model: 'claude-sonnet-5-5' }, openaiCompatible: { model: 'gpt-5.5' }, local: { model: 'llama3' }, freeFallbacks: true, fallbackChain: ['gemini', 'groq'], fallbackModels: { gemini: 'g', groq: 'q' } },
  budget: { dailyUsd: 2, monthlyUsd: 20, perJobMaxUsd: 1 },
  aiEdit: { ai: 'free', proposals: false, pacingHints: true },
  imagePosts: { designTools: false },
});
const LISTS = { gemini: ['gemini-3.8-flash', 'gemini-3.8-pro'], anthropic: ['claude-sonnet-5-5'], openai: ['gpt-5.5'], local: ['llama3'] };

const merge = (to, from) => { for (const [k, v] of Object.entries(from)) { if (v && typeof v === 'object' && !Array.isArray(v)) { to[k] = to[k] ?? {}; merge(to[k], v); } else to[k] = v; } };

/** A controller on a stand-in app, with its reads done, so the view has real state to draw. */
async function drawn({ settings = SETTINGS(), secrets, health, phone = false, aiPause = null, lists = LISTS, before = async () => {} } = {}) {
  const live = structuredClone(settings);
  const request = async (method, path, body) => {
    const [route, query = ''] = path.split('?');
    if (method === 'PUT' && route === '/api/settings') merge(live, body);
    if (route === '/api/ai/models') return { models: (lists[new URLSearchParams(query).get('provider')] ?? []).map((id) => ({ id, price: { inputPerMTok: 3, outputPerMTok: 15 }, newest: id === 'gemini-helium' })), source: 'live', keySet: true };
    if (route === '/api/ai/health') return health ?? { legs: [{ id: 'groq', calls: 3, callCap: 100, neurons: 0, neuronCap: 0, limitReached: false }, { id: 'cloudflare', calls: 9, callCap: 50, neurons: 400, neuronCap: 8000, limitReached: true }] };
    if (route === '/api/secrets') return secrets === undefined ? [{ name: 'gemini_api_key', configured: true, value: FAKE_SECRET }, { name: 'groq_api_key', configured: true }] : secrets;
    if (route === '/api/settings') return { settings: live };
    throw new Error('unexpected');
  };
  const store = createEditStore({ settings: live, memory: {} });
  const ctl = createAiController({ request, store, aiPause, phone: () => phone });
  await ctl.load();
  await before(ctl, store);
  return { ctl, store, html: String(aiView(ctl.view(), { phone })) };
}
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i);
const text = (s) => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

// ---------- the 32 fields ----------
test('every one of the 32 fields has its words (the older screen\'s) and every named pick has a name, so no dotted key is ever shown', () => {
  assert.equal(AI_DEFS.length, 32);
  for (const d of AI_DEFS) {
    const w = aiWords(d.path);
    assert.ok(w?.label, `${d.path} has a label`);
    assert.ok(!/\b(ai|budget)\.\w+/.test(w.label + (w.hint ?? '')), `${d.path}: no dotted key in its words`);
    if (d.kind === 'select') for (const v of d.options) assert.ok(aiOptionLabel(d.path, v), `${d.path} = ${v} has a name`);
  }
  assert.equal(aiWords('brand.name'), null);
  assert.equal(aiWords('__proto__'), null);
  assert.equal(aiOptionLabel('ai.anthropic.effort', 'constructor'), null);
  assert.equal(aiOptionLabel('ai.taskProviders.script', '__proto__'), null);
});

test('the four cards of the group are drawn with all 32 fields once each, titles from the older AI words, and no dotted key outside an attribute', () => {
  const model = openModel({ data: { settings: SETTINGS(), memory: {}, problems: [] }, hostname: 'localhost' });
  const cards = CARDS.filter((c) => c.group === 'ai');
  assert.deepEqual(cards.map((c) => c.title), ['Free AIs', 'Which AI does each task', 'Spending limits', 'Advanced']);
  const out = cards.map((c) => String(cardView(c, { store: model.store, readOnly: false }))).join('');
  const paths = [...out.matchAll(/class="set-(?:ctl|ro)[^"]*"[^>]*data-path="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(paths.length, 32);
  assert.deepEqual([...out.matchAll(/class="set-ro[^"]*"[^>]*data-path="([^"]+)"/g)].map((m) => m[1]), ['ai.local.baseUrl'], '31 boxes and one that is words (the address only the laptop\'s file may change)');
  assert.equal(new Set(paths).size, 32);
  assert.deepEqual([...paths].sort(), AI_DEFS.map((d) => d.path).sort(), '32 of 32');
  const visible = text(out);
  assert.doesNotMatch(visible, /\b(ai|budget)\.[a-z]/i, 'no dotted key in the words of the page');
  assert.match(out, /Daily limit \(USD\)/);
  assert.match(out, /Idea drafts/);
  noStyle(out);
});

test('the task picks are named by the older words, and the Claude fields wait on Claude being the main AI', () => {
  const out = String(controlView(defOf('ai.taskProviders.script'), 'gemini', {}));
  assert.match(out, />Gemini \(free key\)</);
  assert.match(out, />OpenRouter \(free models\)</);
  const model = openModel({ data: { settings: SETTINGS(), memory: {}, problems: [] }, hostname: 'localhost' });
  const advanced = String(cardView(CARDS.find((c) => c.id === 'ai-advanced'), { store: model.store, readOnly: false }));
  assert.match(advanced.match(/<div class="set-ctl"[^>]*data-path="ai.anthropic.effort"[^>]*>/)[0], /\shidden/, 'Claude effort is hidden while Gemini is the main AI');
  assert.match(advanced, /More options \(\d+\)/);
});

test('a phone draws all 32 fields as words, not controls', () => {
  const model = openModel({ data: { settings: SETTINGS(), memory: {}, problems: [] }, hostname: '192.168.0.9' });
  const out = String(pageView(model, { current: 'ai' }));
  const panel = out.match(/<section class="set-panel"[^>]*id="set-p-ai"[\s\S]*?<\/section>\s*<section class="set-panel"/)?.[0] ?? '';
  assert.equal([...panel.matchAll(/class="set-ro[^"]*"[^>]*data-path="ai\.|class="set-ro[^"]*"[^>]*data-path="budget\./g)].length, 32);
  assert.doesNotMatch(panel, /<input|<select|<textarea|role="switch"/);
});

test('the save controller\'s sentence that names a field by its path gets the field\'s words instead', () => {
  assert.equal(aiLabelsIn('Fix this first: ai.local.threads, budget.dailyUsd.'), 'Fix this first: Local AI CPU threads (1 to 4), Daily limit (USD).');
  assert.equal(aiLabelsIn('Nothing named here.'), 'Nothing named here.');
  assert.equal(aiLabelsIn(undefined), '');
});

test('a refusal of an AI field is named with its words and tells the page which field to focus', () => {
  const err = Object.assign(new Error('Settings are invalid'), { code: 'validation_failed', details: [{ path: 'ai.local.threads', message: 'Too big: expected number to be <=4' }] });
  const got = refusalOf(err);
  assert.equal(got.path, 'ai.local.threads');
  assert.match(got.text, /^Local AI CPU threads \(1 to 4\): use a number of 4 or less\./);
});

// ---------- the chooser ----------
test('every paid AI says "Costs money" next to its name, and the free ones say "Free"; the saved one says it is in use', async () => {
  const { html } = await drawn();
  const labels = Object.fromEntries([...html.matchAll(/<label class="set-opt ai-choice">([\s\S]*?)<\/label>/g)].map((m) => [m[1].match(/value="(\w+)"/)[1], m[1]]));
  assert.deepEqual(Object.keys(labels), ['openai', 'gemini', 'anthropic', 'local', 'template']);
  for (const id of ['openai', 'anthropic']) assert.match(labels[id], new RegExp(`data-tone="paid">${A.main.costs}<`), `${id} costs money`);
  for (const id of ['gemini', 'local', 'template']) { assert.doesNotMatch(labels[id], /Costs money/, id); assert.match(labels[id], />Free</, id); }
  assert.match(labels.gemini, /In use now/);
});

test('Gemini costs money unless its key is on the free plan', async () => {
  const paidGemini = SETTINGS();
  paidGemini.ai.gemini.freeTier = false;
  const { html } = await drawn({ settings: paidGemini });
  assert.match(html.match(/<label class="set-opt ai-choice">(?:(?!<\/label>)[\s\S])*value="gemini"[\s\S]*?<\/label>/)[0], /Costs money/);
});

test('the chooser is a group of radio buttons with one checked, named by the heading, and every radio has a description', async () => {
  const { html } = await drawn();
  assert.match(html, /<h3 id="ai-main-h">Main AI<\/h3>[\s\S]*<fieldset class="set-seg ai-choices" aria-labelledby="ai-main-h"/);
  const radios = html.match(/<input type="radio"[^>]*>/g);
  assert.equal(radios.length, 5);
  assert.deepEqual(radios.filter((t) => /\schecked/.test(t)).map((t) => attrsOf(t).value), ['gemini']);
  for (const tag of radios) { const a = attrsOf(tag); assert.equal(a.name, 'ai-choice'); assert.equal(a['data-ai'], 'choice'); assert.match(html, new RegExp(`id="${a['aria-describedby']}"`)); }
});

test('the model list: models are named in plain words, the price line and the source are said, Refresh is a button', async () => {
  const { html } = await drawn();
  assert.match(html, /<label class="set-label" for="ai-model">Model<\/label><select class="set-in" id="ai-model" data-ai="model"/);
  assert.match(html, /<option value="gemini-3\.8-flash" selected>Gemini 3\.8 Flash<\/option>/);
  assert.match(html, /<option value="gemini-3\.8-pro">Gemini 3\.8 Pro<\/option>/);
  assert.match(html, /Live list/);
  assert.match(html, /<button type="button" class="btn sm" data-ai="refresh">Refresh the list<\/button>/);
  assert.match(html, /id="ai-model-price"/);
});

test('a staged pick says that it is not saved yet; picking back says nothing', async () => {
  const staged = await drawn({ before: (ctl) => ctl.pick('anthropic') });
  assert.match(staged.html, /Not saved yet\. Press Save to use it\./);
  assert.match(staged.html.match(/<input type="radio"[^>]*value="anthropic"[^>]*>/)[0], /\schecked/);
  const clean = await drawn({ before: async (ctl) => { await ctl.pick('anthropic'); await ctl.pick('gemini'); } });
  assert.doesNotMatch(clean.html, /Not saved yet/);
});

test('a list that fails is a sentence and a Refresh button, not a choice; the failed pick is not checked', async () => {
  const failing = await drawn({ lists: { gemini: [] }, before: async (ctl) => { await ctl.pick('openai'); } });
  assert.match(failing.html, new RegExp(A.errors.noModels));
  assert.doesNotMatch(failing.html.match(/<input type="radio"[^>]*value="openai"[^>]*>/)[0], /\schecked/);
  assert.doesNotMatch(failing.html, /<select/, 'no model can be picked from nothing');
  assert.match(failing.html, /data-ai="refresh"/);
});

test('No AI shows its own line and no model list; the AI on this PC shows no source chip and its own price line', async () => {
  const none = SETTINGS();
  none.ai.provider = 'template';
  const t = await drawn({ settings: none });
  assert.match(t.html, /Scripts are made from templates/);
  assert.doesNotMatch(t.html, /<select/);
  const l = await drawn({ before: (ctl) => ctl.pick('local') });
  assert.match(l.html, /Free\. Models installed on this PC only/);
  assert.doesNotMatch(l.html, /Live list|Saved list/);
});

test('a saved model that is not listed any more is said, and kept as a labelled option so nothing is chosen silently', async () => {
  const settings = SETTINGS();
  settings.ai.gemini.model = 'gemini-retired';
  const { html } = await drawn({ settings });
  assert.match(html, /<option value="gemini-retired" selected>Gemini Retired \(not in the list\)<\/option>/);
  assert.match(html, /The saved model Gemini Retired is not in the list any more\. Pick another one\./);
});

test('key state: saved, missing, not needed, or not checked when the list of keys could not be read; a key value is never drawn', async () => {
  const ok = await drawn();
  const keyOf = (html, id) => html.match(new RegExp(`value="${id}"[\\s\\S]*?data-state="(\\w+)"`))[1];
  assert.deepEqual(['openai', 'gemini', 'anthropic', 'local', 'template'].map((id) => keyOf(ok.html, id)), ['missing', 'saved', 'missing', 'none', 'none']);
  assert.doesNotMatch(ok.html, new RegExp(FAKE_SECRET));
  const unknown = await drawn({ secrets: null });
  assert.equal(keyOf(unknown.html, 'gemini'), 'unknown');
  assert.match(unknown.html, /Key not checked/);
  assert.match(unknown.html, new RegExp(A.legs.empty));
});

test('item 6: keys are under Accounts now: one plain line with a link to the first AI key there (an address of this look, not the older one)', async () => {
  const { html } = await drawn();
  assert.match(html, /Keys are saved under Accounts\. <a class="tlink" href="#\/settings\/accounts\?field=anthropic_api_key">Open the AI keys<\/a>/);
  assert.doesNotMatch(html, /older screens?|\?ui=2/, 'nothing in the AI group sends him to the older look for keys any more');
  assert.doesNotMatch(html, /type="password"|<input[^>]*type="text"/, 'no key can be typed here');
});

test('the notes: a paused main AI is named (the app\'s own reason is not shown); the free-key warning shows only when the keys are known', async () => {
  const paused = await drawn({ aiPause: { model: 'gemini-3.8-pro', reason: `quota ${FAKE_SECRET}` } });
  assert.match(paused.html, /The main AI \(Gemini 3\.8 Pro\) is skipped for now, so scripts use a free AI\./);
  assert.doesNotMatch(paused.html, /quota|FAKE-SECRET/);
  const bare = SETTINGS();
  const warned = await drawn({ settings: bare, secrets: [{ name: 'groq_api_key', configured: true }] });
  assert.match(warned.html, /Only a Groq or Cloudflare key is saved\./);
  const unknown = await drawn({ settings: bare, secrets: null });
  assert.doesNotMatch(unknown.html, /id="ai-warn"/);
});

// ---------- the free AIs ----------
test('the four free AIs: name, key state, place in the order, public-only mark and today\'s numbers; a reached limit is said', async () => {
  const { html } = await drawn({ settings: (() => { const s = SETTINGS(); s.ai.fallbackChain = ['groq', 'cloudflare', 'gemini']; return s; })() });
  assert.equal([...html.matchAll(/<li class="ai-leg">/g)].length, 4);
  const leg = (name) => html.match(new RegExp(`<li class="ai-leg"><span class="ai-name">${name}</span>[\\s\\S]*?</li>`))[0];
  assert.match(leg('Groq'), /Order: 1/);
  assert.match(leg('Groq'), /Today: 3 of 100 calls/);
  assert.match(leg('Groq'), /Public work only/);
  assert.match(leg('Cloudflare'), /Daily limit reached/);
  assert.match(leg('Cloudflare'), /400 of 8000 Neurons/);
  assert.match(leg('OpenRouter'), /Not in the order/);
});

// ---------- the three switches ----------
test('three switches, each saying that it saves at once, with its state in aria-checked and its words', async () => {
  const { html } = await drawn();
  for (const id of ['suggest', 'pacing', 'design']) {
    const tag = html.match(new RegExp(`<button[^>]*id="ai-sw-${id}"[^>]*>`))[0];
    const a = attrsOf(tag);
    assert.equal(a.role, 'switch');
    assert.equal(a['data-ai'], 'flip');
    assert.equal(a['data-id'], id);
    assert.equal(a['aria-checked'], id === 'pacing' ? 'true' : 'false');
    assert.match(html, new RegExp(`id="ai-sw-${id}-mark">${A.instant.mark}<`));
    assert.ok(html.includes(switchWords(id).label), `${id} label`);
  }
  assert.equal([...html.matchAll(/Saves as soon as you switch it\. No Save needed\./g)].length, 3);
  assert.match(html, /Ask for changes in Edit/);
  assert.match(html, /Design tools for image posts/);
});

test('while a switch saves, it is busy and every switch is unavailable (one at a time)', async () => {
  const live = SETTINGS();
  let release;
  const gate = new Promise((r) => { release = r; });
  const request = async (method, path) => {
    if (method === 'PUT') await gate;
    if (path.startsWith('/api/settings') || path === '/api/settings') return { settings: live };
    return [];
  };
  const store = createEditStore({ settings: live, memory: {} });
  const ctl = createAiController({ request, store });
  const pending = ctl.flip('design');
  await new Promise((r) => setTimeout(r, 0));
  const html = String(aiView(ctl.view()));
  const tag = (id) => html.match(new RegExp(`<button[^>]*id="ai-sw-${id}"[^>]*>`))[0];
  assert.match(tag('design'), /aria-busy="true"/);
  for (const id of ['suggest', 'pacing', 'design']) assert.match(tag(id), /aria-disabled="true"/);
  release();
  await pending;
});

test('Ask for changes explains why it cannot be turned on while AI Edit uses the main AI', async () => {
  const settings = SETTINGS();
  settings.aiEdit.ai = 'main';
  const { html } = await drawn({ settings });
  assert.match(html.match(/<button[^>]*id="ai-sw-suggest"[^>]*>/)[0], /aria-disabled="true"/);
  assert.match(html, /Not possible while the AI for editing is the main AI/);
  assert.match(html.match(/<button[^>]*id="ai-sw-suggest"[^>]*>/)[0], /aria-describedby="[^"]*ai-sw-suggest-why/);
});

test('the answer to a switch is a line under it: a saved one in the older words, a failure as a plain alert', async () => {
  const ok = await drawn({ before: (ctl) => ctl.flip('pacing') });
  assert.match(ok.html, /<p class="ai-msg" id="ai-sw-pacing-msg" role="status" data-tone="ok">Pacing hints are off\.<\/p>/);
  const bad = await drawn({ before: async (ctl) => { const keep = ctl.state(); assert.ok(keep); } });
  assert.doesNotMatch(bad.html, /class="ai-msg"/);
  const refused = await (async () => {
    const live = SETTINGS();
    const request = async (method, path) => { if (method === 'PUT') throw Object.assign(new Error('x'), { code: 'laptop_only' }); return path === '/api/settings' ? { settings: live } : []; };
    const ctl = createAiController({ request, store: createEditStore({ settings: live, memory: {} }) });
    await ctl.flip('design');
    return String(aiView(ctl.view()));
  })();
  assert.match(refused, /<p class="ai-msg" id="ai-sw-design-msg" role="alert" data-tone="error">Only on the laptop\. Nothing was changed\.<\/p>/);
});

// ---------- phone, escaping, style ----------
test('a phone gets words only: the saved AI, its model and the three switches; no control at all', async () => {
  const { html } = await drawn({ phone: true });
  assert.doesNotMatch(html, /<input|<button|<select|<textarea|role="switch"|data-ai=/);
  const words = text(html);
  assert.match(words, /Main AI Gemini \(Google\)/);
  assert.match(words, /Model Gemini 3\.8 Flash/);
  assert.match(words, /Ask for changes in Edit Off/);
  assert.match(words, /Show pacing hints in the editor On/);
  assert.match(words, /Design tools for image posts Off/);
});

test('a value from the app is escaped everywhere: a model name, the name of a paused AI', async () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const { html } = await drawn({ lists: { gemini: [hostile, 'gemini-3.8-flash'] }, aiPause: { model: hostile } });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

test('nothing in the AI part carries a style attribute, whatever the state', async () => {
  for (const options of [{}, { phone: true }, { secrets: null }, { lists: { gemini: [] } }]) noStyle((await drawn(options)).html);
});

// ---------- the review round ----------
test('no saved model: "Not chosen" is the selected first option and no price is shown for a model nobody chose', async () => {
  const settings = SETTINGS();
  delete settings.ai.gemini.model;
  const { html } = await drawn({ settings });
  assert.match(html, /<select class="set-in" id="ai-model" data-ai="model" aria-describedby="ai-model-src">/, 'only the source is described: there is no price line');
  assert.match(html, /<option value="" selected>Not chosen<\/option><option value="gemini-3\.8-flash">Gemini 3\.8 Flash<\/option>/);
  assert.doesNotMatch(html, /id="ai-model-price"/);
  assert.doesNotMatch(html, /<option value="gemini-3\.8-flash" selected>/);
});

test('a failed or empty list: Refresh is in the button row (a 44 px target), and the rule for that row is in the stylesheet', async () => {
  for (const lists of [{ gemini: [] }]) {
    const { html } = await drawn({ lists });
    assert.match(html, /<div class="ai-row"><button type="button" class="btn sm" data-ai="refresh">/);
  }
  const css = fs.readFileSync(new URL('../public/v5/css/settings.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] }));
  for (const selector of ['.ai-row .btn', '.ai-msg .btn']) assert.ok(rules.some((r) => r.selectors.includes(selector) && /min-height:\s*44px/.test(r.body)), `${selector} is 44 px high`);
});

test('a stale page: the answer to a switch offers Reload page (not Try again); a laptop refusal and other failures do not', async () => {
  const run = async (code) => {
    const live = SETTINGS();
    const request = async (method, path) => { if (method === 'PUT') throw Object.assign(new Error('x'), { code }); return path === '/api/settings' ? { settings: live } : []; };
    const ctl = createAiController({ request, store: createEditStore({ settings: live, memory: {} }) });
    await ctl.flip('design');
    return String(aiView(ctl.view()));
  };
  for (const code of ['csrf', 'bad_origin']) {
    const html = await run(code);
    assert.match(html, /data-ai="reload"[^>]*>Reload page</, code);
    assert.ok(html.includes('This page is out of date. Reload it, then try again.'));
    assert.doesNotMatch(html, /Try again/);
  }
  for (const code of ['laptop_only', 'offline', 'validation_failed']) assert.doesNotMatch(await run(code), /data-ai="reload"/, code);
});

test('while a save is on its way the three switches are unavailable and say why; when it is done they work again', async () => {
  const live = SETTINGS();
  const store = createEditStore({ settings: live, memory: {} });
  const flags = { saving: true };
  const request = async () => ({ settings: live });
  const ctl = createAiController({ request, store, saving: () => flags.saving });
  const html = String(aiView(ctl.view()));
  for (const id of ['suggest', 'pacing', 'design']) {
    const tagOf = html.match(new RegExp(`<button[^>]*id="ai-sw-${id}"[^>]*>`))[0];
    assert.match(tagOf, /aria-disabled="true"/, id);
    assert.match(tagOf, new RegExp(`aria-describedby="[^"]*ai-sw-${id}-why`), id);
    assert.match(html, new RegExp(`id="ai-sw-${id}-why">${A.instant.saving}<`), id);
  }
  flags.saving = false;
  const free = String(aiView(ctl.view()));
  assert.doesNotMatch(free.match(/<button[^>]*id="ai-sw-pacing"[^>]*>/)[0], /aria-disabled/);
  assert.doesNotMatch(free, new RegExp(A.instant.saving));
});

test('a newer free model is said in one sentence with one button; without it nothing is added', async () => {
  const { html } = await drawn({ lists: { ...LISTS, gemini: ['gemini-helium', 'gemini-3.8-flash'] } });
  assert.match(text(html), /A newer free model is ready: Gemini Helium\. Use it/);
  assert.equal([...html.matchAll(/data-ai="newer"/g)].length, 1);
  noStyle(html);
  assert.doesNotMatch((await drawn()).html, /data-ai="newer"/);
});

// ---------- why AI calls failed (31 Dec): one plain line per service ----------
const FAILED = { legs: [], failureDays: 7, failures: [
  { provider: 'gemini', counts: { busy: 12, limit_day: 5 } },
  { provider: 'groq', counts: { bad_answer: 1, unknown: 3 } },
  { provider: '<img src=x>', counts: { offline: 2 } },
] };

test('each service with a failed call has one plain line with the reasons and their counts, on the laptop and on a phone', async () => {
  for (const phone of [false, true]) {
    const { ctl } = await drawn({ health: FAILED });
    const html = String(aiView(ctl.view(), { phone }));
    assert.match(text(html), /Gemini: 12 busy, 5 over the daily limit in 7 days/);
    assert.match(text(html), /Groq: 3 with no reason stored, 1 unusable answer in 7 days/);
    assert.doesNotMatch(html, /<img/, 'a provider name is text, never markup');
    assert.equal(html.match(/id="ai-fails"/g).length, 1);
    noStyle(html);
  }
});

test('no failed call, no health answer or a damaged one: no line and no empty box', async () => {
  for (const health of [{ legs: [], failures: [] }, { legs: [] }, { failures: 'x' }, { failures: [null, { provider: 'gemini' }, { provider: 'gemini', counts: { busy: 'many' } }] }]) {
    const { html } = await drawn({ health });
    assert.doesNotMatch(html, /ai-fails/);
  }
});

test('every class the app stores has its words, one and many', () => {
  for (const cls of [...FAILURE_CLASSES, 'unknown']) { // 'unknown': the summary's word for calls stored before there was a class
    assert.ok(A.failures.one[cls] ?? A.failures.many[cls], cls);
    assert.match(A.failures.many[cls], /\{n\}/, cls);
  }
});
