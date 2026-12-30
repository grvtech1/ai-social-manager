// R4-V2 wave 4, Settings: (1) phone items (the section menu scrolls the open section into view, a tab strip scrolls its open tab into view, the save bar clears
// the safe-area inset, "Keyboard help" is not offered on a touch screen), (2) the server's own words (job errors, Connection check details, data-flow
// descriptions, log lines) become plain English with the raw text behind a closed "Technical details" (links and paths replaced, cut at a word), and
// (3) the laptop-only answer of the server reads the same plain sentence in every older panel. Dependency-free: node built-ins and the feature's own modules;
// the v1 helper door (js/lib.js) reads `document` once when it loads, so a one-line stub stands in for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = { querySelector: () => null };
const F = '../public/v2/features/settings/';
const plain = await import(`${F}settings-a.plain.js`);
const parts = await import(`${F}settings-a.parts.js`);
const panels = await import(`${F}system.panels.js`);
const route = await import(`${F}settings.route.js`);
const lib = await import('../public/js/lib.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const P = STRINGS.settingsA.plain;
const read = (p) => fs.readFileSync(new URL(`../public/v2/${p}`, import.meta.url), 'utf8');
const str = (x) => String(x);

// ---------- plain words for the server's own text ----------
test('plainServerText: the common causes become one plain sentence; the raw text is kept for Technical details with links and paths replaced', () => {
  const limit = plain.plainServerText('Provider returned HTTP 429 from https://api.example.com/v1/models?key=abc');
  assert.equal(limit.plain, P.limit);
  assert.ok(limit.technical.includes('[link]'));
  assert.equal(/https?:|example\.com/.test(limit.technical), false);
  assert.equal(plain.plainServerText('connect ETIMEDOUT 10.0.0.1:443').plain, P.slow);
  assert.equal(plain.plainServerText('getaddrinfo ENOTFOUND api.example.com').plain, P.offline);
  assert.equal(plain.plainServerText('Request failed with 401 Unauthorized').plain, P.auth);
  assert.equal(plain.plainServerText('HTTP 503 Service Unavailable').plain, P.busy);
  assert.equal(plain.plainServerText('The app was restarted while this was running').plain, P.interrupted);
  assert.equal(plain.plainServerText('FATAL ERROR: heap out of memory').plain, P.memory);
  const perm = plain.plainServerText('EACCES: permission denied, open C:\\Users\\someone\\data\\a.txt');
  assert.equal(perm.plain, P.permission);
  assert.equal(/C:\\|Users|a\.txt/.test(perm.technical), false);
  assert.ok(perm.technical.includes('[path]'));
});

test('plainServerText: the older plain rules (a post that failed, a full disk) are reused; a short readable message stays; nothing gives null', () => {
  assert.match(plain.plainServerText('Missed its slot: the PC was off').plain, /PC was off, asleep or offline/);
  assert.match(plain.plainServerText('ENOSPC: no space left on device').plain, /disk is almost full/i);
  assert.deepEqual(plain.plainServerText('Not connected'), { plain: 'Not connected', technical: null });
  assert.equal(plain.plainServerText(''), null);
  assert.equal(plain.plainServerText(null), null);
  assert.equal(plain.plainServerText('   '), null);
});

test('plainServerText: an error we do not know says "something went wrong" and the raw text is cut at a word, never in the middle of one', () => {
  const raw = 'TypeError: Cannot read properties of undefined (reading x) at Object.run (src/jobs/handlers.js:412:9) at async worker '.repeat(12);
  const r = plain.plainServerText(raw, { max: 200 });
  assert.equal(r.plain, P.other);
  assert.ok(r.technical.endsWith('…'));
  assert.ok(r.technical.length <= 201);
  const scrubbed = plain.scrub(raw);
  const body = r.technical.slice(0, -1);
  assert.ok(scrubbed.startsWith(body), 'a prefix of the cleaned text');
  assert.equal(scrubbed[body.length], ' ', 'cut at a space');
  assert.equal(/src\/jobs/.test(r.technical), false, 'the path is replaced');
  assert.ok(r.technical.includes('[path]'));
});

test('scrub: links, Windows paths, folders and file names become [link] and [path]; ordinary slashes and short words stay', () => {
  assert.equal(plain.scrub('see https://a.b/c?d=1 now'), 'see [link] now');
  assert.equal(plain.scrub('open C:\\Users\\x\\y.txt failed'), 'open [path] failed');
  assert.equal(plain.scrub('in data/local-tools.json and src/a/b.js'), 'in [path] and [path]');
  assert.equal(plain.scrub('and/or 5/10 n/a  fine'), 'and/or 5/10 n/a fine');
});

test('plainInfo: a short description stays as it is; a long one is cut at a word with the whole text (cleaned) behind Technical details', () => {
  assert.deepEqual(plain.plainInfo('Plain GET requests only.'), { plain: 'Plain GET requests only.', technical: null });
  const long = 'Sends the topic keywords and the page address https://x.y/z to the service so it can answer. '.repeat(8);
  const r = plain.plainInfo(long, { short: 100 });
  assert.ok(r.plain.endsWith('…') && r.plain.length <= 101);
  assert.ok(r.technical.includes('[link]'));
  assert.equal(/https?:/.test(r.technical + r.plain), false);
  assert.equal(plain.plainInfo(''), null);
});

test('technicalHtml: a CLOSED details element, the text escaped', () => {
  const out = str(parts.technicalHtml('<img src=x onerror=alert(1)> [link]'));
  assert.match(out, /^<details class="pp-set-details pp-set-tech"><summary>Technical details<\/summary>/);
  assert.equal(/ open/.test(out.split('>')[0]), false);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(/<img/.test(out), false);
  assert.equal(str(parts.technicalHtml(null)), '');
});

// ---------- the panels use them ----------
const JOB = (over) => ({ id: 'j1', type: 'content.render', status: 'failed', attempts: 1, max_attempts: 3, run_after: '2026-11-06T00:00:00Z', ...over });

test('Jobs: a failed job shows one plain sentence and a closed Technical details with the raw text (links replaced, escaped)', () => {
  const out = str(panels.jobsHtml([JOB({ last_error: 'Provider returned HTTP 503 at https://api.example.com/v1 <b>x</b>' })], { readOnly: false }));
  assert.ok(out.includes(P.busy));
  assert.match(out, /<details class="pp-set-details pp-set-tech"><summary>Technical details<\/summary>/);
  assert.equal(/https?:|api\.example/.test(out), false);
  assert.ok(out.includes('[link]'));
  assert.equal(out.includes('<b>x</b>'), false);
  const none = str(panels.jobsHtml([JOB({ status: 'succeeded', last_error: null })], { readOnly: false }));
  assert.deepEqual([false, true].map((askAgain) => str(panels.jobsHtml([JOB({ askAgain })], { readOnly: false })).includes('data-action="job-retry"')), [true, false], 'a job that is asked for again on its own screen has no Retry');
  assert.equal(none.includes('pp-set-tech'), false);
});

test('Connection check: a short detail stays, a long raw one is plain with Technical details; Ops pulse errors the same', () => {
  const out = str(panels.healthHtml({
    doctor: { sources: [{ label: 'Disk', status: 'green', detail: '12.0 GB free' }, { label: 'YouTube', status: 'red', detail: 'invalid_grant: Token has been expired or revoked. https://oauth2.example.com/token' }] },
    pulse: { types24h: [], types7d: [], errorGroups: [{ type: 'content.render', last_error: 'ETIMEDOUT while calling https://api.example.com', count: 3 }] },
  }));
  assert.ok(out.includes('12.0 GB free'));
  assert.ok(out.includes(P.auth));
  assert.ok(out.includes(P.slow));
  assert.equal(/https?:|example\.com/.test(out), false);
  assert.ok((out.match(/pp-set-tech/g) ?? []).length >= 2);
});

test('Data flows and logs: long descriptions and raw log lines are short and plain with Technical details; an error line is plain; a short info line stays', () => {
  const flowText = 'Sends the topic, the page address https://svc.example.com/x and the script text to the service so that it can answer. '.repeat(4);
  const out = str(panels.dataHtml({
    flows: { note: 'Nothing leaves this PC unless listed.', flows: [{ name: 'Gemini', direction: 'upload', hosts: ['generativelanguage.googleapis.com'], sends: flowText, cost: 'Free', active: true }] },
    logs: [{ ts: '2026-11-06T00:00:00Z', level: 'error', msg: 'Provider returned HTTP 429 at https://api.example.com' }, { ts: '2026-11-06T00:01:00Z', level: 'info', msg: 'Backup finished' }],
  }));
  assert.equal(/https?:\/\/(?!generativelanguage)/.test(out), false);
  assert.ok(out.includes(P.limit));
  assert.ok(out.includes('Backup finished'));
  assert.ok((out.match(/pp-set-tech/g) ?? []).length >= 2);
  assert.equal(out.includes(flowText.trim()), false, 'the long text is not printed whole');
});

test('Kaggle batches: a batch error is plain with Technical details', () => {
  const out = str(panels.kaggleConnHtml({ active: true, batches: [{ created_at: '2026-11-05T00:00:00Z', status: 'failed', sent: [1], bytes: 0, error: 'HTTP 403 Forbidden https://www.kaggle.com/api/v1/x' }] }, {}));
  assert.ok(out.includes(P.auth));
  assert.equal(/https?:/.test(out), false);
});

// ---------- the laptop-only answer ----------
// (Changed 6 Nov, review L4: the first version of this test asserted that EVERY laptop_only message was replaced by the one sentence, which threw away the
// server's specific reasons, for example the backups wording. The server's own sentence now wins; the one sentence is the fallback.)
test('the laptop-only answer: the server\'s own sentence wins; the one plain sentence is only the fallback (nothing sent, blank, or not text); other errors and the hint are untouched', () => {
  const server = 'Do this on the laptop: a phone cannot change secrets, settings, accounts, Telegram, sources, backups or pairing';
  const e = new lib.ApiError({ code: 'laptop_only', message: server }, 403);
  assert.equal(e.message, server, 'the server\'s words win');
  assert.equal(e.code, 'laptop_only');
  assert.equal(e.status, 403);
  assert.equal(new lib.ApiError({ code: 'laptop_only', message: 'Backups and clean-ups are run and stopped on the laptop' }, 403).message, 'Backups and clean-ups are run and stopped on the laptop', 'a specific reason is kept');
  for (const message of [undefined, null, '', '   ', 5, {}, ['x']]) assert.equal(new lib.ApiError({ code: 'laptop_only', message }, 403).message, lib.LAPTOP_ONLY_TEXT, `fallback for ${JSON.stringify(message)}`);
  assert.equal(new lib.ApiError({ code: 'laptop_only' }, 403).message, lib.LAPTOP_ONLY_TEXT, 'no message at all');
  assert.equal(new lib.ApiError(undefined, 403).message, 'HTTP 403', 'no error body at all is as before');
  assert.equal(new lib.ApiError({ code: 'laptop_only', message: 'x', hint: 'Ask at the laptop.' }, 403).hint, 'Ask at the laptop.', 'the hint is kept as it is');
  assert.equal(new lib.ApiError({ code: 'bad_request', message: 'Nope' }, 400).message, 'Nope');
  assert.equal(/Telegram|sources|pairing|secrets|phone cannot/i.test(lib.LAPTOP_ONLY_TEXT), false, 'the fallback is no list of things');
  assert.match(lib.LAPTOP_ONLY_TEXT, /laptop/);
  assert.equal(lib.LAPTOP_ONLY_TEXT, STRINGS.settingsA.readOnly.toast, 'the v2 words and the v1 words are one sentence');
});

test('the laptop-only message is text, never markup: a message with tags stays literal in the error, and the sink every older panel uses (showError -> toast) sets textContent', () => {
  const e = new lib.ApiError({ code: 'laptop_only', message: 'Do <b>x</b> on the laptop' }, 403);
  assert.equal(e.message, 'Do <b>x</b> on the laptop', 'the error keeps the characters as they came');
  assert.equal(e instanceof Error, true);
  const src = fs.readFileSync(new URL('../public/js/lib.js', import.meta.url), 'utf8');
  const fn = (name) => { const at = src.indexOf(`export function ${name}(`); return src.slice(at, src.indexOf('\nexport ', at + 10)); };
  assert.match(fn('toast'), /el\.textContent = message/);
  assert.doesNotMatch(fn('toast'), /innerHTML|insertAdjacentHTML/);
  assert.match(fn('showError'), /toast\(msg, 'bad'\)/);
  assert.doesNotMatch(fn('showError'), /innerHTML|insertAdjacentHTML|raw\(/);
});

// ---------- phone: scroll the open section and tab into view, no focus stolen ----------
function fakeNav(doc) {
  const nav = doc.createElement('nav');
  const first = doc.createElement('a');
  const open = doc.createElement('a');
  open.setAttribute('aria-current', 'page');
  const calls = [];
  open.scrollIntoView = (o) => calls.push(['scroll', o]);
  open.focus = () => calls.push(['focus']);
  first.scrollIntoView = () => calls.push(['wrong']);
  nav.append(first, open);
  return { nav, calls };
}

test('section menu: on a phone the open section is scrolled into view (centred), after the page is attached, and nothing takes focus', () => {
  const doc = createDocument();
  const { nav, calls } = fakeNav(doc);
  let queued = null;
  const win = { matchMedia: (q) => ({ matches: q.includes('max-width') }) };
  assert.equal(route.scrollActiveIntoView(nav, { win, later: (fn) => { queued = fn; } }), true);
  assert.deepEqual(calls, [], 'not before the page is on screen');
  queued();
  assert.deepEqual(calls, [['scroll', { block: 'nearest', inline: 'center' }]]);
});

test('section menu: on a wide screen (a column, nothing to scroll) it does nothing', () => {
  const doc = createDocument();
  const { nav, calls } = fakeNav(doc);
  assert.equal(route.scrollActiveIntoView(nav, { win: { matchMedia: () => ({ matches: false }) }, later: (fn) => fn() }), false);
  assert.deepEqual(calls, []);
  assert.equal(route.scrollActiveIntoView(nav, { win: {}, later: (fn) => fn() }), false, 'no matchMedia: no scrolling');
});

test('tab strip: the open tab is scrolled into view after the page is attached; the other tabs are left alone', () => {
  const doc = createDocument();
  const host = doc.createElement('div');
  const a = doc.createElement('button');
  a.className = 'pp-tabs__tab';
  a.setAttribute('aria-selected', 'false');
  const b = doc.createElement('button');
  b.className = 'pp-tabs__tab';
  b.setAttribute('aria-selected', 'true');
  const calls = [];
  a.scrollIntoView = () => calls.push('wrong');
  b.scrollIntoView = (o) => calls.push(o);
  b.focus = () => calls.push('focus');
  host.append(a, b);
  let queued = null;
  parts.scrollSelectedTab(host, { later: (fn) => { queued = fn; } });
  assert.deepEqual(calls, []);
  queued();
  assert.deepEqual(calls, [{ block: 'nearest', inline: 'center' }]);
});

// ---------- the CSS and the shell: static rules ----------
test('the save bar and its status line clear the home-bar inset on a phone', () => {
  const rules = read('css/features/settings-rules.css');
  const phone = rules.slice(rules.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pps-status\s*\{[^}]*bottom:\s*calc\([^}]*safe-area-inset-bottom/);
  assert.match(phone, /\.pps-status\[data-tone="ok"\]\s*\{[^}]*bottom:\s*calc\([^}]*safe-area-inset-bottom/);
  const mine = read('css/features/settings.css');
  assert.match(mine, /@media \(max-width: 47\.99rem\)[\s\S]*\.savebar\s*\{[^}]*bottom:\s*calc\([^}]*safe-area-inset-bottom/);
});

test('"Keyboard help" in the More sheet is not offered on a touch screen (hover: none)', () => {
  assert.match(read('ui/shell/bottom-nav.js'), /class: 'btn btn-quiet pp-more-keys'/);
  assert.match(read('css/components/shell.css'), /@media \(hover: none\)\s*\{[^}]*\.pp-more-keys\s*\{\s*display:\s*none/);
});

test('the strings of this wave are simple English (no arrows, no old names)', () => {
  const walk = (o) => Object.values(o).flatMap((v) => (v && typeof v === 'object' ? walk(v) : [String(v)]));
  for (const text of walk(P)) assert.equal(/→|\bSetup\b|\bSecrets\b|\bOperations\b|\bHTTP\b|\bJSON\b/.test(text), false, text);
  assert.equal(P.technical, 'Technical details');
});

delete globalThis.document;
