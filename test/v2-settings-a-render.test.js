// R4-V2 P7-S1: the markup of Accounts, System and AI drawn from realistic data, without a browser. The view modules import the v1 helper door
// (core/dom.js -> js/lib.js), which reads `document` once when it loads: a one-line stub stands in for it, then the PURE markup functions
// run. Checks what a person and a screen reader get: every field has a label, every unavailable button says why, a secret never appears,
// there is one primary (neo) button where there should be, no inline style, no handler attribute, no browser confirm.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = { querySelector: () => null };
const F = '../public/v2/features/settings/';
const accounts = await import(`${F}accounts.view.js`);
const phone = await import(`${F}accounts.phone.js`);
const ai = await import(`${F}ai.view.js`);
const secrets = await import(`${F}ai.secrets.js`);
const parts = await import(`${F}settings-a.parts.js`);
const form = await import(`${F}settings-a.form.js`);
const token = await import(`${F}accounts.token.js`);
const chooser = await import(`${F}ai.chooser.js`);
const safety = await import(`${F}system.safety.js`);
const panels = await import(`${F}system.panels.js`);
const system = await import(`${F}system.view.js`);
const { secretRows } = await import(`${F}secrets.model.js`);
const { STRINGS } = await import('../public/v2/strings/en.js');
const { ALL_AI_FIELDS } = await import(`${F}ai.model.js`);
const { SYSTEM_FIELDS } = await import(`${F}system.model.js`);
const T = STRINGS.settingsA;

const SECRET_VALUE = 'sk-THIS-MUST-NEVER-APPEAR-123456';
const str = (x) => String(x);
const count = (text, re) => (text.match(re) ?? []).length;

const SETTINGS = {
  brand: { name: 'AI PopUp', handles: { instagram: 'aipop_up', youtube: 'aipopup' } },
  production: { voice: { provider: 'kokoro' } },
  ai: {
    provider: 'gemini', freeFallbacks: true, fallbackChain: ['gemini', 'openrouter'], cacheResponses: true, gemini: { model: 'gemini-3.8-flash', freeTier: true, inputPerMTok: 0, outputPerMTok: 0 },
    fallbackModels: { gemini: 'gemini-3.7-flash', openrouter: 'x:free', groq: 'openai/gpt-oss-20b', cloudflare: '@cf/openai/gpt-oss-20b' },
    taskProviders: { ideas: 'gemini', extract: 'gemini', script: 'gemini', imagepost: 'gemini', scene: 'gemini', comments: 'gemini' },
    anthropic: { effort: 'high', maxTokens: 16000 }, openaiCompatible: { baseUrl: 'https://api.openai.com/v1', inputPerMTok: 1, outputPerMTok: 2 },
    local: { baseUrl: 'http://127.0.0.1:11434', contextTokens: 4096, maxOutputTokens: 1024, threads: 2, timeoutSeconds: 120 },
  },
  budget: { dailyUsd: 1, monthlyUsd: 10, perJobMaxUsd: 1 },
  backup: { keep: 7, dailyTime: '03:15', copyToDir: '', pruneRendersAfterDays: 14 },
  cloud: { enabled: true, accelerator: 'NvidiaTeslaT4', batchDelayMinutes: 5, maxWaitMinutes: 120, fallbackToLaptop: true, keepOnKaggle: false },
};
const ACCOUNTS = {
  mode: 'publish_approved',
  youtube: { status: 'connected', account_name: 'Gaurav <b>Pal</b>', token_expires_at: '2026-12-21T12:00:00Z', clientConfigured: true, requestedScopes: [] },
  instagram: { status: 'expired', appConfigured: true, tunnelHelper: false, last_error: 'Long-lived token expired', details: {} },
  facebook: { status: 'disconnected', appConfigured: false, requestedScopes: [], details: {} },
};
const SECRET_LIST = [
  { name: 'gemini_api_key', label: 'Gemini API key', group: 'AI', hint: 'aistudio.google.com', configured: true, updatedAt: '2026-11-01T00:00:00Z', value: SECRET_VALUE },
  { name: 'groq_api_key', label: 'Groq API key', group: 'AI', configured: false },
  { name: 'kaggle_api_token', label: 'Kaggle API token', group: 'Kaggle', configured: true },
  { name: 'youtube_tokens', label: 'YouTube sign-in', group: 'Accounts', configured: true, internal: true },
];
const OPS = {
  ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: true, publishing: false } },
  worker: { running: true, current: { type: 'content.render' } }, lastSchedulerTick: '2026-11-06T09:00:00Z', sleepGaps: [{ from: 'a', to: 'b', minutes: 5 }],
  vault: { configured: true, reachable: true, count: 2, stamps: ['2026-11-05T02-30-00-000Z'], newestKnown: { stamp: '2026-11-05T02-30-00-000Z', createdAt: '2026-11-05T02:30:00Z', uploads: 40, bytes: 2e9 }, newest: { known: true } },
  backups: [{ name: 'b1', createdAt: '2026-11-05T00:00:00Z', databaseOnly: true, size: 5e6 }, { name: 'b2', createdAt: '2026-11-04T00:00:00Z', databaseOnly: false, size: 3e9 }],
  lastBackup: { ok: false, problem: 'Disk full' },
};

const noBadMarkup = (text, where) => {
  assert.equal(/\sstyle=/i.test(text), false, `${where}: inline style`);
  assert.equal(/\son[a-z]+=/i.test(text), false, `${where}: handler attribute`);
  assert.equal(/\bundefined\b|\bNaN\b|\[object /.test(text), false, `${where}: undefined or NaN printed`);
  assert.equal(/javascript:/i.test(text), false, `${where}: javascript: link`);
};

test('Accounts: three cards, one checklist, text from the server is escaped, one primary button in the checklist', () => {
  const out = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: { serving: false, devices: [] } }, { readOnly: false }));
  noBadMarkup(out, 'accounts');
  assert.equal(count(out, /id="acct-(youtube|instagram|facebook)"/g), 3);
  assert.equal(out.includes('<b>Pal</b>'), false, 'a channel name with markup is escaped');
  assert.match(out, /Gaurav &lt;b&gt;Pal&lt;\/b&gt;/);
  assert.match(out, /3 of 6 done/);
  assert.equal(count(out.split('pp-set-grid')[0], /btn-neo/g), 1, 'one primary action in the "Get set up" card');
  assert.match(out, /Sign in again/);
  assert.match(out, /data-action="acct-disconnect"/);
});

test('Accounts: on a phone every button names the laptop reason and nothing is a live link to an action', () => {
  const out = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, { readOnly: true }));
  const buttons = out.match(/<button[^>]*data-action="acct-[^"]*"[^>]*>/g) ?? [];
  assert.ok(buttons.length >= 3);
  for (const b of buttons) assert.match(b, /aria-disabled="true"/);
  assert.ok(count(out, new RegExp(T.readOnly.short.replace('.', '\\.'), 'g')) >= buttons.length);
});

test('Accounts: the account cards expose a disclosure for what each one needs, and a missing key says so with a reason on the button', () => {
  const out = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, {}));
  assert.equal(count(out, /<details class="pp-set-details"[^>]*><summary><span>What this needs<\/span>/g), 3);
  assert.match(out, new RegExp(T.accounts.needs.facebookKeys));
});

test('needsHtml: "What this needs" summary wraps title and state in spans so flex gap separates them (no space text node in flex)', () => {
  const out = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, {}));
  assert.doesNotMatch(out, /What this needs <span/, 'bare text + space + span collapses in CSS flex');
  assert.match(out, /<summary><span>What this needs<\/span><span class="pp-set-meta">/, 'title and state are in separate spans');
});

test('checklist: collapses to a Show button when all required steps are done; phone is optional', () => {
  const allRequired = {
    settings: { brand: { name: 'AI Pop', handles: { youtube: 'y' } }, production: { voice: { provider: 'kokoro' } } },
    accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } },
    phone: null,
  };
  const out = str(accounts.accountsHtml(allRequired, {}));
  assert.match(out, /data-action="show-setup"/, 'Show button present when all required steps done and phone optional');
  // phone done too: still collapsed since all steps including phone are done
  const withPhone = str(accounts.accountsHtml({ ...allRequired, phone: { serving: true, devices: [{ id: 'd1', name: 'Phone' }] } }, {}));
  assert.match(withPhone, /data-action="show-setup"/, 'Show button present when all steps including phone are done');
  // YT missing: not all required done, full checklist shown
  const ytMissing = { ...allRequired, accounts: { youtube: { status: 'disconnected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } } };
  assert.doesNotMatch(str(accounts.accountsHtml(ytMissing, {})), /data-action="show-setup"/, 'No Show button when a required step is not done');
});

test('Phone: steps, one primary button, devices with a remove button that names the phone, no key or token', () => {
  const st = { tailscale: { installed: true, running: true, httpsReady: true }, serving: true, host: 'pc.tail.ts.net', url: 'https://pc.tail.ts.net', devices: [{ id: 'd1', name: 'Pixel <i>7</i>', createdAt: '2026-10-01T00:00:00Z', lastSeenAt: '2026-11-05T00:00:00Z', keyHash: 'HASH-SECRET' }] };
  const out = str(phone.phoneHtml(st, { readOnly: false }));
  noBadMarkup(out, 'phone');
  assert.equal(count(out, /btn-neo/g), 1);
  assert.match(out, /aria-label="Remove Pixel &lt;i&gt;7&lt;\/i&gt;"/);
  assert.equal(out.includes('HASH-SECRET'), false);
  assert.equal(/target="_blank"/.test(out) && !/rel="noopener noreferrer"/.test(out), false);
});

test('Keys: a saved key is shown as Saved only, every field has a label, and the typed or returned value never appears', () => {
  const out = str(secrets.secretsHtml(secretRows(SECRET_LIST), { readOnly: false }));
  noBadMarkup(out, 'keys');
  assert.equal(out.includes(SECRET_VALUE), false);
  assert.equal(count(out, /type="password"/g), 3, 'one password field for each key in the AI and Kaggle groups');
  for (const m of out.matchAll(/<input[^>]*id="(secret-[^"]+)"/g)) assert.match(out, new RegExp(`for="${m[1]}"`));
  assert.match(out, /Saved on 1 Nov/);
  assert.match(out, new RegExp(T.secrets.intro.slice(0, 40)));
  assert.equal(/value="[^"]+"/.test(out.match(/<input[^>]*type="password"[^>]*>/g).join('')), false, 'a password field starts empty');
  assert.match(out, /Sign-ins of your accounts/);
});

test('Keys on a phone: Save and Remove say why they cannot be used', () => {
  const out = str(secrets.secretsHtml(secretRows(SECRET_LIST), { readOnly: true }));
  for (const b of out.match(/<button[^>]*data-action="secret-[^"]*"[^>]*>/g)) assert.match(b, /aria-disabled="true"/);
});

test('AI tab: every control is labelled and sits in a data-path wrapper, every switch is named, the chooser has its own slot, no own save bar, no secret value', () => {
  const anthropicSettings = { ...SETTINGS, ai: { ...SETTINGS.ai, provider: 'anthropic' } };
  const data = { settings: anthropicSettings, aiPause: { model: 'claude-3', reason: 'busy' }, problems: [], secrets: secretRows(SECRET_LIST), legBudgets: [{ id: 'groq', calls: 3, callCap: 100 }], tools: { localAi: { ready: false, note: 'n' }, speech: { ready: true, note: 'n' }, ffmpeg: { ready: true, note: 'n' } } };
  const out = str(ai.aiHtml(data));
  noBadMarkup(out, 'ai');
  assert.equal(out.includes(SECRET_VALUE), false);
  assert.equal(count(out, /data-slot="chooser"/g), 1);
  assert.equal(count(out, /data-slot="savebar"/g), 0, 'the save bar is the route\'s');
  for (const m of out.matchAll(/<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)) assert.match(out, new RegExp(`for="${m[1]}"`), `label for ${m[1]}`);
  assert.equal(count(out, /class="pp-set-ctl" data-path="/g), ALL_AI_FIELDS.length, 'one wrapper for each field (the route moves focus to it)');
  assert.equal(/<(?:input|select|textarea)[^>]*\sdata-path=/.test(out), false);
  for (const m of out.matchAll(/role="switch"[^>]*aria-labelledby="([^"]+)"/g)) assert.match(out, new RegExp(`id="${m[1]}"`));
  assert.match(out, /Key saved/);
  assert.match(out, /No key/);
  assert.equal(count(out, /btn-neo/g), 0, 'no primary button here: it appears only with the save bar');
});

test('AI tab Advanced: the Claude-only fields show only when Claude is the main AI; the rest of Advanced always shows', () => {
  const anthropicSettings = { ...SETTINGS, ai: { ...SETTINGS.ai, provider: 'anthropic' } };
  const anthropicData = { settings: anthropicSettings, aiPause: null, problems: [], secrets: secretRows(SECRET_LIST), legBudgets: [], tools: null };
  const withAnthropicOut = str(ai.aiHtml(anthropicData));
  assert.match(withAnthropicOut, /pp-set-adv/, 'Advanced section shown for anthropic');
  assert.match(withAnthropicOut, /data-path="ai\.anthropic\.effort"/, 'Claude effort shown for anthropic');
  const geminiData = { settings: { ...SETTINGS, ai: { ...SETTINGS.ai, provider: 'gemini' } }, aiPause: null, problems: [], secrets: secretRows(SECRET_LIST), legBudgets: [], tools: null };
  const withGeminiOut = str(ai.aiHtml(geminiData));
  assert.match(withGeminiOut, /pp-set-adv/, 'Advanced section still shown for gemini');
  assert.doesNotMatch(withGeminiOut, /data-path="ai\.anthropic\./, 'no Claude-only field for gemini');
  // The Gemini free-tier switch is the guard that keeps a billed key out of the free list: it must never be hidden.
  assert.match(withGeminiOut, /data-path="ai\.gemini\.freeTier"/, 'Gemini free-tier switch shown for gemini');
  assert.match(withGeminiOut, /data-path="ai\.fallbackModels\.groq"/, 'free AI models shown for gemini');
});

test('AI tab: free AIs are on but only a public-only key is saved -> the warning offers Add a key', () => {
  const only = secretRows([{ name: 'groq_api_key', label: 'Groq API key', group: 'AI', configured: true }]);
  const out = str(ai.aiHtml({ settings: SETTINGS, aiPause: null, problems: [], secrets: only, legBudgets: [], tools: null }));
  assert.match(out, new RegExp(T.ai.warn.public_only.slice(0, 30)));
  assert.match(out, /data-action="to-keys"/);
});

test('System > Safety: Stop all publishing is a danger button, not the primary; one primary (Back up now); four named switches', () => {
  const out = str(safety.safetyHtml(OPS, { readOnly: false }));
  noBadMarkup(out, 'safety');
  assert.match(out, /btn-danger[^>]*data-action="estop"|data-action="estop"[^>]*>/);
  assert.match(out, new RegExp(T.system.estop.stopButton));
  assert.equal(count(out, /role="switch"/g), 4);
  for (const m of out.matchAll(/role="switch"[^>]*aria-labelledby="([^"]+)"/g)) assert.match(out, new RegExp(`id="${m[1]}"`));
  assert.equal(count(out, /btn-neo/g), 1);
  assert.match(out, /Backup folder: newest copy/);
  assert.match(out, /The last backup failed/);
  assert.equal(count(out, /data-backup="/g), 2);
});

// Changed with the phone rule (6 Nov 2026): the old test said the emergency stop is locked on a phone like everything else. The rule is now:
// a phone may STOP and PAUSE (safe anywhere), but RELEASE and RESUME are laptop actions. Backups, restores and clean-up stay laptop-only.
test('System > Safety on a phone: backups, restores and clean-up are unavailable with the reason', () => {
  const out = str(safety.safetyHtml(OPS, { readOnly: true }));
  const buttons = out.match(/<button[^>]*data-action="(?:backup-[a-z]+|vault-[a-z]+|prune)"[^>]*>/g);
  assert.ok(buttons.length >= 5);
  for (const b of buttons) assert.match(b, /aria-disabled="true"/);
  assert.ok(count(out, new RegExp(T.readOnly.short.replace('.', '\\.'), 'g')) >= buttons.length, 'each one says why');
});

test('System > Safety on a phone: Stop all publishing is available (a stop is safe from anywhere)', () => {
  const out = str(safety.safetyHtml(OPS, { readOnly: true }));
  const stop = out.match(/<button[^>]*data-action="estop"[^>]*>/)[0];
  assert.doesNotMatch(stop, /aria-disabled/);
  assert.match(out, new RegExp(T.system.estop.stopButton));
  assert.equal(out.includes(T.system.onlyLaptop), true, 'the paused switch still names the laptop');
});

test('System > Safety on a phone, publishing stopped: Release is unavailable and says "Only on the laptop" in visible words', () => {
  const out = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, emergencyStop: true } }, { readOnly: true }));
  const release = out.match(/<button[^>]*data-action="estop"[^>]*>/)[0];
  assert.match(release, /aria-disabled="true"/);
  const why = release.match(/aria-describedby="([^"]+)"/)[1];
  assert.match(out, new RegExp(`<span class="btn-why" id="${why}">${T.system.onlyLaptop}</span>`), 'a visible line, linked to the button');
  assert.equal(T.system.onlyLaptop, 'Only on the laptop');
  noBadMarkup(out, 'safety phone stopped');
});

test('System > Safety on a laptop: Release and every switch are available and nothing says "Only on the laptop"', () => {
  const stopped = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, emergencyStop: true } }, { readOnly: false }));
  assert.doesNotMatch(stopped.match(/<button[^>]*data-action="estop"[^>]*>/)[0], /aria-disabled/);
  assert.equal(stopped.includes(T.system.onlyLaptop), false);
  assert.equal(count(stopped, /data-phone-ok/g), 0, 'the laptop locks nothing, so it marks nothing');
});

test('System > Safety on a phone: a pause switch that is off may be switched on; one that is on (a resume) is unavailable with the reason beside it', () => {
  const out = str(safety.safetyHtml(OPS, { readOnly: true })); // OPS: only "Paid AI and voice" is paused
  const rows = out.match(/<li class="pp-set-switch"[\s\S]*?<\/li>/g);
  assert.equal(rows.length, 4);
  const [worker, scheduler, paid, publishing] = rows;
  for (const open of [worker, scheduler, publishing]) {
    assert.match(open, /data-phone-ok/, 'a pause is allowed from the phone');
    assert.equal(open.includes(T.system.onlyLaptop), false);
  }
  assert.doesNotMatch(paid, /data-phone-ok/, 'switching a pause off is a resume');
  assert.ok(paid.includes(T.system.onlyLaptop), 'with the reason written next to it');
  const hint = paid.match(/class="hint" id="([^"]+)"/)[1];
  assert.match(paid, new RegExp(`aria-describedby="${hint}"`), 'and linked to the switch');
  for (const r of rows) assert.match(r, /role="switch"/);
  noBadMarkup(out, 'safety phone pauses');
});

// Real-data preview of wave 4: System > Pause parts showed a paused part as ON, and Automations showed it as OFF. One meaning everywhere: a switch that is on is RUNNING.
test('System > Pause parts reads like Automations: a switch that is on means the part is running, off means it is paused, and the page says so', () => {
  const out = str(safety.safetyHtml(OPS, { readOnly: false })); // OPS: only "Paid AI and voice" is paused
  const rows = out.match(/<li class="pp-set-switch"[\s\S]*?<\/li>/g);
  const checked = (row) => row.match(/aria-checked="(true|false)"/)[1];
  const [worker, scheduler, paid, publishing] = rows;
  for (const running of [worker, scheduler, publishing]) assert.equal(checked(running), 'true', 'a running part is ON');
  assert.equal(checked(paid), 'false', 'a paused part is OFF');
  assert.match(out, /Turn a switch off to pause that part\. On means it is running\./);
  assert.doesNotMatch(out, /switch that is on means that part is paused/i, 'the old, opposite sentence is gone');
  const all = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, paused: { worker: true, scheduler: true, paidGeneration: true, publishing: true } } }, { readOnly: false }));
  assert.equal(count(all, /aria-checked="false"/g), 4, 'everything paused: every switch is OFF');
});

test('workerCard chip: paused by ops flag shows "Paused" in warn tone; not-running (flag false) shows "Not running" in off tone; running shows "Running" in ok tone', () => {
  const paused = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, paused: { ...OPS.ops.paused, worker: true } }, worker: { running: false } }, {}));
  assert.match(paused, /data-tone="warn"/, 'warn tone when paused by flag');
  assert.match(paused, /Paused/, 'word is Paused');
  const notRunning = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, paused: { ...OPS.ops.paused, worker: false } }, worker: { running: false } }, {}));
  assert.match(notRunning, /data-tone="off"/, 'off tone when not running without pause flag');
  assert.match(notRunning, /Not running/, 'word is Not running');
  const running = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, paused: { ...OPS.ops.paused, worker: false } }, worker: { running: true } }, {}));
  assert.match(running, /data-tone="ok"/, 'ok tone when running');
  assert.match(running, /Running/, 'word is Running');
});

test('lockControls (a phone): every switch is locked except the ones a phone may still use (marked data-phone-ok)', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const make = (ok) => {
    const li = doc.createElement('li');
    if (ok) li.setAttribute('data-phone-ok', '');
    const sw = doc.createElement('button');
    sw.className = 'switch';
    li.append(sw);
    root.append(li);
    return sw;
  };
  const [open, shut] = [make(true), make(false)];
  doc.body.append(root);
  parts.lockControls(root);
  assert.equal(shut.disabled, true);
  assert.equal(shut.getAttribute('aria-disabled'), 'true');
  assert.notEqual(open.disabled, true);
  assert.equal(open.getAttribute('aria-disabled'), null);
});

test('pause switches on a phone: a click that would resume is not taken (nothing flips, nothing is sent)', async () => {
  const el = { id: 'pause-worker', state: true };
  const applied = [];
  const click = safety.createPauseClick({ toggle: (e) => { e.state = !e.state; return e.state; }, apply: async (e, on) => { applied.push(on); }, fail: () => {}, allow: (e) => e.state === false });
  assert.equal(await click(el), false);
  assert.equal(el.state, true, 'not flipped');
  assert.deepEqual(applied, []);
  el.state = false;
  assert.equal(await click(el), true, 'a pause is taken');
  assert.deepEqual(applied, [true]);
});

test('System > Safety: when publishing is stopped the button releases it', () => {
  const out = str(safety.safetyHtml({ ...OPS, ops: { ...OPS.ops, emergencyStop: true } }, {}));
  assert.match(out, new RegExp(T.system.estop.releaseButton));
  assert.equal(out.includes(T.system.estop.stopButton), false);
});

test('System > Jobs, Health, Costs, Data: tables have captions and header cells, long lists say how many are hidden', () => {
  const jobs = Array.from({ length: 60 }, (_, i) => ({ id: `j${i}`, type: i % 2 ? 'content.render' : 'publish.post', status: ['failed', 'queued', 'succeeded'][i % 3], attempts: 1, max_attempts: 3, run_after: '2026-11-06T00:00:00Z', last_error: i === 0 ? 'x'.repeat(400) : null }));
  const j = str(panels.jobsHtml(jobs, { readOnly: false }));
  noBadMarkup(j, 'jobs');
  assert.match(j, /<caption class="u-sr-only">/);
  assert.equal(count(j, /<th scope="col">/g) >= 6, true);
  assert.match(j, /Showing 50 of 60/);
  assert.equal(j.includes('x'.repeat(301)), false, 'a long error is cut (the Technical details hold at most 300 characters)');
  assert.equal(count(j, /data-action="job-retry"/g) > 0, true);
  assert.equal(/publish\.post<\/code>[\s\S]{0,400}data-action="job-retry"/.test(j.split('<tr data-job="j2">')[0] ?? ''), false);

  const h = str(panels.healthHtml({ doctor: { sources: [{ label: 'YouTube', status: 'amber', detail: 'Token ends soon' }, { label: 'Disk', status: 'green' }] }, pulse: { types24h: [{ type: 'a', total: 0, succeeded: 0, failed: 0 }, { type: 'b', total: 10, succeeded: 6, failed: 4 }], types7d: [], errorGroups: [] } }));
  noBadMarkup(h, 'health');
  assert.match(h, /No data/);
  assert.match(h, /40%/);

  const c = str(panels.costsHtml({ costs: { day: '2026-11-06', today: 0.5, thisMonth: 3, limits: { dailyUsd: 1, monthlyUsd: 10, perJobMaxUsd: 1 }, recent: [{ at: '2026-11-06T00:00:00Z', provider: 'gemini', operation: 'script', estimated_usd: 0.01, actual_usd: null, cached: true }] }, kaggle: { cloudOn: true, budgetMinutes: 1800, reserveMinutes: 30, chosen: { render: 1 }, accounts: [{ slot: 1, configured: true, owner: 'grv', minutes: 100, roles: ['render'] }] } }, { readOnly: false }));
  noBadMarkup(c, 'costs');
  assert.match(c, /\$0\.50/);
  assert.match(c, /Not known/);

  const d = str(panels.dataHtml({ flows: { note: 'Nothing leaves this PC unless listed.', flows: [{ name: 'Gemini', direction: 'out', hosts: [], sends: 'prompts', cost: 'free', active: true }] }, logs: [{ ts: '2026-11-06T00:00:00Z', level: 'error', msg: 'boom', data: { token: SECRET_VALUE } }] }));
  noBadMarkup(d, 'data');
  assert.equal(d.includes(SECRET_VALUE), false, 'log data fields are not printed');
  assert.match(d, /This PC only/);
});

test('System > Backup and Kaggle settings: labelled fields in wrappers, the Kaggle connection card, no own save bar', () => {
  const out = str(system.advancedHtml(SETTINGS, { active: true, batches: [{ created_at: '2026-11-05T00:00:00Z', status: 'done', sent: [1], bytes: 5e6, result: { outcomes: [{ status: 'imported' }] } }] }));
  noBadMarkup(out, 'advanced');
  assert.equal(count(out, /data-slot="savebar"/g), 0);
  assert.equal(count(out, /class="pp-set-ctl" data-path="/g), SYSTEM_FIELDS.backup.length + SYSTEM_FIELDS.kaggle.length + SYSTEM_FIELDS.clips.length + SYSTEM_FIELDS.riso.length);
  assert.match(out, /data-action="kaggle-conn"/);
  assert.match(out, /1 imported/);
  for (const m of out.matchAll(/<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)) assert.match(out, new RegExp(`for="${m[1]}"`));
  assert.match(out, /Backup folder away from this PC/);
});

test('System > Research and reports: fields in wrappers and a series card that saves on its own', () => {
  const out = str(system.researchHtml({ ...SETTINGS, contentMix: { tutorial: 40, news: 40, experiment: 20 }, research: { scope: 'ai_tech', dailyTime: '07:00', excludeTopics: ['x'], competitors: [] }, analytics: { snapshotAgesHours: [24, 72], weeklyReportDay: 'Mon', weeklyReportTime: '09:00', minPostsForComparison: 4 }, series: [{ id: 's1', name: 'Series <one>' }] }));
  noBadMarkup(out, 'research');
  assert.equal(count(out, /class="pp-set-ctl" data-path="/g), SYSTEM_FIELDS.research.length + SYSTEM_FIELDS.reports.length);
  assert.match(out, /data-action="series-save"/);
  assert.match(out, /Series &lt;one&gt;/, 'the series text is escaped');
  assert.match(out, /does not use the save bar|not with the save bar/);
  assert.match(out, /id="series-json-err" hidden/);
  assert.match(out, />24\n72</, 'the snapshot hours are one per line');
});

test('Phone tab: the Telegram card shows the steps, the token state and Pair; a paired chat shows Send test and Unpair; nothing secret', () => {
  const none = str(phone.telegramHtml({ tokenConfigured: false, paired: false }, {}));
  noBadMarkup(none, 'telegram');
  assert.match(none, new RegExp(T.phone.telegram.tokenMissing));
  assert.match(none, /data-action="tg-pair"[^>]*aria-disabled="true"/);
  const paired = str(phone.telegramHtml({ tokenConfigured: true, paired: true, chatHint: '***42', botUsername: 'my_bot', polling: true, pairing: { code: 'ABC123' }, botToken: 'SECRET-BOT-TOKEN' }, {}));
  assert.match(paired, /data-action="tg-test"/);
  assert.match(paired, /data-action="tg-unpair"/);
  assert.match(paired, /@my_bot/);
  assert.equal(paired.includes('SECRET-BOT-TOKEN'), false);
  const ph = str(phone.telegramHtml({ tokenConfigured: true, paired: false }, { readOnly: true }));
  assert.match(ph, /data-action="tg-pair"[^>]*aria-disabled="true"/);
  assert.match(str(phone.telegramHtml({ error: 'offline' }, {})), /offline/);
});

test('the route contract: the three section modules export render(), which the route of P7-S2 loads by these file names', async () => {
  const route = fs.readFileSync(new URL('../public/v2/features/settings/settings.route.js', import.meta.url), 'utf8');
  for (const name of ['accounts', 'ai', 'system']) {
    assert.ok(route.includes(`${name}: () => import('./${name}.view.js')`), `the route loads ${name}.view.js`);
  }
  for (const mod of [accounts, ai, system]) assert.equal(typeof mod.render, 'function');
  // a section draws ONLY its body: no page header, no section menu, no save bar of its own
  for (const name of ['accounts', 'ai', 'system']) {
    const src = fs.readFileSync(new URL(`../public/v2/features/settings/${name}.view.js`, import.meta.url), 'utf8');
    assert.equal(/pageHeader|pageShell|<h1|saveBar\(/.test(src), false, `${name}.view.js draws no frame`);
  }
});

// ---------- a failed action is SEEN, not only heard (Opus HIGH 1) ----------
function keyRow(doc, { name = 'groq_api_key', label = 'Groq key', set = true, typed = 'sk-NEW' } = {}) {
  const panel = doc.createElement('div');
  const li = doc.createElement('li');
  li.setAttribute('data-secret-row', name);
  li.setAttribute('data-problem-host', '');
  li.setAttribute('data-secret-set', String(set));
  const strong = doc.createElement('strong');
  strong.textContent = label;
  const input = doc.createElement('input');
  input.setAttribute('data-secret', name);
  input.setAttribute('type', 'password');
  input.value = typed;
  const save = doc.createElement('button');
  save.setAttribute('data-action', 'secret-save');
  li.append(strong, input, save);
  panel.append(li);
  doc.body.append(panel);
  return { panel, li, input, save };
}

test('problem(): the sentence is said out loud AND drawn inside the row, linked to the field; a second one replaces the first', () => {
  const doc = createDocument();
  const { li, input, save } = keyRow(doc);
  const said = [];
  const p = parts.problem('The key was not saved.', save, { say: (k, t) => said.push([k, t]) });
  assert.deepEqual(said, [['assertive', 'The key was not saved.']]);
  assert.equal(li.querySelectorAll('.pp-set-problem').length, 1);
  assert.equal(p.textContent, 'The key was not saved.');
  assert.ok(p.className.includes('err'));
  assert.ok(input.getAttribute('aria-describedby').split(' ').includes(p.id), 'the field points at the sentence');
  assert.equal(input.getAttribute('aria-invalid'), null, 'a failed save is not a wrong value');
  parts.problem('Second.', save, { say: () => {}, invalid: true });
  assert.equal(li.querySelectorAll('.pp-set-problem').length, 1, 'one sentence at a time');
  assert.equal(li.querySelector('.pp-set-problem').textContent, 'Second.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby').split(' ').length, 1, 'the old id is gone');
});

test('problem() without a place still says it, and never throws', () => {
  const said = [];
  assert.equal(parts.problem('Oops.', null, { say: (k, t) => said.push(t) }), null);
  assert.deepEqual(said, ['Oops.']);
  assert.equal(parts.problem('', null, { say: () => said.push('x') }), null);
});

test('Replace key: a failed save says plainly that the old key is still in use, in the row; Save (no old key) needs no question', async () => {
  const doc = createDocument();
  const { panel, input, save } = keyRow(doc, { set: true });
  const seen = [];
  const asked = [];
  const deps = {
    save: async () => { throw new Error('The server said no'); },
    confirm: async (o) => { asked.push(o); return true; },
    done: () => {}, problem: (text, el, opts) => seen.push([text, el, opts]),
  };
  const act = secrets.secretActions({ panel, redraw: async () => {}, changed: () => {} }, deps)['secret-save'];
  await assert.rejects(act(save), (e) => e.message === T.secrets.notSaved.replace('{name}', 'Groq key'));
  assert.equal(asked.length, 1, 'Replace asks first');
  assert.equal(asked[0].danger, true);
  assert.equal(asked[0].opener, save);
  assert.equal(asked[0].title, T.secrets.replaceTitle.replace('{name}', 'Groq key'));
  assert.equal(input.value, '', 'the pasted value is not kept');
  assert.match(T.secrets.notSaved, /old key is still in use/);
  assert.match(T.secrets.notSaved, /Paste it again/);
});

test('Replace key: answering Cancel sends nothing and keeps what was typed out of the page; a new key (not set yet) is sent without a question', async () => {
  const doc = createDocument();
  const sent = [];
  const base = { save: async (n, v) => { sent.push([n, v]); }, done: () => {}, problem: () => {} };
  const a = keyRow(doc, { set: true });
  const noConfirm = { ...base, confirm: async () => false };
  await secrets.secretActions({ panel: a.panel, redraw: async () => {}, changed: () => {} }, noConfirm)['secret-save'](a.save);
  assert.deepEqual(sent, []);
  const b = keyRow(doc, { name: 'pexels_api_key', label: 'Pexels', set: false, typed: 'k-1' });
  let asked = 0;
  await secrets.secretActions({ panel: b.panel, redraw: async () => {}, changed: () => {} }, { ...base, confirm: async () => { asked += 1; return true; } })['secret-save'](b.save);
  assert.equal(asked, 0);
  assert.deepEqual(sent, [['pexels_api_key', 'k-1']]);
});

test('a wrong key (empty, many lines) is drawn in the row as a wrong value: red edge AND words linked to the field', async () => {
  const doc = createDocument();
  const { panel, input, save } = keyRow(doc, { set: false, typed: '   ' });
  const seen = [];
  await secrets.secretActions({ panel, redraw: async () => {}, changed: () => {} }, { save: async () => {}, confirm: async () => true, done: () => {}, problem: (t, el, o) => seen.push([t, el, o]) })['secret-save'](save);
  assert.deepEqual(seen, [[T.secrets.errors.empty, input, { invalid: true }]]);
});

test('after a key is saved the panel is drawn again and focus goes back to the same row, not to the page', async () => {
  const doc = createDocument();
  const { panel, save } = keyRow(doc, { set: false, typed: 'k-2' });
  const redraw = async () => { panel.replaceChildren(); const again = keyRow(doc, { set: true, typed: '' }); panel.append(...again.panel.childNodes); };
  await secrets.secretActions({ panel, redraw, changed: () => {} }, { save: async () => {}, confirm: async () => true, done: () => {}, problem: () => {} })['secret-save'](save);
  assert.equal(doc.activeElement?.getAttribute?.('data-secret'), 'groq_api_key');
});

test('Main AI: a failed "Refresh the list" shows its error and does NOT say "List updated."', async () => {
  const handlers = {};
  const slot = { addEventListener: (type, fn) => { handlers[type] = fn; }, querySelector: () => null, set innerHTML(v) { this.markup = v; }, get innerHTML() { return this.markup; } };
  const said = [];
  const problems = [];
  let calls = 0;
  const deps = { loadModels: async () => { calls += 1; if (calls > 1) throw new Error('The list is not reachable'); return { models: [{ id: 'gemini-3.8-flash', price: null }], source: 'live', note: 'n', keySet: true }; }, saveSettings: async () => {}, done: (t) => said.push(t), problem: (t, el) => problems.push([t, el]) };
  await chooser.mountChooser(slot, { settings: () => ({ ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash' } } }), has: () => true, readOnly: false, onKeys() {}, onSaved: async () => {} }, deps);
  const attrs = { 'data-action': 'ai-refresh' };
  const btn = { getAttribute: (n) => attrs[n] ?? null, setAttribute() {}, removeAttribute() {} };
  await handlers.click({ target: { closest: () => btn } });
  assert.deepEqual(said, [], 'no success sentence after a failure');
  assert.match(slot.markup, /The list is not reachable/);
  calls = 0;
  await handlers.click({ target: { closest: () => btn } });
  assert.deepEqual(said, [T.ai.main.listUpdated], 'a list that loaded is announced');
});

test('Keys tab: simple-English names, an Opus-safe field (new-password), the row is its own problem host, no technical server words', () => {
  const out = str(secrets.secretsHtml(secretRows([{ name: 'google_client_id', label: 'Google OAuth client ID (Desktop app)', group: 'YouTube', configured: false, hint: 'Operations → Costs → Kaggle accounts' }, { name: 'kaggle_api_token_2', label: 'Kaggle API token, account 2 (optional)', group: 'Cloud rendering', configured: true, hint: 'Choose its jobs in Operations → Costs → Kaggle accounts.' }, { name: 'brand_new_key', label: 'Brand new key', group: 'Other things', configured: false }]), { readOnly: false }));
  assert.equal(/OAuth|Desktop app|Operations|→/.test(out), false, 'no server wording on screen');
  assert.match(out, new RegExp(T.secrets.names.google_client_id.label));
  assert.match(out, /Brand new key/, 'a key the map does not know keeps the server label');
  assert.equal(count(out, /autocomplete="new-password"/g), 3);
  assert.equal(count(out, /data-problem-host/g), 3);
  assert.equal(count(out, /data-secret-set="true"/g), 1);
});

// ---------- a phone sees short pages: long groups are folded (closed) with a 44 px summary that still shows the state ----------
const AI_DATA = { settings: { ...SETTINGS, ai: { ...SETTINGS.ai, provider: 'anthropic' } }, aiPause: null, problems: [], secrets: secretRows(SECRET_LIST), legBudgets: [], tools: { localAi: { ready: false, note: 'n' }, speech: { ready: true, note: 'n' }, ffmpeg: { ready: true, note: 'n' } } };
const folds = (out) => out.match(/<details class="pp-set-fold"[^>]*>/g) ?? [];

test('AI tab on a phone: free AIs, tasks, spending and tools are folded closed; the chooser stays open; every field is still on the page and labelled', () => {
  const wide = str(ai.aiHtml(AI_DATA, { open: true }));
  const phoneOut = str(ai.aiHtml(AI_DATA, { open: false }));
  assert.equal(folds(phoneOut).length, 4);
  assert.equal(folds(phoneOut).filter((t) => / open/.test(t)).length, 0, 'closed on a phone');
  assert.equal(folds(wide).filter((t) => / open/.test(t)).length, 4, 'open on a wide screen');
  assert.equal(count(phoneOut, /class="pp-set-ctl" data-path="/g), ALL_AI_FIELDS.length, 'folding hides no field');
  assert.equal(count(wide, /class="pp-set-ctl" data-path="/g), ALL_AI_FIELDS.length);
  assert.match(phoneOut, /data-slot="chooser"/);
  for (const m of phoneOut.matchAll(/<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)) assert.match(phoneOut, new RegExp('for="' + m[1] + '"'));
  assert.match(phoneOut, /pp-set-fold__state">On</, 'the free AIs summary says On');
  assert.match(phoneOut, /\$1 a day/, 'the spending summary shows the daily limit');
  assert.match(phoneOut, /pp-set-fold__state">Setup needed</, 'the tools summary shows the state');
  noBadMarkup(phoneOut, 'ai phone');
});

test('System > Backup and Kaggle settings and Research on a phone: Kaggle, clips, connection, reports and series are folded; Backups stay open; nothing is dropped', () => {
  const batches = { active: true, batches: [] };
  const wide = str(system.advancedHtml(SETTINGS, batches, { open: true }));
  const small = str(system.advancedHtml(SETTINGS, batches, { open: false }));
  assert.equal(folds(small).length, 4);
  assert.equal(folds(small).filter((t) => / open/.test(t)).length, 0);
  assert.equal(folds(wide).filter((t) => / open/.test(t)).length, 4);
  assert.equal(count(small, /class="pp-set-ctl" data-path="/g), SYSTEM_FIELDS.backup.length + SYSTEM_FIELDS.kaggle.length + SYSTEM_FIELDS.clips.length + SYSTEM_FIELDS.riso.length);
  assert.match(small, /id="sys-backup-set-h"/, 'the Backups card is a plain card');
  assert.match(small, /pp-set-fold__state">Cloud rendering is on\./, 'the connection summary shows the state');
  assert.match(small, /data-action="kaggle-conn"/);
  const research = str(system.researchHtml({ ...SETTINGS, contentMix: {}, research: {}, analytics: {}, series: [] }, { open: false }));
  assert.equal(folds(research).length, 2);
  assert.match(research, /data-action="series-save"/);
  noBadMarkup(small, 'advanced phone');
});

test('a wrong value inside a folded group opens the group, so the sentence and the field can be seen', () => {
  const doc = createDocument();
  const details = doc.createElement('details');
  const ctl = doc.createElement('div');
  const input = doc.createElement('input');
  input.setAttribute('id', 'set-budget-dailyUsd');
  ctl.append(input);
  details.append(ctl);
  doc.body.append(details);
  form.showError(ctl, 'Enter a number.');
  assert.equal(details.hasAttribute('open'), true);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  const quiet = doc.createElement('details');
  const ctl2 = doc.createElement('div');
  const input2 = doc.createElement('input');
  input2.setAttribute('id', 'set-x');
  ctl2.append(input2);
  quiet.append(ctl2);
  doc.body.append(quiet);
  form.showError(ctl2, null);
  assert.equal(quiet.hasAttribute('open'), false, 'clearing an error does not open anything');
});

// ---------- Opus re-check: the token is sent once, a failed test is drawn, focus is kept, ids are unique ----------
const gate = () => { let release; const wait = new Promise((resolve) => { release = resolve; }); return { wait, release }; };

test('token flow: a second Connect press (or Enter) while the first is sending sends nothing', async () => {
  const g = gate();
  const sent = [];
  const flow = token.createTokenFlow({ platform: 'instagram', send: async (p, body) => { sent.push(body); await g.wait; return { connected: true }; } });
  const first = flow.submit('  tok-1  ', null);
  assert.equal(flow.isSending(), true);
  assert.deepEqual(await flow.submit('tok-1', null), { kind: 'busy' });
  g.release();
  assert.deepEqual(await first, { kind: 'connected' });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { token: 'tok-1', pageId: null }, 'trimmed, once');
  assert.equal(flow.isSending(), false);
});

test('token flow: closing the dialog while it sends does not lose the answer: finished says connected when the server connected', async () => {
  const g = gate();
  const flow = token.createTokenFlow({ platform: 'facebook', send: async () => { await g.wait; return { connected: true }; } });
  const p = flow.submit('tok', null);
  flow.markClosed();
  let settled = false;
  flow.finished.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false, 'not answered while the request runs');
  g.release();
  await p;
  assert.equal(await flow.finished, true, 'the account IS connected, so the card must be reloaded');
});

test('token flow: closed without sending answers false; a wrong token and a refusal send nothing / say why; several Pages are offered', async () => {
  const idle = token.createTokenFlow({ platform: 'instagram', send: async () => ({ connected: true }) });
  idle.markClosed();
  assert.equal(await idle.finished, false);
  let calls = 0;
  const flow = token.createTokenFlow({ platform: 'instagram', send: async () => { calls += 1; throw new Error('Instagram said no'); } });
  const bad = await flow.submit('   ', null);
  assert.deepEqual(bad, { kind: 'invalid', reason: T.secrets.errors.empty });
  assert.equal(calls, 0);
  const failed = await flow.submit('tok', null);
  assert.deepEqual(failed, { kind: 'failed', error: 'Instagram said no' });
  assert.equal(flow.isSending(), false, 'a refusal frees the button');
  const multi = token.createTokenFlow({ platform: 'facebook', send: async () => ({ choose: [{ id: '1', name: 'A', canPost: true }] }) });
  assert.deepEqual(await multi.submit('tok', null), { kind: 'choose', pages: [{ id: '1', name: 'A', canPost: true }] });
});

test('System: a failed backup test is drawn at the button that ran it, not only spoken; the emergency stop and the backup give focus back', async () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const li = doc.createElement('li');
  li.setAttribute('data-backup', 'b1');
  const btn = doc.createElement('button');
  li.append(btn);
  root.append(li);
  doc.body.append(root);
  const seen = [];
  const focused = [];
  const ctx = { root, reload: async () => {}, ops: () => ({ ops: { emergencyStop: false }, backups: [], vault: {} }), focus: (...sel) => focused.push(sel) };
  const deps = { verifyBackup: async () => ({ ok: false, problem: 'Damaged' }), verifyVault: async () => ({ ok: false, problem: 'Gone' }), setEmergencyStop: async () => true, backupNow: async () => ({ queued: true }), confirm: async () => true, done: () => {}, problem: (t, el) => seen.push([t, el]) };
  const a = safety.safetyActions(ctx, deps);
  await a['backup-verify'](btn);
  assert.deepEqual(seen, [[T.system.backups.testFailed.replace('{problem}', 'Damaged'), btn]]);
  await a.estop(btn);
  await a['backup-now'](btn);
  assert.deepEqual(focused, [['[data-action="estop"]'], ['[data-action="backup-now"]']]);
});

test('pause switches: a fast second click while the first call runs is ignored, so the switch cannot end on the wrong state', async () => {
  const g = gate();
  const el = { id: 'pause-worker', state: false };
  const applied = [];
  const click = safety.createPauseClick({ toggle: (e) => { e.state = !e.state; return e.state; }, apply: async (e, on) => { applied.push(on); await g.wait; }, fail: () => {} });
  const first = click(el);
  assert.equal(await click(el), false, 'ignored while busy');
  g.release();
  assert.equal(await first, true);
  assert.deepEqual(applied, [true]);
  assert.equal(el.state, true);
  const bad = { id: 'pause-publishing', state: false };
  const failures = [];
  await safety.createPauseClick({ toggle: (e) => { e.state = !e.state; return e.state; }, apply: async () => { throw new Error('no'); }, fail: (err, e) => failures.push([err.message, e.id]) })(bad);
  assert.equal(bad.state, false, 'a failed call flips it back');
  assert.deepEqual(failures, [['no', 'pause-publishing']]);
});

test('Add key (nothing saved before): a failed save does not claim an old key is in use', async () => {
  const doc = createDocument();
  const { panel, save } = keyRow(doc, { set: false, typed: 'k-9' });
  await assert.rejects(secrets.secretActions({ panel, redraw: async () => {}, changed: () => {} }, { save: async () => { throw new Error('x'); }, confirm: async () => true, done: () => {}, problem: () => {} })['secret-save'](save), (e) => e.message === T.secrets.notSavedNew.replace('{name}', 'Groq key'));
  assert.equal(T.secrets.notSavedNew.includes('old key'), false);
});

test('no duplicate ids on a phone: every disabled button has a visible reason with its own id, in every list', () => {
  const dupes = (out) => { const ids = [...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]); return ids.filter((id, i) => ids.indexOf(id) !== i); };
  const keys = str(secrets.secretsHtml(secretRows([...SECRET_LIST, { name: 'pexels_api_key', label: 'Pexels', group: 'Stock clips', configured: true }]), { readOnly: true }));
  assert.deepEqual(dupes(keys), [], 'keys');
  assert.deepEqual(dupes(str(safety.safetyHtml(OPS, { readOnly: true }))), [], 'backups');
  assert.deepEqual(dupes(str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, { readOnly: true }))), [], 'accounts');
  const st = { tailscale: { installed: true, running: true, httpsReady: true }, serving: true, host: 'h', devices: [{ id: 'd1', name: 'A', createdAt: '2026-10-01T00:00:00Z' }, { id: 'd2', name: 'B', createdAt: '2026-10-01T00:00:00Z' }] };
  assert.deepEqual(dupes(str(phone.phoneHtml(st, { readOnly: true }))), [], 'phones');
  const jobs = [{ id: 'j.1', type: 'content.render', status: 'failed', attempts: 1, max_attempts: 3 }, { id: 'j2', type: 'content.qc', status: 'failed', attempts: 1, max_attempts: 3 }];
  assert.deepEqual(dupes(str(panels.jobsHtml(jobs, { readOnly: true }))), [], 'jobs');
  assert.match(keys, /id="[^"]*why"|btn-why" id="/);
});

test('the clean-up result is made from words in strings, not English typed in the code', () => {
  const src = fs.readFileSync(new URL('../public/v2/features/settings/system.safety.js', import.meta.url), 'utf8');
  assert.equal(/'job events'|'AI cache'|'audit log'/.test(src), false);
  assert.ok(T.system.prune.parts.jobEvents && T.system.prune.parts.aiCache && T.system.prune.parts.auditLog);
});

// ---------- real-data preview findings ----------
test('"What this needs" is never a bare heading: it says how many things are missing (open when something is), or that nothing is', () => {
  const out = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, {}));
  const blocks = (out.match(/<details class="pp-set-details"[^>]*>[\s\S]*?<\/summary>/g) ?? []).filter((b) => b.includes('What this needs'));
  assert.equal(blocks.length, 3);
  const [yt, ig, fb] = blocks;
  assert.match(yt, /Nothing is missing/);
  assert.equal(/ open/.test(yt.split('>')[0]), false, 'nothing missing: closed');
  assert.match(ig, /1 thing is missing/);
  assert.match(ig, / open/, 'something missing: open, so the person sees it');
  assert.match(fb, /1 thing is missing/);
});

test('"What this needs" on a phone is closed by default (short page), keeps its "N things are missing" summary, and a tap opens it; wide screens still open it', () => {
  const needs = (out) => (out.match(/<details class="pp-set-details"[^>]*><summary><span>What this needs<\/span>[\s\S]*?<\/summary>/g) ?? []);
  const phoneOut = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, { open: false }));
  assert.equal(needs(phoneOut).length, 3);
  assert.equal(needs(phoneOut).filter((b) => / open/.test(b.split('>')[0])).length, 0, 'closed on a phone');
  assert.equal(needs(phoneOut).filter((b) => /1 thing is missing/.test(b)).length, 2, 'the summary still says what is missing');
  const wide = str(accounts.accountsHtml({ accounts: ACCOUNTS, settings: SETTINGS, phone: null }, { open: true }));
  assert.equal(needs(wide).filter((b) => / open/.test(b.split('>')[0])).length, 2, 'open on a wide screen where something is missing');
  const src = fs.readFileSync(new URL('../public/v2/features/settings/accounts.view.js', import.meta.url), 'utf8');
  assert.match(src, /open: isWide\(\)/, 'the view decides by the screen width when it draws');
});

test('Main AI: the server\'s own note (old names, paths) is not printed; our words say where the list comes from', async () => {
  const slot = { addEventListener() {}, querySelector: () => null, set innerHTML(v) { this.markup = v; }, get innerHTML() { return this.markup; } };
  const deps = { loadModels: async () => ({ models: [{ id: 'gemini-3.8-flash', price: null }], source: 'cached', note: 'No API key saved for this provider yet (Setup → Secrets): this is the app\'s own list', keySet: false }), saveSettings: async () => {}, done() {}, problem() {} };
  await chooser.mountChooser(slot, { settings: () => ({ ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash' } } }), has: () => false, readOnly: false, onKeys() {}, onSaved: async () => {} }, deps);
  assert.equal(/Setup|Secrets|→/.test(slot.markup), false);
  assert.match(slot.markup, new RegExp(T.ai.main.listNote.saved));
});

test('Free tools: our words say what to do; the server\'s technical note (a file path) is not printed', () => {
  const data = { ...AI_DATA, tools: { localAi: { ready: false, note: 'Start Ollama; see data/local-tools.json' }, speech: { ready: false, note: 'Name its Python in data/local-tools.json' }, ffmpeg: { ready: true, note: 'Existing renderer' } } };
  const out = str(ai.aiHtml(data));
  assert.equal(/local-tools|data\//.test(out), false);
  assert.match(out, new RegExp(T.ai.tools.notes.localAi.setup));
  assert.match(out, new RegExp(T.ai.tools.notes.ffmpeg.ready));
});

test('no old names in the words of these sections: Setup, Secrets, Operations, Costs to Kaggle accounts, arrows', () => {
  const old = /Setup\s*(→|>)|\bSecrets\b|\bOperations\b|→|Settings\s*→|Costs\s*→/;
  const hits = [];
  const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') walk(v, p + '.' + k); else if (old.test(String(v))) hits.push(p + '.' + k + ': ' + v); } };
  walk(T, 'settingsA');
  assert.deepEqual(hits, []);
});

test('the radio cards: the real radio fills the whole card (a 44 px or larger target), the drawn dot is a pseudo-element, focus ring stays on the card', () => {
  const css = fs.readFileSync(new URL('../public/v2/css/features/settings.css', import.meta.url), 'utf8');
  const rule = css.match(/\[data-kind="v2"\] \.pp-set-choices \.opt input\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /inset:\s*0/);
  assert.match(rule, /width:\s*100%/);
  assert.match(rule, /height:\s*100%/);
  assert.match(css, /\.pp-set-choices \.opt-title::before/);
  assert.match(css, /\.pp-set-choices \.opt:has\(input:checked\) \.opt-title::before/);
  assert.match(css, /\.pp-set-choices \.opt\s*\{[^}]*min-height:\s*var\(--pp-target\)/);
});

delete globalThis.document;

test('Backup and Kaggle settings: the Riso engine card shows only when the Riso switch is on (4 Dec)', () => {
  const off = str(system.advancedTabHtml({ ...SETTINGS, risoReels: { enabled: false } }, null, null));
  assert.ok(!off.includes('sys-riso-engine'));
  const on = str(system.advancedTabHtml({ ...SETTINGS, risoReels: { enabled: true } }, null, { activeSha: 'a1b2c3d4e5f6', createdAt: null, fileCount: 31, scratchConfigured: true }));
  assert.ok(on.includes('sys-riso-engine') && on.includes('a1b2c3d4e5f6') && on.includes('data-action="riso-engine-update"'));
  const phone = str(system.advancedTabHtml({ ...SETTINGS, risoReels: { enabled: true } }, null, { activeSha: null, scratchConfigured: true }, { readOnly: true }));
  assert.ok(!phone.includes('data-action="riso-engine-update"'), 'no engine buttons on the phone');
});
