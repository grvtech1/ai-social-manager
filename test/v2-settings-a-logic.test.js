// R4-V2 P7-S1: Settings part 1 (Accounts, System, AI): the pure logic, dependency-free (node built-ins and the feature's own pure modules).
// Written first. The views and the browser test cover the DOM; this file proves the rules: field values and the save bar count,
// the laptop-only rule, secrets are never carried to the screen, account cards, the setup checklist, the AI choices and key
// warnings, the emergency stop confirm, backups, the bounded job wait and the words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { STRINGS } from '../public/v2/strings/en.js';
import { foldState, getPath, parseLines, linesText, parseField, formatField, changedPaths, buildPatch, validateAll } from '../public/v2/features/settings/settings-a.values.js';
import { isLaptopOnly, accountCard, setupChecklist, expiryText, pairingLeft, deviceRows, phoneSteps, dayText } from '../public/v2/features/settings/accounts.model.js';
import { safeAuthUrl, startConnect, sendToken, disconnect, setPhoneAccess } from '../public/v2/features/settings/accounts.api.js';
import { saveSecret, removeSecret, loadSecrets } from '../public/v2/features/settings/ai.api.js';
import { backupNow, pruneOldRows, setEmergencyStop, setPause } from '../public/v2/features/settings/system.api.js';
import { saveSettings } from '../public/v2/features/settings/settings-a.api.js';
import { ALL_AI_FIELDS, AI_FIELDS, priceText } from '../public/v2/features/settings/ai.model.js';
import { ALL_SYSTEM_FIELDS } from '../public/v2/features/settings/system.model.js';
import { secretRows, secretCheck, PROVIDER_KEYS } from '../public/v2/features/settings/secrets.model.js';
import { prettyModel, legStatus, freeKeyWarning, aiChoices, currentAiChoice, aiSavePatch, FREE_LEGS } from '../public/v2/features/settings/ai.model.js';
import { estopPlan, pauseRows, backupRows, backupSummary, sizeText, stampIso, workerLine, kaggleRows, failPercent, waitForJob, whenText } from '../public/v2/features/settings/system.model.js';

const T = STRINGS.settingsA;
const ROOT = path.resolve(import.meta.dirname, '..');
const FEATURE = path.join(ROOT, 'public', 'v2', 'features', 'settings');
// the folder also holds the files of P7-S2 (settings-b.*, brand, voice, rules, the route): only S1's own files are checked here
const MY_FILES = () => fs.readdirSync(FEATURE).filter((n) => /^(accounts|ai|secrets|system|settings-a)[.-].*.js$/.test(n));
const readFeature = (name) => fs.readFileSync(path.join(FEATURE, name), 'utf8');

// ---------- values: the one place that turns form text into settings values and counts changes ----------

test('getPath reads a dotted path and gives undefined when a step is missing', () => {
  const s = Object.freeze({ ai: { local: { threads: 2 } } });
  assert.equal(getPath(s, 'ai.local.threads'), 2);
  assert.equal(getPath(s, 'ai.local.nothing.deeper'), undefined);
  assert.equal(getPath(null, 'a.b'), undefined);
});

test('lines: trimmed, blanks dropped, round trip', () => {
  assert.deepEqual(parseLines(' gemini \n\n openrouter\r\n  '), ['gemini', 'openrouter']);
  assert.equal(linesText(['a', 'b']), 'a\nb');
  assert.equal(linesText(undefined), '');
});

test('parseField: numbers need a real number inside the range, with a plain sentence when wrong', () => {
  const spec = { path: 'budget.dailyUsd', type: 'number', min: 0, max: 100, label: 'Daily limit' };
  assert.deepEqual(parseField(spec, '2.5'), { ok: true, value: 2.5 });
  assert.equal(parseField(spec, '').ok, false);
  assert.equal(parseField(spec, 'abc').ok, false);
  assert.equal(parseField(spec, '-1').ok, false);
  assert.match(parseField(spec, '101').error, /0 to 100/);
  assert.equal(parseField({ ...spec, min: undefined, max: undefined }, 'Infinity').ok, false);
});

test('parseField: select must be one of the options, switch is a boolean, lines can be numbers, text is trimmed and limited', () => {
  assert.equal(parseField({ type: 'select', options: [{ value: 'low' }, { value: 'high' }] }, 'high').value, 'high');
  assert.equal(parseField({ type: 'select', options: [{ value: 'low' }] }, 'max').ok, false);
  assert.deepEqual(parseField({ type: 'switch' }, true), { ok: true, value: true });
  assert.deepEqual(parseField({ type: 'lines' }, 'a\nb'), { ok: true, value: ['a', 'b'] });
  assert.deepEqual(parseField({ type: 'lines', numeric: true }, '24\n72\n'), { ok: true, value: [24, 72] });
  assert.equal(parseField({ type: 'lines', numeric: true }, '24\nsoon').ok, false);
  assert.deepEqual(parseField({ type: 'text', max: 5 }, ' abc '), { ok: true, value: 'abc' });
  assert.equal(parseField({ type: 'text', max: 5 }, 'abcdefg').ok, false);
});

test('formatField is the inverse of parseField for what a control shows', () => {
  assert.equal(formatField({ type: 'lines' }, ['a', 'b']), 'a\nb');
  assert.equal(formatField({ type: 'number' }, 3), '3');
  assert.equal(formatField({ type: 'number' }, undefined), '');
  assert.equal(formatField({ type: 'text' }, null), '');
});

test('changedPaths counts only fields whose value really changed (the save bar number)', () => {
  const specs = [{ path: 'a', type: 'number' }, { path: 'b.c', type: 'lines' }, { path: 'd', type: 'switch' }];
  const before = { a: 1, b: { c: ['x'] }, d: false };
  assert.deepEqual(changedPaths(specs, before, { a: 1, b: { c: ['x'] }, d: false }), []);
  assert.deepEqual(changedPaths(specs, before, { a: 2, b: { c: ['x', 'y'] }, d: false }), ['a', 'b.c']);
  // typing a change and typing it back is no change at all
  assert.deepEqual(changedPaths(specs, before, { a: 1, b: { c: ['x'] }, d: false }).length, 0);
});

test('changedPaths: a setting the file does not have yet equals an empty control (no phantom change on the save bar)', () => {
  const specs = [{ path: 'a.text', type: 'text' }, { path: 'a.list', type: 'lines' }, { path: 'a.on', type: 'switch' }, { path: 'a.n', type: 'number' }];
  assert.deepEqual(changedPaths(specs, {}, { a: { text: '', list: [], on: false } }), []);
  assert.deepEqual(changedPaths(specs, { a: { on: false } }, { a: { text: 'x', list: ['y'], on: true, n: 0 } }), ['a.text', 'a.list', 'a.on', 'a.n'], 'a typed 0 is a real value');
});

test('buildPatch makes a nested object and never changes its input', () => {
  const entries = Object.freeze([Object.freeze({ path: 'ai.local.threads', value: 2 }), Object.freeze({ path: 'ai.local.baseUrl', value: 'http://127.0.0.1:11434' }), Object.freeze({ path: 'budget.dailyUsd', value: 1 })]);
  assert.deepEqual(buildPatch(entries), { ai: { local: { threads: 2, baseUrl: 'http://127.0.0.1:11434' } }, budget: { dailyUsd: 1 } });
  assert.deepEqual(buildPatch([]), {});
});

test('validateAll returns every typed value or an error for each bad field, keyed by path', () => {
  const specs = [{ path: 'n', type: 'number', min: 1 }, { path: 'l', type: 'lines' }, { path: 'x', type: 'number' }];
  const ok = validateAll(specs, { n: '3', l: 'a\nb', x: '0' });
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.values, { n: 3, l: ['a', 'b'], x: 0 });
  const bad = validateAll(specs, { n: '0', l: '', x: 'no' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['n', 'x']);
});

// ---------- the laptop-only rule ----------

test('isLaptopOnly: the server code laptop_only means this is a phone, anything else does not', () => {
  assert.equal(isLaptopOnly({ code: 'laptop_only' }), true);
  assert.equal(isLaptopOnly({ code: 'bad_request' }), false);
  assert.equal(isLaptopOnly(null), false);
  assert.equal(isLaptopOnly(new Error('x')), false);
});

// ---------- accounts ----------

const NOW = new Date('2026-11-06T10:00:00Z');
const youtube = { status: 'connected', account_name: 'Gaurav Pal', token_expires_at: '2026-11-08T10:00:00Z', last_error: null, clientConfigured: true, redirectUri: 'http://127.0.0.1:8787/oauth/youtube', requestedScopes: ['x/youtube.upload'] };

test('expiryText says when a sign-in ends in plain words', () => {
  assert.equal(expiryText(null, NOW), null);
  assert.deepEqual(expiryText('2026-12-21T12:00:00Z', NOW, 'UTC'), { text: 'Signed in until 21 Dec', soon: false, expired: false });
  assert.equal(expiryText('2026-11-08T10:00:00Z', NOW).soon, true);
  assert.equal(expiryText('2026-11-08T10:00:00Z', NOW, 'UTC').text, 'Signed in until 8 Nov. Reconnect soon.');
  assert.equal(expiryText('2026-11-01T00:00:00Z', NOW).expired, true);
});

test('accountCard: connected YouTube offers Disconnect, never Connect, and says the channel', () => {
  const c = accountCard('youtube', youtube, { now: NOW });
  assert.equal(c.status, 'connected');
  assert.equal(c.statusWord, T.accounts.status.connected);
  assert.match(c.line, /Gaurav Pal/);
  assert.deepEqual(c.actions.map((a) => a.action), ['disconnect']);
  // 15 Nov 2026: for YouTube token_expires_at is the one-hour access pass the app renews by itself, not the end of his
  // sign-in; showing it said "The sign-in ended on 15 Nov" in orange on a healthy account. A failed renewal shows an error.
  assert.equal(c.expiry, null, 'no expiry line for YouTube');
  const past = accountCard('youtube', { ...youtube, token_expires_at: '2026-11-01T00:00:00Z' }, { now: NOW });
  assert.equal(past.expiry, null, 'an hour-old access pass is not "sign-in ended"');
  const ig = accountCard('instagram', { status: 'connected', account_name: 'aipop_up', token_expires_at: '2026-12-21T12:00:00Z', appConfigured: true, tunnelHelper: true }, { now: NOW });
  assert.match(ig.expiry.text, /21 Dec/, 'Instagram keeps its real sign-in end');
});

test('accountCard: not connected YouTube offers Connect, and says why when the Google client is missing', () => {
  const ok = accountCard('youtube', { ...youtube, status: 'disconnected', account_name: null, token_expires_at: null }, { now: NOW });
  assert.equal(ok.status, 'off');
  assert.deepEqual(ok.actions.map((a) => [a.action, Boolean(a.disabledReason)]), [['connect', false]]);
  const missing = accountCard('youtube', { ...youtube, status: 'disconnected', clientConfigured: false }, { now: NOW });
  assert.equal(missing.actions[0].disabledReason, T.accounts.needs.youtubeKeys);
  assert.equal(missing.needs.find((n) => n.id === 'client').ok, false);
});

test('accountCard: an expired sign-in says so and offers Reconnect (not a silent "Connected")', () => {
  const c = accountCard('instagram', { status: 'expired', appConfigured: true, last_error: 'Long-lived token expired', details: {} }, { now: NOW });
  assert.equal(c.status, 'needs');
  assert.equal(c.statusWord, T.accounts.status.needs);
  assert.deepEqual(c.actions.map((a) => a.action), ['connect', 'token']);
});

test('accountCard: Instagram connected also offers "Try Trial Reel again" only when Instagram refused one', () => {
  const base = { status: 'connected', account_name: 'aipop', appConfigured: true, details: { accountType: 'CREATOR', trialReelIneligible: false } };
  assert.deepEqual(accountCard('instagram', base, { now: NOW }).actions.map((a) => a.action), ['disconnect']);
  const refused = accountCard('instagram', { ...base, details: { ...base.details, trialReelIneligible: true } }, { now: NOW });
  assert.deepEqual(refused.actions.map((a) => a.action), ['disconnect', 'resetTrial']);
});

test('accountCard: Facebook connects by pasting a token, needs the app keys first, and gives a link only for https pages', () => {
  const fb = { status: 'disconnected', appConfigured: false, requestedScopes: ['pages_manage_posts'], details: {} };
  const c = accountCard('facebook', fb, { now: NOW });
  assert.deepEqual(c.actions.map((a) => a.action), ['token']);
  assert.equal(c.actions[0].disabledReason, T.accounts.needs.facebookKeys);
  const linked = accountCard('facebook', { ...fb, status: 'connected', appConfigured: true, account_name: 'My Page', details: { link: 'https://facebook.com/mypage' } }, { now: NOW });
  assert.equal(linked.link, 'https://facebook.com/mypage');
  assert.equal(accountCard('facebook', { ...fb, status: 'connected', appConfigured: true, details: { link: 'javascript:alert(1)' } }, { now: NOW }).link, null);
});

test('accountCard: on a phone every action is shown but unavailable, with the laptop reason', () => {
  const c = accountCard('youtube', youtube, { now: NOW, readOnly: true });
  assert.ok(c.actions.length > 0);
  for (const a of c.actions) assert.equal(a.disabledReason, T.readOnly.short);
});

test('accountCard: the stored error is shown in plain words, and the technical text is kept apart', () => {
  const c = accountCard('instagram', { status: 'connected', account_name: 'a', appConfigured: true, details: {}, last_error: 'Something odd happened' }, { now: NOW });
  assert.equal(c.error.technical, 'Something odd happened');
  assert.ok(c.error.what.length > 0);
});

test('setupChecklist: counts done steps, the first unfinished step is the one to do next, nothing is marked done by guess', () => {
  const settings = { brand: { name: 'AI PopUp', handles: { instagram: 'aipop', youtube: '' } }, production: { voice: { provider: 'kokoro' } } };
  const accounts = { youtube: { status: 'connected' }, instagram: { status: 'expired' }, facebook: { status: 'disconnected' } };
  const phone = { serving: false, devices: [] };
  const list = setupChecklist({ settings, accounts, phone });
  assert.equal(list.total, 6);
  assert.deepEqual(list.steps.map((s) => [s.id, s.done]), [['brand', true], ['youtube', true], ['instagram', false], ['facebook', false], ['voice', true], ['phone', false]]);
  assert.equal(list.done, 3);
  assert.equal(list.next.id, 'instagram');
  assert.equal(setupChecklist({ settings, accounts, phone: null }).steps.find((s) => s.id === 'phone').done, false);
});

test('setupChecklist: with everything done there is no next step', () => {
  const settings = { brand: { name: 'x', handles: { youtube: 'y' } }, production: { voice: { provider: 'upload' } } };
  const accounts = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } };
  const list = setupChecklist({ settings, accounts, phone: { serving: true, devices: [{ id: 'd' }] } });
  assert.equal(list.done, 6);
  assert.equal(list.next, null);
});

test('phoneSteps: each step is done or to do from what Tailscale reports', () => {
  const steps = phoneSteps({ tailscale: { installed: true, running: true, httpsReady: false }, serving: false });
  assert.deepEqual(steps.map((s) => s.done), [true, true, false, false]);
  assert.equal(phoneSteps(null).every((s) => !s.done), true);
});

test('pairingLeft: counts down from the server time and ends with the expired words', () => {
  const end = '2026-11-06T10:05:00Z';
  assert.equal(pairingLeft(end, new Date('2026-11-06T10:03:30Z')), T.phone.codeLeft.replace('{time}', '1:30'));
  assert.equal(pairingLeft(end, new Date('2026-11-06T10:06:00Z')), T.phone.codeExpired);
  assert.equal(pairingLeft('nonsense', NOW), T.phone.codeExpired);
});

test('an empty date stays empty (never 1 Jan 1970), and a phone never used says so', () => {
  assert.equal(dayText(null), '');
  assert.equal(dayText(undefined), '');
  assert.equal(whenText(null), '');
  assert.equal(whenText('2026-11-06T14:30:00Z', 'UTC'), '6 Nov, 14:30');
  assert.equal(deviceRows([{ id: 'x', name: 'Old phone', createdAt: '2026-10-01T00:00:00Z', lastSeenAt: null }], 'UTC')[0].lastSeen, T.phone.neverUsed);
});

test('deviceRows never carries a key or a token, only name and dates', () => {
  const rows = deviceRows([{ id: 'd1', name: 'Pixel', createdAt: '2026-10-01T00:00:00Z', lastSeenAt: '2026-11-05T00:00:00Z', keyHash: 'SECRETHASH', token: 'T' }]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['created', 'id', 'lastSeen', 'name']);
  assert.equal(JSON.stringify(rows).includes('SECRETHASH'), false);
});

// ---------- secrets: a value is never read back, shown or logged ----------

const SERVER_LIST = [
  { name: 'gemini_api_key', label: 'Gemini API key', group: 'AI', hint: 'aistudio.google.com', configured: true, updatedAt: '2026-11-01T00:00:00Z', scheme: 'dpapi', value: 'AIza-LEAK-ME', internal: false },
  { name: 'groq_api_key', label: 'Groq API key', group: 'AI', configured: false, internal: false },
  { name: 'kaggle_api_token', label: 'Kaggle API token', group: 'Kaggle', configured: true, internal: false, updatedAt: '2026-10-01T00:00:00Z' },
  { name: 'youtube_refresh', label: 'YouTube sign-in', group: 'Accounts', configured: true, internal: true },
];

test('secretRows keeps only name, label, hint, group, is-set and date: a value the server should not send is dropped', () => {
  const g = secretRows(SERVER_LIST);
  const flat = g.groups.flatMap((x) => x.rows);
  assert.equal(JSON.stringify(g).includes('AIza-LEAK-ME'), false);
  assert.equal(JSON.stringify(g).includes('dpapi'), false, 'the storage scheme is a system word');
  for (const row of flat) assert.deepEqual(Object.keys(row).sort(), ['hint', 'label', 'name', 'set', 'updated']);
  assert.equal(flat.find((r) => r.name === 'gemini_api_key').set, true);
  assert.equal(flat.find((r) => r.name === 'groq_api_key').set, false);
});

test('secretRows: internal sign-in tokens are listed apart as "stored" or "none" and cannot be edited here', () => {
  const g = secretRows(SERVER_LIST);
  assert.deepEqual(g.connected, [{ label: 'YouTube sign-in', set: true }]);
  assert.equal(g.groups.flatMap((x) => x.rows).some((r) => r.name === 'youtube_refresh'), false);
});

test('secretRows: AI keys come first, then the rest in the server order; unknown input is safe', () => {
  assert.deepEqual(secretRows(SERVER_LIST).groups.map((x) => x.group), ['AI', 'Kaggle']);
  assert.deepEqual(secretRows(undefined), { groups: [], connected: [] });
  assert.deepEqual(secretRows([null, { configured: true }]).groups, []);
});

test('secretCheck: empty or spaces only is refused with a sentence; a pasted value is trimmed and never echoed in the answer', () => {
  assert.equal(secretCheck('').ok, false);
  assert.equal(secretCheck('   ').ok, false);
  const r = secretCheck('  sk-abc123  ');
  assert.deepEqual(Object.keys(r).sort(), ['ok', 'value']);
  assert.equal(r.value, 'sk-abc123');
  const bad = secretCheck('x'.repeat(5000));
  assert.equal(bad.ok, false);
  assert.equal(JSON.stringify(bad).includes('xxxxx'), false);
  assert.equal(secretCheck('line1\nline2').ok, false, 'a secret is one line');
});

test('PROVIDER_KEYS names the key slot of each main AI the chooser offers', () => {
  assert.equal(PROVIDER_KEYS.openai, 'openai_api_key');
  assert.equal(PROVIDER_KEYS.gemini, 'gemini_api_key');
  assert.equal(PROVIDER_KEYS.anthropic, 'anthropic_api_key');
});

// ---------- AI ----------

test('prettyModel makes model ids readable', () => {
  assert.equal(prettyModel('gpt-5.5'), 'GPT-5.5');
  assert.equal(prettyModel('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
  assert.equal(prettyModel('gemini-3.8-flash'), 'Gemini 3.8 Flash');
});

test('legStatus: saved, missing, or half saved (Cloudflare needs token and account ID)', () => {
  const has = (set) => (name) => set.includes(name);
  const cf = FREE_LEGS.find((l) => l.id === 'cloudflare');
  assert.equal(legStatus(cf, has(['cloudflare_api_token', 'cloudflare_account_id'])).code, 'saved');
  assert.equal(legStatus(cf, has(['cloudflare_api_token'])).code, 'half');
  assert.equal(legStatus(cf, has([])).code, 'none');
  assert.equal(legStatus(FREE_LEGS.find((l) => l.id === 'gemini'), has(['gemini_api_key'])).tone, 'ok');
});

test('freeKeyWarning: free fallbacks on with no key, or only keys that cannot do private work', () => {
  const has = (set) => (name) => set.includes(name);
  assert.equal(freeKeyWarning({ freeFallbacks: false, has: has([]) }), null);
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: has([]) }), 'none');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: has(['groq_api_key']) }), 'public_only');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: has(['cloudflare_api_token']) }), 'none', 'a Cloudflare token without the account ID is not a key');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: has(['gemini_api_key']) }), null);
});

test('aiChoices: five choices, each with key status from the secrets list; local and "no AI" need no key', () => {
  const choices = aiChoices({ provider: 'gemini' }, (n) => n === 'gemini_api_key');
  assert.deepEqual(choices.map((c) => c.id), ['openai', 'gemini', 'anthropic', 'local', 'template']);
  assert.equal(choices.find((c) => c.id === 'gemini').keySet, true);
  assert.equal(choices.find((c) => c.id === 'gemini').current, true);
  assert.equal(choices.find((c) => c.id === 'openai').keySet, false);
  assert.equal(choices.find((c) => c.id === 'local').keySet, null);
  assert.equal(currentAiChoice({ provider: 'unknown' }).id, 'template');
});

test('aiSavePatch: provider and model only, so nothing else in ai.* is overwritten', () => {
  assert.deepEqual(aiSavePatch('gemini', 'gemini-3.8-flash'), { ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash' } } });
  assert.deepEqual(aiSavePatch('openai', 'gpt-5.5'), { ai: { provider: 'openai_compatible', openaiCompatible: { model: 'gpt-5.5' } } });
  assert.deepEqual(aiSavePatch('template', null), { ai: { provider: 'template' } });
  assert.throws(() => aiSavePatch('nope', 'x'), /unknown/i);
});

// ---------- System ----------

test('estopPlan: stopping is a danger confirm that says what stops; Cancel is the first and default choice', () => {
  const stop = estopPlan(false);
  assert.equal(stop.nextOn, true);
  assert.equal(stop.danger, true);
  assert.equal(stop.cancelLabel, T.system.estop.cancel);
  assert.notEqual(stop.confirmLabel, stop.cancelLabel);
  assert.match(stop.title, /Stop all publishing/);
  const release = estopPlan(true);
  assert.equal(release.nextOn, false);
  assert.equal(release.danger, false);
  assert.match(release.confirmLabel, /Release/);
});

test('the emergency stop uses the v2 confirm dialog, with no browser confirm() anywhere in the three sections', () => {
  const sys = readFeature('system.safety.js');
  assert.match(sys, /confirmDialog/);
  for (const f of MY_FILES()) {
    assert.equal(/\bconfirm\s*\(/.test(readFeature(f).replace(/confirmDialog\(/g, '')), false, `${f} must not call confirm(`);
  }
});

test('pauseRows: four switches with words, state from the server', () => {
  const rows = pauseRows({ worker: true, scheduler: false, paidGeneration: false, publishing: true });
  assert.deepEqual(rows.map((r) => r.key), ['worker', 'scheduler', 'paidGeneration', 'publishing']);
  assert.deepEqual(rows.map((r) => r.on), [true, false, false, true]);
  assert.ok(rows.every((r) => r.label.length > 3));
  assert.equal(pauseRows(undefined).every((r) => r.on === false), true);
});

test('workerLine: one sentence for the background work, paused first', () => {
  assert.equal(workerLine({ worker: { running: false } }), T.system.worker.paused);
  assert.equal(workerLine({ worker: { running: true, current: { type: 'content.render' } } }), T.system.worker.busy.replace('{job}', 'content.render'));
  assert.equal(workerLine({ worker: { running: true, current: null } }), T.system.worker.idle);
  assert.equal(workerLine({ worker: { running: true, health: { ok: false, problem: 'Disk is full' } } }), 'Disk is full');
});

test('sizeText and stampIso', () => {
  assert.equal(sizeText(1_500_000), '1.5 MB');
  assert.equal(sizeText(2_340_000_000), '2.34 GB');
  assert.equal(sizeText(0), '0.0 MB');
  assert.equal(stampIso('2026-10-18T02-30-00-000Z'), '2026-10-18T02:30:00.000Z');
});

test('backupRows: newest first, with what each backup holds and its size', () => {
  const rows = backupRows([
    { name: 'a', createdAt: '2026-11-01T00:00:00Z', databaseOnly: true, size: 1_000_000 },
    { name: 'b', createdAt: '2026-11-05T00:00:00Z', databaseOnly: false, size: 5_000_000_000 },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ['b', 'a']);
  assert.equal(rows[0].holds, T.system.backups.withRecordings);
  assert.equal(rows[1].holds, T.system.backups.databaseOnly);
  assert.equal(rows[0].size, '5.00 GB');
  assert.deepEqual(backupRows(undefined), []);
});

test('backupSummary says what was written and never hides a failed copy to the backup folder', () => {
  assert.match(backupSummary({ size: 3_000_000, databaseOnly: true }), /3\.0 MB/);
  assert.match(backupSummary({ size: 1, vault: { newUploads: 2, newBytes: 4e6, uploads: 9 } }), /2 new files/);
  assert.match(backupSummary({ size: 1, vaultError: 'Drive is offline' }), /Drive is offline/);
  assert.equal(backupSummary({ note: 'Queued.' }), 'Queued.');
});

test('kaggleRows: slot, user, jobs it does, hours used this week, and a "nearly used" flag', () => {
  const k = { budgetMinutes: 1800, reserveMinutes: 30, accounts: [{ slot: 1, configured: true, owner: 'grv', minutes: 1790, roles: ['render'] }, { slot: 2, configured: false, owner: null, minutes: 0, roles: [] }] };
  const rows = kaggleRows(k);
  assert.equal(rows[0].user, 'grv');
  assert.equal(rows[0].nearlyUsed, true);
  assert.equal(rows[0].does, 'Video render');
  assert.equal(rows[1].user, T.system.kaggle.noToken);
  assert.equal(rows[1].does, T.system.kaggle.nothing);
  assert.equal(rows[0].used, '29.8 of 30.0 hours');
});

test('failPercent: a rate that is honest about no data', () => {
  assert.equal(failPercent({ total: 0, failed: 0 }), null);
  assert.equal(failPercent({ total: 8, failed: 2 }), 25);
});

test('waitForJob is bounded: it stops on success, on failure, on abort and on the time limit', async () => {
  const seq = (statuses) => { let i = 0; return async () => ({ job: { status: statuses[Math.min(i++, statuses.length - 1)], last_error: 'boom', result: { ok: 1 } } }); };
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  const ok = await waitForJob(seq(['queued', 'running', 'succeeded']), 'j1', { sleep, everyMs: 10, maxMs: 1000 });
  assert.equal(ok.status, 'succeeded');
  assert.equal(sleeps.length, 2);
  const failed = await waitForJob(seq(['failed']), 'j1', { sleep, everyMs: 10, maxMs: 1000 });
  assert.equal(failed.status, 'failed');
  await assert.rejects(waitForJob(seq(['running']), 'j1', { sleep, everyMs: 10, maxMs: 50 }), (e) => e.code === 'wait_timeout');
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(waitForJob(seq(['running']), 'j1', { sleep, everyMs: 10, maxMs: 1000, signal: ctl.signal }), (e) => e.name === 'AbortError');
});

test('waitForJob never asks more times than the time limit allows (no unbounded loop)', async () => {
  let asked = 0;
  const get = async () => { asked += 1; return { job: { status: 'running' } }; };
  await assert.rejects(waitForJob(get, 'j', { sleep: async () => {}, everyMs: 100, maxMs: 1000 }), (e) => e.code === 'wait_timeout');
  assert.ok(asked <= 11, `asked ${asked} times`);
});

// ---------- the words ----------

test('settingsA strings: simple English, no system words, no Hinglish, every leaf is a non-empty string', () => {
  const leaves = [];
  const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') walk(v, `${p}.${k}`); else leaves.push([`${p}.${k}`, v]); } };
  walk(T, 'settingsA');
  assert.ok(leaves.length > 80, `only ${leaves.length} strings`);
  const banned = /DPAPI|SQLite|reconcil|\bJSON\b|\bhash\b|\bOAuth\b|refresh token|\bscopes?\b|\bjob_events\b|\bpayload\b|\bendpoint\b/i;
  for (const [key, text] of leaves) {
    assert.equal(typeof text, 'string', key);
    assert.ok(text.trim().length > 0, key);
    assert.equal(banned.test(text), false, `${key}: ${text}`);
    assert.equal(/ — /.test(text), false, `${key}: use a full stop, not a long dash`);
  }
});

test('secrets wording: says it is saved on this PC, never shown again, never logged; does not promise more than that', () => {
  assert.match(T.secrets.intro, /never shown again/i);
  assert.match(T.secrets.intro, /never written to logs|never logged/i);
  assert.match(T.secrets.intro, /this PC/i);
  assert.equal(/\bsafe\b|\bunhackable\b|\bsecure\b/i.test(T.secrets.intro), false, 'no safety promise');
  assert.match(T.readOnly.reason, /laptop/i);
});

test('every settingsA string the code reads exists (a page cannot print "undefined"), through aliases like const A = T.accounts', () => {
  const missing = [];
  for (const f of MY_FILES()) {
    const src = readFeature(f);
    // "const T = STRINGS.settingsA;" or "...settingsA.system;" is the root of that file; "const E = T.estop;" is a branch of the root
    const rootDef = src.match(/\bconst T = STRINGS\.settingsA((?:\.\w+)*);/);
    const tBase = rootDef ? rootDef[1].replace(/^\./, '') : '';
    const roots = new Map([['T', tBase]]);
    for (const m of src.matchAll(/\bconst (\w+) = T((?:\.\w+)+);/g)) roots.set(m[1], [tBase, m[2].replace(/^\./, '')].filter(Boolean).join('.'));
    for (const [alias, base] of roots) {
      if (alias === 'STRINGS.settingsA') continue;
      for (const m of src.matchAll(new RegExp(`(?<![\\w.])${alias}\\.([A-Za-z]\\w*(?:\\.[A-Za-z]\\w*)*)`, 'g'))) {
        const full = base ? `${base}.${m[1]}` : m[1];
        if (getPath(T, full) === undefined) missing.push(`${f}: ${alias}.${m[1]}`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('every field spec has its label in strings (AI and System), and a select has labelled options', () => {
  for (const s of ALL_AI_FIELDS) assert.ok(T.ai.fields[s.key]?.label, `ai field ${s.key}`);
  for (const s of ALL_SYSTEM_FIELDS) assert.ok(T.system.fields[s.key]?.label, `system field ${s.key}`);
  for (const s of [...ALL_AI_FIELDS, ...ALL_SYSTEM_FIELDS].filter((x) => x.type === 'select')) assert.ok(s.options.length >= 2, s.key);
});

test('field specs use the limits of the server (src/core/settings.js), so an accepted value is a saved value', () => {
  const by = (p) => ALL_AI_FIELDS.find((s) => s.path === p);
  assert.deepEqual([by('ai.local.threads').min, by('ai.local.threads').max], [1, 4]);
  assert.deepEqual([by('ai.local.contextTokens').min, by('ai.local.contextTokens').max], [2048, 8192]);
  assert.equal(by('budget.perJobMaxUsd').max, 100);
  assert.equal(by('budget.monthlyUsd').max, 10000);
  assert.deepEqual(ALL_SYSTEM_FIELDS.find((s) => s.path === 'backup.keep').max, 60);
  assert.equal(new Set([...ALL_AI_FIELDS, ...ALL_SYSTEM_FIELDS].map((s) => s.path)).size, ALL_AI_FIELDS.length + ALL_SYSTEM_FIELDS.length, 'no path twice');
  assert.equal(AI_FIELDS.tasks.length, 6);
});

test('the private tasks (scene rewrites, comment replies) can only pick a leg that may do private work', () => {
  const task = (k) => ALL_AI_FIELDS.find((s) => s.key === k).options.map((o) => o.value);
  assert.deepEqual(task('taskScene'), ['gemini', 'openrouter']);
  assert.deepEqual(task('taskComments'), ['gemini', 'openrouter']);
  assert.ok(task('taskScript').includes('groq'));
});

test('safeAuthUrl opens https addresses only', () => {
  assert.equal(safeAuthUrl('https://accounts.google.com/o/oauth2/auth?x=1'), 'https://accounts.google.com/o/oauth2/auth?x=1');
  assert.equal(safeAuthUrl('http://example.com'), null);
  assert.equal(safeAuthUrl('javascript:alert(1)'), null);
  assert.equal(safeAuthUrl(undefined), null);
});

test('priceText: free key, unknown price, your own rates, list price', () => {
  assert.equal(priceText({ freeTier: true }), T.ai.price.free);
  assert.equal(priceText(null), T.ai.price.unknown);
  assert.match(priceText({ yours: true, inputPerMTok: 1, outputPerMTok: 2 }), /\$1 in and \$2 out/);
  assert.equal(priceText({ yours: true, inputPerMTok: 0, outputPerMTok: 0 }), T.ai.price.noRates);
  assert.match(priceText({ inputPerMTok: 0.3, outputPerMTok: 2.5 }), /\$0\.3 in/);
});

// ---------- the calls: what is sent, what is kept, what is never logged ----------

/** A fake api: records every call, answers from a table of path -> value | function. */
function fakeCall(answers = {}) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    const hit = answers[`${method} ${path}`];
    if (typeof hit === 'function') return hit(body);
    if (hit instanceof Error) throw hit;
    return hit ?? {};
  };
  return { call, calls };
}
const asks = (fn) => fn(); // the shared query without the cache: just run the fetcher

test('startConnect opens only an https sign-in page and names the platform in the path', async () => {
  const { call, calls } = fakeCall({ 'POST /api/accounts/youtube/connect': { authUrl: 'https://accounts.google.com/x' } });
  assert.equal(await startConnect('youtube', { call }), 'https://accounts.google.com/x');
  assert.equal(calls[0].path, '/api/accounts/youtube/connect');
  const bad = fakeCall({ 'POST /api/accounts/youtube/connect': { authUrl: 'http://evil.example/x' } });
  await assert.rejects(startConnect('youtube', { call: bad.call }), /not safe/);
});

test('sendToken: Instagram sends the token alone; Facebook with several Pages asks which one and keeps only names', async () => {
  const ig = fakeCall();
  assert.deepEqual(await sendToken('instagram', { token: 'T1', pageId: 'ignored' }, { call: ig.call }), { connected: true });
  assert.deepEqual(ig.calls[0].body, { token: 'T1' });
  const several = Object.assign(new Error('choose'), { code: 'choose_page', details: { pages: [{ id: 1, name: 'A', canPost: true, access_token: 'PAGE-SECRET' }, { id: 2, name: 'B', canPost: false }] } });
  const fb = fakeCall({ 'POST /api/accounts/facebook/token': several });
  const r = await sendToken('facebook', { token: 'T2' }, { call: fb.call });
  assert.deepEqual(r, { choose: [{ id: '1', name: 'A', canPost: true }, { id: '2', name: 'B', canPost: false }] });
  assert.equal(JSON.stringify(r).includes('PAGE-SECRET'), false);
  const other = fakeCall({ 'POST /api/accounts/facebook/token': Object.assign(new Error('Facebook said no'), { code: 'bad_token' }) });
  await assert.rejects(sendToken('facebook', { token: 'T3' }, { call: other.call }), /Facebook said no/);
});

test('disconnect and phone access call the right paths', async () => {
  const f = fakeCall();
  await disconnect('instagram', { call: f.call });
  await setPhoneAccess(true, { call: f.call });
  assert.deepEqual(f.calls.map((c) => [c.method, c.path, c.body]), [['POST', '/api/accounts/instagram/disconnect', undefined], ['POST', '/api/phone/serve', { on: true }]]);
});

test('saveSecret puts the value in ONE request body and writes nothing to the console, also when the call fails', async () => {
  const logged = [];
  const originals = Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, console[k]]));
  for (const k of Object.keys(originals)) console[k] = (...args) => logged.push(args.join(' '));
  try {
    const ok = fakeCall();
    await saveSecret('gemini_api_key', 'sk-VALUE-1', { call: ok.call });
    assert.deepEqual(ok.calls.map((c) => [c.method, c.path, c.body]), [['PUT', '/api/secrets/gemini_api_key', { value: 'sk-VALUE-1' }]]);
    const bad = fakeCall({ 'PUT /api/secrets/groq_api_key': new Error('The server said no') });
    await assert.rejects(saveSecret('groq_api_key', 'sk-VALUE-2', { call: bad.call }), /server said no/);
    await removeSecret('groq_api_key', { call: ok.call });
  } finally { Object.assign(console, originals); }
  assert.deepEqual(logged.filter((l) => l.includes('sk-VALUE')), []);
  assert.equal(JSON.stringify(logged).includes('sk-VALUE'), false);
});

test('loadSecrets drops a value the server should not send', async () => {
  const { call } = fakeCall({ 'GET /api/secrets': SERVER_LIST });
  const rows = await loadSecrets({ ask: (key, fn) => asks(fn), call });
  assert.equal(JSON.stringify(rows).includes('AIza-LEAK-ME'), false);
});

test('saveSettings sends the patch as it is, then reads fresh settings', async () => {
  const f = fakeCall({ 'GET /api/settings': { settings: { budget: { dailyUsd: 3 } }, problems: [] } });
  const answer = await saveSettings({ budget: { dailyUsd: 3 } }, { call: f.call, ask: (key, fn) => asks(fn) });
  assert.deepEqual(f.calls.map((c) => [c.method, c.path]), [['PUT', '/api/settings'], ['GET', '/api/settings']]);
  assert.deepEqual(f.calls[0].body, { budget: { dailyUsd: 3 } });
  assert.equal(answer.settings.budget.dailyUsd, 3);
});

test('setEmergencyStop and setPause send exactly what the switch says', async () => {
  const f = fakeCall({ 'POST /api/ops/emergency-stop': { emergencyStop: true } });
  assert.equal(await setEmergencyStop(true, { call: f.call }), true);
  await setPause('publishing', true, { call: f.call });
  assert.deepEqual(f.calls.map((c) => c.body), [{ on: true }, { component: 'publishing', paused: true }]);
});

// Wave-2 review (e): Today's Resume sends app:settings-changed so the top-bar pill reads the new state; System's pause switches did not.
test('setPause tells the app (app:settings-changed) once the server has answered, so the top-bar pill follows; a failed call tells nobody', async () => {
  const seen = [];
  const had = Object.getOwnPropertyDescriptor(globalThis, 'dispatchEvent');
  globalThis.dispatchEvent = (e) => { seen.push(e.type); return true; };
  try {
    const f = fakeCall({ 'POST /api/ops/pause': {} });
    await setPause('worker', false, { call: f.call });
    assert.deepEqual(seen, ['app:settings-changed']);
    await assert.rejects(setPause('worker', true, { call: async () => { throw new Error('offline'); } }), /offline/);
    assert.deepEqual(seen, ['app:settings-changed'], 'nothing was sent for the failed call');
  } finally {
    if (had) Object.defineProperty(globalThis, 'dispatchEvent', had); else delete globalThis.dispatchEvent;
  }
});

test('backupNow: a paused worker queues the backup and does not wait; a finished job returns; a failed job throws its own sentence', async () => {
  const sleep = async () => {};
  const paused = fakeCall({ 'POST /api/ops/backup': { id: 'j1' }, 'GET /api/ops': { ops: { paused: { worker: true } } } });
  assert.deepEqual(await backupNow({ call: paused.call, ask: (k, fn) => asks(fn), sleep }), { queued: true });
  assert.equal(paused.calls.some((c) => c.path.startsWith('/api/jobs/')), false, 'no waiting on a paused worker');
  let n = 0;
  const run = fakeCall({ 'POST /api/ops/backup': { id: 'j2' }, 'GET /api/ops': { ops: { paused: {} } }, 'GET /api/jobs/j2': () => ({ job: { status: ++n < 3 ? 'running' : 'succeeded', result: { size: 1e6 } } }) });
  const r = await backupNow({ call: run.call, ask: (k, fn) => asks(fn), sleep });
  assert.equal(r.job.status, 'succeeded');
  assert.equal(n, 3);
  const failed = fakeCall({ 'POST /api/ops/backup': { id: 'j3' }, 'GET /api/ops': { ops: { paused: {} } }, 'GET /api/jobs/j3': { job: { status: 'failed', last_error: 'Disk is full' } } });
  await assert.rejects(backupNow({ call: failed.call, ask: (k, fn) => asks(fn), sleep }), /Disk is full/);
});

test('pruneOldRows waits for the job and returns what it removed', async () => {
  const f = fakeCall({ 'POST /api/jobs/run/ops.prune': { id: 'p1' }, 'GET /api/jobs/p1': { job: { status: 'succeeded', result: { jobEvents: 4 } } } });
  assert.deepEqual(await pruneOldRows({ call: f.call, sleep: async () => {} }), { jobEvents: 4 });
});

// ---------- nothing the v1 Settings page could change is lost ----------
// Evaluates v1's own field table (public/js/views/setup.js SECTIONS) and checks that every field of the tabs ai, advanced (strategy, community minus
// community.*, cloud) has a home in these sections, with the same kind and the same options. S2 covers community.* and the other tabs (v2-settings-b-logic).
const setupSrc = fs.existsSync(path.join(ROOT, 'public', 'js', 'views', 'setup.js')) ? fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'setup.js'), 'utf8') : null;
test('coverage: every v1 field of the ai, strategy, cloud and (non community.*) community groups has a home here, same kind and options', { skip: !setupSrc }, async () => {
  const { AI_PROVIDER_FIELDS } = await import('../public/js/views/ai-provider-fields.js');
  const body = setupSrc.slice(setupSrc.indexOf('const SECTIONS = {'), setupSrc.indexOf('\n};\n', setupSrc.indexOf('const SECTIONS = {')) + 3);
  const legacy = new Function('AI_PROVIDER_FIELDS', "const CARD_STYLES = [{ value: 'blue' }, { value: 'pink' }, { value: 'neo' }]; " + body + '; return SECTIONS;')(AI_PROVIDER_FIELDS);
  const mine = new Map([...ALL_AI_FIELDS, ...ALL_SYSTEM_FIELDS].map((d) => [d.path, d]));
  const KIND = { number: ['number'], checkbox: ['switch'], select: ['select'], lines: ['lines'], time: ['time'], text: ['text'], textarea: ['text'] };
  const missing = [];
  const wrong = [];
  // the main AI choice (ai.provider, ai.<provider>.model) is the chooser, not a field of the table
  const CHOOSER = new Set(['ai.openaiCompatible.model', 'ai.gemini.model', 'ai.anthropic.model']);
  for (const group of ['ai', 'strategy', 'cloud', 'community']) {
    for (const [p, , type = 'text', , options] of legacy[group]) {
      if (p.startsWith('community.') || CHOOSER.has(p)) continue;
      const d = mine.get(p);
      if (!d) { missing.push(p); continue; }
      if (!KIND[type].includes(d.type)) wrong.push(p + ': ' + type + ' -> ' + d.type);
      if (type === 'select') {
        const want = options.map((o) => (typeof o === 'string' ? o : o.value)).sort();
        const have = d.options.map((o) => o.value).sort();
        if (JSON.stringify(want) !== JSON.stringify(have)) wrong.push(p + ': options ' + have + ' vs ' + want);
      }
    }
  }
  assert.deepEqual(missing, [], 'v1 fields with no home here');
  assert.deepEqual(wrong, []);
});

test('the v1 ai.fallbackModels.gemini select and the series JSON have a home (the chooser fallback model, the research tab series card)', () => {
  assert.ok(ALL_AI_FIELDS.some((d) => d.path === 'ai.fallbackModels.gemini'));
  assert.ok(T.system.series.title && T.system.series.invalid);
});

// ---------- Opus fix round: words for keys and secrets, and the static rules of the three sections ----------
test('every key the server lists has a simple-English name and hint here (the server label is only the fallback), with no arrows or system words', async () => {
  const { SECRET_DEFS } = await import('../src/core/secrets.js');
  const bad = /OAuth|Desktop app|Operations|→|Setup|DPAPI|Workers AI|Graph/;
  for (const [name, def] of Object.entries(SECRET_DEFS)) {
    if (def.internal) continue;
    const mapped = T.secrets.names[name];
    assert.ok(mapped?.label, name + ' has a name');
    assert.equal(bad.test(mapped.label + ' ' + (mapped.hint ?? '')), false, name + ' uses simple words');
    assert.ok(T.secrets.groups[def.group], 'group ' + def.group);
    assert.equal(bad.test(T.secrets.groups[def.group]), false);
  }
});

test('secretRows shows the simple name and drops the server hint when the map knows the key; an unknown key keeps the server label and hint', () => {
  const g = secretRows([
    { name: 'google_client_id', label: 'Google OAuth client ID (Desktop app)', group: 'YouTube', configured: true, hint: 'x → y' },
    { name: 'mystery_key', label: 'Mystery key', group: 'Elsewhere', configured: false, hint: 'Some help' },
  ]);
  const rows = g.groups.flatMap((x) => x.rows);
  assert.equal(rows[0].label, T.secrets.names.google_client_id.label);
  assert.equal(rows[0].hint, T.secrets.names.google_client_id.hint ?? '');
  assert.deepEqual([rows[1].label, rows[1].hint], ['Mystery key', 'Some help']);
  assert.equal(g.groups[0].group, T.secrets.groups.YouTube);
  assert.equal(g.groups[1].group, 'Elsewhere');
});

test('the "needs keys" sentences name rows that exist in Keys', () => {
  const N = T.accounts.needs;
  for (const [text, names] of [[N.youtubeKeys, ['google_client_id', 'google_client_secret']], [N.instagramKeys, ['meta_app_id', 'meta_app_secret']], [N.facebookKeys, ['facebook_app_id', 'facebook_app_secret']]]) {
    for (const name of names) assert.ok(text.includes(T.secrets.names[name].label), text + ' names "' + T.secrets.names[name].label + '"');
  }
});

test('wording fixed after review: Facebook token goes only to Facebook, Disconnect mentions Instagram website permissions, backups do not include keys or sign-ins', () => {
  assert.equal(T.accounts.token.help.facebook.includes('goes to Facebook once'), false);
  assert.match(T.accounts.token.help.facebook, /sent only to Facebook, to turn it into a Page token that does not expire\. It is kept on this PC and never shown again\./);
  assert.match(T.accounts.disconnect.body, /Instagram may still list the app under Website permissions until you remove it there/);
  assert.match(T.system.backups.sub, /Keys and sign-ins are not included, so add your keys again and reconnect your accounts after restoring on another PC\./);
  assert.match(T.secrets.notSaved, /^The key for \{name\} was not saved\. The old key is still in use\. Paste it again\.$/);
  assert.match(T.secrets.replaceTitle, /^Replace the key for \{name\}\?$/);
  assert.match(T.secrets.replaceBody, /The old key is deleted and cannot be brought back\./);
});

test('static rules of the three sections: key and token fields use new-password; no role=status twin of a toast; one voice when the Keys tab opens; errors are drawn, not only announced', () => {
  const src = (f) => readFeature(f);
  assert.match(src('ai.secrets.js'), /new-password/);
  assert.match(src('accounts.token.js'), /new-password/);
  assert.equal(/autocomplete: 'off'/.test(src('ai.secrets.js') + src('accounts.token.js')), false);
  for (const f of ['system.safety.js', 'system.panels.js']) assert.equal(/role="status"/.test(src(f)), false, f + ' has no role=status next to a toast');
  assert.equal(/announce\(/.test(src('ai.view.js')), false, 'ai.view.js: focus moves to the tab, so nothing else is said');
  assert.equal(/\(err\) => problem\(errorText\(err\)\)/.test(['accounts.view.js', 'ai.view.js', 'system.view.js'].map(src).join('\n')), false, 'an action error is anchored where it happened');
  const token = src('accounts.token.js');
  assert.match(token, /role="alert"|role: 'alert'/, 'the dialog error is spoken from inside the dialog');
  assert.match(token, /Enter/, 'Enter in the field runs Connect');
});

test('foldState: the summary of a folded group follows the field inside it as it changes', () => {
  assert.deepEqual(foldState('ai.freeFallbacks', true), { fold: 'ai-free', text: T.common.on });
  assert.deepEqual(foldState('ai.freeFallbacks', false), { fold: 'ai-free', text: T.common.off });
  assert.deepEqual(foldState('budget.dailyUsd', 2.5), { fold: 'ai-spend', text: T.ai.fold.daily.replace('{n}', 2.5) });
  assert.equal(foldState('budget.dailyUsd', 'abc'), null, 'a wrong number leaves the old summary');
  assert.deepEqual(foldState('cloud.enabled', true), { fold: 'sys-kaggle-set', text: T.common.on });
  assert.equal(foldState('backup.keep', 3), null);
});

test('every problem() call in the sections names the place it happened (the second argument), so the sentence is drawn and not only spoken', () => {
  const calls = [];
  for (const f of MY_FILES().filter((n) => n !== 'settings-a.parts.js')) {
    const src = readFeature(f);
    for (let at = src.indexOf('problem('); at >= 0; at = src.indexOf('problem(', at + 1)) {
      if (/[\w.]/.test(src[at - 1] ?? ' ') || src.slice(Math.max(0, at - 9), at) === 'function ') continue; // a name that ends in "problem" or the definition
      let depth = 0;
      let commas = 0;
      for (let i = at + 'problem'.length; i < src.length; i += 1) {
        const c = src[i];
        if (c === '(' || c === '[' || c === '{') depth += 1;
        else if (c === ')' || c === ']' || c === '}') { depth -= 1; if (depth === 0) break; } else if (c === ',' && depth === 1) commas += 1;
      }
      calls.push([f, src.slice(at, at + 60).split('\n')[0], commas]);
    }
  }
  assert.ok(calls.length >= 6, 'found the calls');
  assert.deepEqual(calls.filter(([, , commas]) => commas < 1).map(([f, text]) => f + ': ' + text), []);
});
