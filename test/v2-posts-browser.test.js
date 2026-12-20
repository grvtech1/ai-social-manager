// R4-V2 P6-B1 browser test (written and syntax-checked by the builder; the merge captain runs it in the integration worktree).
// The real Image posts route and the real stylesheet draw the prototype's sample shape (8 posts; a 7-slide post) and the plan's numbers are
// measured: one primary on each page, the filter numbers equal the cards shown, J and K move through the posts, the big slide is 4:5 with a text
// label, the arrow keys move the slide strip, Approve turns into "Publish to Instagram" with focus on the new button, the limits (2,100 / 2,200
// characters, 5 hashtags) show, the list is <= 2,000 px and the post page <= 2,900 px at 390, no sideways overflow, no target under 44 px on the
// phone, Look / Checks / Where start closed on the phone. No app server, no network: the page gets its data from the fixture.
// Run (PowerShell, integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-posts-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const LIMIT = { listPhone: 2000, postPhone: 2900, target: 44 };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2" tabindex="-1"></main><div id="announce-polite" aria-live="polite"></div><div id="alert-region" aria-live="assertive"></div><script type="module" src="/fixture.js"></script></body></html>';

// ?page=list|post. The route gets its data from this page (deps). window.__sent lists every write the page made, so the test can read them.
const FIXTURE_JS = `
import { render } from '/v2/features/posts/posts.route.js';
const page = new URLSearchParams(location.search).get('page');
const STATES = ['review', 'review', 'approved', 'approved', 'published', 'published', 'failed', 'generating'];
const row = (i) => ({ id: 'p' + i, kind: ['news', 'daily', 'work'][i % 3], template: ['breaking', 'chat', 'top3', 'quiz'][i % 4], title: 'Image post number ' + i + ' about one useful AI trick', state: STATES[i], origin: 'manual', createdAt: '2026-11-0' + (1 + i % 5) + 'T10:00:00.000Z', slides: STATES[i] === 'generating' ? 0 : 7, slideImages: STATES[i] === 'generating' ? [] : ['/files/a/0.png', '/files/a/1.png'], igPostedAt: STATES[i] === 'published' ? '2026-11-04T10:00:00Z' : null, ytPostedAt: null, fbPostedAt: null, lastError: STATES[i] === 'failed' ? 'The model did not answer' : null });
const rows = Array.from({ length: 8 }, (_, i) => row(i));
const slides = [
  { type: 'cover', badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators that save an hour' },
  { type: 'point', heading: 'Find mail from one person', body: 'Type from:name in the search box.', teaser: 'Next: dates' },
  { type: 'steps', heading: 'Three steps', steps: ['Open Gmail', 'Type from:', 'Press Enter'] },
  { type: 'prompt', label: 'Copy this', prompt: 'Summarise [email] in 3 lines', note: 'Fill in [email]' },
  { type: 'shot', assetId: 'ast_abc123', heading: 'My screen', caption: 'Real inbox' },
  { type: 'point', heading: 'Why it works', body: 'Search is faster than folders.' },
  { type: 'cta', headline: 'Which trick do you use?', sub: 'Tell me below' },
];
let post = { ...row(0), id: 'p0', kind: 'daily', template: 'chat', theme: null, state: 'review', slides: 7,
  spec: { kind: 'daily', template: 'chat', slides, caption: 'Three Gmail tricks that save time every week. Save this post for later.', hashtags: ['#AI', '#Gmail'], hookOptions: ['Gmail search *tricks* nobody told you'] },
  slideFiles: slides.map((s, i) => ({ n: i + 1, type: s.type, png: '/files/a/' + i + '.png', jpg: '/files/a/' + i + '.png' })),
  slideText: slides.map((s) => [s.hook ?? s.heading ?? s.label ?? s.headline, s.sub ?? s.body ?? '']), renderIssues: [], caption: 'x', evidence: [], generation: { method: 'ai' }, igUrl: null, ytUrl: null, fbUrl: null, igState: null, fbState: null,
  instagram: { ready: true, missing: [], mode: 'live', via: 'quick' }, facebook: { ready: false, missing: ['Connect your Page'], connected: false, page: null }, job: null,
  value: { passed: 4, total: 6, items: [{ id: 'hook', ok: true, label: 'Hook stops the scroll', fix: null, critical: false }, { id: 'prompt', ok: false, label: 'A copy-paste prompt', fix: 'Add a prompt slide.', critical: true }] }, coverPhoto: false };
const templates = ['breaking', 'chat', 'quiz', 'mistake', 'top3', 'classic'].map((id) => ({ id, name: id, help: '', kinds: id === 'breaking' ? ['news'] : id === 'chat' || id === 'mistake' ? ['daily', 'work'] : ['news', 'daily', 'work'] }));
window.__sent = [];
// ?scenario=...: P09 step 4 screens with the design tools ON (only the screenshots case uses them). The fields the server adds while it is on: specHash, undoSteps, phoneCheck, shape, madeFrom.
const scenario = new URLSearchParams(location.search).get('scenario');
let designTools = false;
const onTools = (d) => ({ ...d, specHash: 'hash-1', undoSteps: d.undoSteps ?? 0 });
const classic = { template: 'classic' };
const singleOf = (state) => onTools({ ...post, ...classic, id: 'p0', state, slides: 1, spec: { ...post.spec, template: 'classic', format: 'single', altText: 'Search Gmail by sender', slides: [slides[1]] },
  slideFiles: [{ n: 1, type: 'point', png: '/files/a/1.png', jpg: '/files/a/1.png' }], slideText: [['Find mail from one person']], generation: { method: 'single', madeFrom: { postId: 'p9', slideId: 's2' } }, value: null });
const guideItems = ['count', 'caveat', 'examples', 'source', 'cta'].map((id) => ({ id: 'guide-' + id, ok: true, label: id + ' check', fix: null, critical: true }));
const SCENARIOS = {
  'list-tags': () => { designTools = true; rows.splice(0, rows.length, { ...row(0), shape: 'single', madeFrom: { postId: 'p9', title: 'Gmail search tricks' } }, { ...row(1), shape: 'guide' }, row(2)); },
  'make-form': () => { designTools = true; },
  'guide-checks': () => { post = onTools({ ...post, ...classic, spec: { ...post.spec, template: 'classic', guide: true }, value: { passed: 5, total: 5, items: guideItems },
    phoneCheck: { issues: [{ slide: 5, element: 'caveat', kind: 'size', size: 8, sentence: 'On a phone the caveat on slide 5 is too small. Make the text shorter or bigger.' }], orphans: [], unseen: [], notRun: [] } }); },
  'single-review': () => { post = singleOf('review'); },
  'single-approved': () => { post = singleOf('approved'); },
  'single-exported': () => { post = singleOf('approved'); },
  'undo-disabled': () => { post = onTools({ ...post, ...classic, undoSteps: 0 }); },
  'png-only': () => { post = onTools({ ...post, importStatus: 'verified', importChecks: 'passed', spec: null, slideFiles: [], slideText: [], slides: 0, value: null }); },
};
SCENARIOS[scenario]?.();
const deps = {
  loadList: async () => ({ rows, options: { templates }, designTools }),
  loadDetail: async () => ({ post: JSON.parse(JSON.stringify(post)), options: { templates } }),
  send: async (name, id, body) => {
    window.__sent.push({ name, id, body });
    if (name === 'exportSingle') return { dir: 'D:/exports/2026-12-20_single_p0', reused: false, files: ['image.jpg'] };
    if (name === 'approve') post = { ...post, state: 'approved' };
    if (name === 'moveSlide' || name === 'duplicateSlide') post = { ...post, state: 'generating', job: { id: 'j1', type: 'imagepost.make', status: 'running' } };
    return { ok: true };
  },
  say(kind, text) { document.getElementById(kind === 'assertive' ? 'alert-region' : 'announce-polite').textContent = text; },
  toast() {}, go() {}, jobs: { subscribe: () => () => {} }, appData: { store: { get: () => ({ snapshot: null }) } },
};
const holder = document.createElement('div');
if (scenario === 'settings-on' || scenario === 'settings-off') {
  const { designToolsHtml } = await import('/v2/features/settings/ai.designtools.js');
  holder.innerHTML = String(designToolsHtml({ imagePosts: { designTools: scenario === 'settings-on' } }));
} else await render(holder, page === 'post' ? ['p0'] : [], {}, deps);
document.getElementById('view').replaceChildren(holder);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the posts.css import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('features/posts.css') ? v2css : `${v2css}\n@import url('./features/posts.css') layer(features);`;
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    if (url.pathname.startsWith('/files/') && !url.pathname.startsWith('/files/missing/')) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PIXEL); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let booting = null;
function boot() {
  booting ??= (async () => {
    const { server, base } = await startFixtureServer();
    const browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const key = async (k, code = k) => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, text: type === 'keyDown' && k.length === 1 ? k : undefined });
      await sleep(80);
    };
    const open = async ({ page, width, scenario = '' }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}&page=${page}&scenario=${scenario}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew');
      await sleep(300);
    };
    const shot = async (file) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    };
    return { evalJs, open, key, shot, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

const q = (sel) => JSON.stringify(sel);
const PRIMARIES = 'document.querySelectorAll("#view .btn-neo, #view .btn-primary").length';
const SMALL_TARGETS = `JSON.stringify([...document.querySelectorAll("#view button, #view summary, #view a.btn, #view a.pp-link, #view .seg label, #view .opt")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < ${LIMIT.target} - 0.5 || r.width < ${LIMIT.target} - 0.5); }).map((el) => (el.getAttribute("data-action") || el.className || el.tagName).toString().slice(0, 40)))`;

test('list at 1440: one primary, the filter numbers equal the cards, every picture has alt and the page has one h1', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'list', width: 1440 });
  assert.equal(await evalJs(PRIMARIES), 1, 'one primary: Make a post');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  assert.equal(await evalJs('document.querySelectorAll(".pp-pcard").length'), 8);
  const counts = await evalJs('[...document.querySelectorAll(".pp-pfilter .num")].map((el) => Number(el.textContent))');
  assert.deepEqual(counts, [8, 2, 2, 2, 1], 'All, Your turn, Ready, Published, Needs fix');
  assert.equal(await evalJs('[...document.querySelectorAll("#view img")].every((img) => img.hasAttribute("alt"))'), true);
  assert.equal(await evalJs('[...document.querySelectorAll("#view a, #view button")].filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length'), 0, 'no unnamed control');
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  // a filter changes the list to exactly its number and says so politely
  // a real click focuses the radio first (a script's .click() does not), so focus it, then click: the page must keep focus on it when it redraws
  await evalJs('(() => { const r = document.querySelector("input[name=pfilter][value=review]"); r.focus(); r.click(); })()');
  await sleep(200);
  assert.equal(await evalJs('document.querySelectorAll(".pp-pcard").length'), 2);
  assert.match(await evalJs('document.getElementById("announce-polite").textContent'), /2 posts shown/);
  assert.equal(await evalJs('document.activeElement && document.activeElement.value'), 'review', 'focus stays on the filter');
});

test('list at 1440: J and K move through the posts, Enter opens the one in focus (a link)', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open, key } = await boot();
  await open({ page: 'list', width: 1440 });
  await key('j');
  assert.equal(await evalJs('document.activeElement.getAttribute("href")'), '#/posts/p0');
  await key('j');
  assert.equal(await evalJs('document.activeElement.getAttribute("href")'), '#/posts/p1');
  await key('k');
  assert.equal(await evalJs('document.activeElement.getAttribute("href")'), '#/posts/p0');
  await key('k');
  assert.equal(await evalJs('document.activeElement.getAttribute("href")'), '#/posts/p0', 'it stops at the first post');
});

test('list at 390: the page is <= 2,000 px, no sideways overflow, no target under 44 px', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'list', width: 390 });
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.listPhone, `the list is ${page} px tall at 390 (limit ${LIMIT.listPhone}, v5 1,993)`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.deepEqual(JSON.parse(await evalJs(SMALL_TARGETS)), [], 'no target under 44 px');
  assert.equal(await evalJs('document.querySelectorAll(".pp-pcard").length'), 6, 'a phone starts with 6 posts');
  assert.match(await evalJs('document.querySelector("[data-action=show-more]").textContent'), /Show 2 more/);
  await evalJs('document.querySelector("[data-action=show-more]").click()');
  await sleep(200);
  assert.equal(await evalJs('document.querySelectorAll(".pp-pcard").length'), 8);
  assert.equal(await evalJs('document.querySelector("[data-action=show-more]")'), null, 'nothing left to show');
});

test('a picture that does not load leaves a neutral box, not the broken-image icon', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'list', width: 1440 });
  await evalJs('(() => { const img = document.querySelector(".pp-stack img"); img.src = "/files/missing/none.png"; })()');
  await sleep(500);
  assert.equal(await evalJs('document.querySelectorAll(".pp-stack[data-missing]").length >= 1'), true);
  assert.equal(await evalJs('[...document.querySelectorAll("#view img")].filter((i) => i.complete && i.naturalWidth === 0).length'), 0, 'no broken picture is left');
});

// Real-data preview of wave 4: with the pictures missing, the "8 SLIDES" chip on a card at 390 was wider than its 72 px stack and spilled over the left edge of the card.
test('list at 390 with the pictures missing: the slide count stays inside its box on every card (it wraps instead of spilling over the card edge)', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'list', width: 390 });
  await evalJs('document.querySelectorAll(".pp-stack img").forEach((img) => { img.src = "/files/missing/none.png"; })');
  await sleep(700);
  const out = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll(".pp-pcard")].map((card) => { const c = card.getBoundingClientRect(); const stack = card.querySelector(".pp-stack"); const chip = card.querySelector(".pp-count"); if (!stack || !chip) return null; const s = stack.getBoundingClientRect(); const k = chip.getBoundingClientRect(); return { stackMissing: stack.hasAttribute("data-missing"), insideStack: k.left >= s.left - 0.5 && k.right <= s.right + 0.5, insideCard: k.left >= c.left && k.right <= c.right, w: Math.round(k.width), sw: Math.round(s.width), text: chip.textContent.trim() }; }).filter(Boolean))'));
  assert.ok(out.length >= 3, `cards with a count chip (${out.length})`);
  for (const o of out) {
    assert.equal(o.stackMissing, true, 'the picture is gone');
    assert.equal(o.insideCard, true, `"${o.text}" is inside the card`);
    assert.equal(o.insideStack, true, `"${o.text}" (${o.w} px) is inside its ${o.sw} px box`);
  }
});

// Round 2 of the preview: the chip no longer spilled, but "8 SLIDES" broke inside the word ("8 / SLID / ES") in the 60 px thumbnail. A word of the chip is never broken, for 1 to 9 slides.
const CHIP_WORDS = `JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => { const chip = document.querySelector('.pp-count'); chip.textContent = n === 1 ? '1 slide' : n + ' slides'; const node = chip.firstChild; const parts = []; let at = 0; for (const w of node.data.split(' ')) { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + w.length); parts.push([w, r.getClientRects().length]); at += w.length + 1; } const s = chip.closest('.pp-stack').getBoundingClientRect(); const k = chip.getBoundingClientRect(); return { n, broken: parts.filter(([, c]) => c > 1).map(([w]) => w), inside: k.left >= s.left - 0.5 && k.right <= s.right + 0.5, w: Math.round(k.width), sw: Math.round(s.width), size: getComputedStyle(chip).fontSize }; }))`;
for (const [width, missing] of [[390, true], [390, false], [1440, false]]) {
  test(`list at ${width}${missing ? ' with the pictures missing' : ''}: the slide count chip never breaks inside a word (1 to 9 slides) and stays inside its box`, { skip, timeout: 120_000 }, async () => {
    const { evalJs, open } = await boot();
    await open({ page: 'list', width });
    if (missing) {
      await evalJs('document.querySelectorAll(".pp-stack img").forEach((img) => { img.src = "/files/missing/none.png"; })');
      await sleep(700);
    }
    const rows = JSON.parse(await evalJs(CHIP_WORDS));
    assert.equal(rows.length, 9);
    for (const o of rows) {
      assert.deepEqual(o.broken, [], `${o.n}: a word is broken across lines (font ${o.size}, chip ${o.w} px in a ${o.sw} px box)`);
      assert.equal(o.inside, true, `${o.n}: the chip (${o.w} px) is inside its ${o.sw} px box`);
    }
  });
}

test('post at 1440: one primary (Approve), three columns, the big slide is 4:5 with a text label, the cover is locked first', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 1440 });
  assert.equal(await evalJs(PRIMARIES), 1, 'one primary');
  assert.equal(await evalJs('document.querySelector("#view .btn-neo").textContent.trim()'), 'Approve');
  assert.equal(await evalJs('document.querySelectorAll("#view h1").length'), 1);
  const cols = await evalJs('(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [r(".pp-pleft").left, r(".pp-pstage").left, r(".pp-ppanel").left]; })()');
  assert.ok(cols[0] < cols[1] && cols[1] < cols[2], `strip | slide | forms side by side at 1440 (${cols.join(', ')})`);
  const ratio = await evalJs('(() => { const r = document.querySelector("#pp-big").getBoundingClientRect(); return r.width / r.height; })()');
  assert.ok(Math.abs(ratio - 0.8) < 0.02, `the big slide is 4:5 (${ratio.toFixed(3)})`);
  assert.match(await evalJs('document.querySelector("#pp-big").getAttribute("aria-label")'), /^Slide 1 of 7: Use Gmail search like a pro/);
  assert.equal(await evalJs('document.querySelectorAll(".pp-pthumb").length'), 7);
  assert.equal(await evalJs('document.querySelectorAll(".pp-pthumb[aria-current=true]").length'), 1);
  assert.match(await evalJs('document.querySelector(".pp-ptool-why").textContent'), /The cover stays first/);
  assert.match(await evalJs('document.querySelector("#pp-capform").textContent'), /2,100/);
  assert.match(await evalJs('document.querySelector("#pp-capform").textContent'), /2,200/);
  assert.equal(await evalJs('document.querySelectorAll("details.pp-psec[open]").length'), 3, 'laptop: Look, Checks and Where start open');
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
});

test('post at 1440: arrow keys on the strip move the slide, the label and the form follow, focus stays on the strip', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open, key } = await boot();
  await open({ page: 'post', width: 1440 });
  await evalJs('document.querySelector(".pp-pthumb[aria-current=true]").focus()');
  await key('ArrowDown', 'ArrowDown');
  assert.equal(await evalJs('document.querySelector(".pp-pthumb[aria-current=true]").getAttribute("data-i")'), '1');
  assert.match(await evalJs('document.querySelector("#pp-big").getAttribute("aria-label")'), /^Slide 2 of 7: Find mail from one person/);
  assert.equal(await evalJs('document.activeElement.getAttribute("data-i")'), '1', 'focus stays on the strip');
  assert.match(await evalJs('document.querySelector("#pp-slideform legend").textContent'), /Slide 2 text/);
  await key('End', 'End');
  assert.equal(await evalJs('document.querySelector(".pp-pthumb[aria-current=true]").getAttribute("data-i")'), '6');
  assert.match(await evalJs('document.getElementById("announce-polite").textContent'), /Slide 7 of 7/);
  assert.match(await evalJs('document.querySelector(".pp-ptool-why").textContent'), /last slide stays last/);
});

test('post at 1440: typing in a slide and saving sends the new text; Approve turns into Publish to Instagram with focus on it', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 1440 });
  await evalJs('(() => { const f = document.querySelector("#pf-hook"); f.focus(); f.value = "A new *hook* for you"; f.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await evalJs('document.querySelector("[data-action=slide-save]").click()');
  await sleep(300);
  const sent = JSON.parse(await evalJs('JSON.stringify(window.__sent)'));
  assert.equal(sent[0].name, 'slides');
  assert.equal(sent[0].body.slides[0].hook, 'A new *hook* for you');
  assert.equal(sent[0].body.slides.length, 7);
  await evalJs('document.querySelector("[data-action=approve]").focus()');
  await evalJs('document.querySelector("[data-action=approve]").click()');
  await sleep(400);
  assert.equal(await evalJs('document.querySelector("#view .btn-neo").textContent.trim()'), 'Publish to Instagram');
  assert.equal(await evalJs(PRIMARIES), 1, 'still one primary');
  assert.equal(await evalJs('document.activeElement.getAttribute("data-action")'), 'publish', 'focus moved to the new primary');
  assert.equal(await evalJs('document.querySelector(".statusbox .tag").textContent.trim()'), 'Ready');
});

test('post at 1440: the sixth hashtag is refused with a reason; a hashtag can be removed', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 1440 });
  for (const t of ['one1', 'two2', 'tre3']) {
    await evalJs(`(() => { const i = document.querySelector("#pp-tag"); i.value = ${q(t)}; document.querySelector("[data-action=tag-add]").click(); })()`);
    await sleep(150);
  }
  assert.equal(await evalJs('document.querySelectorAll("#pp-tags li").length'), 5);
  assert.equal(await evalJs('document.querySelector("#pp-tag")'), null, 'at 5 the add field is replaced by the limit');
  assert.match(await evalJs('document.querySelector("#pp-capform").textContent'), /5 is the limit/);
  await evalJs('document.querySelector("[data-action=tag-remove]").click()');
  await sleep(150);
  assert.equal(await evalJs('document.querySelectorAll("#pp-tags li").length'), 4);
});

test('post at 390: the page is <= 2,900 px, Look / Checks / Where start closed, no sideways overflow, no target under 44 px', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 390 });
  assert.equal(await evalJs('document.querySelectorAll("details.pp-psec[open]").length'), 0, 'phone: closed');
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.postPhone, `the post page is ${page} px tall at 390 (limit ${LIMIT.postPhone}, v5 2,867)`);
  assert.equal(await evalJs('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'no sideways overflow');
  assert.deepEqual(JSON.parse(await evalJs(SMALL_TARGETS)), [], 'no target under 44 px');
  assert.equal(await evalJs(PRIMARIES), 1, 'one primary');
});

// ---------- wave 4: move and duplicate a slide, the phone pass ----------
test('post at 1440: Move slide 3 up asks for 2 to 1, shows the result, selects slide 2 and puts focus on the moved slide', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 1440 });
  await evalJs('document.querySelector(".pp-pthumb[data-i=\\"2\\"]").click()');
  await sleep(150);
  assert.equal(await evalJs('document.querySelector("[data-action=slide-up]").textContent.trim()'), 'Move slide 3 up');
  assert.equal(await evalJs('document.querySelector("[data-action=slide-up]").tabIndex'), 0, 'reachable with the keyboard');
  assert.equal(await evalJs('document.querySelector("[data-action=slide-copy]").textContent.trim()'), 'Duplicate slide 3');
  await evalJs('document.querySelector("[data-action=slide-up]").focus(); document.querySelector("[data-action=slide-up]").click()');
  await sleep(400);
  const sent = JSON.parse(await evalJs('JSON.stringify(window.__sent)'));
  assert.deepEqual([sent.at(-1).name, sent.at(-1).body], ['moveSlide', { index: 2, to: 1 }]);
  assert.match(await evalJs('document.querySelector(".pp-result").textContent'), /Slide 3 moved up\. It is now slide 2 of 7\./);
  assert.equal(await evalJs('document.querySelector(".pp-pthumb[aria-current=true]").getAttribute("data-i")'), '1');
  assert.equal(await evalJs('document.activeElement.classList.contains("pp-pthumb") && document.activeElement.getAttribute("data-i")'), '1', 'focus follows the moved slide');
  assert.equal(await evalJs('document.querySelectorAll("#view .btn-neo, #view .btn-primary").length'), 0, 'the post is being redrawn: no primary until it is back');
});

test('post at 1440: the cover has all three slide actions off, with one visible reason', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 1440 });
  assert.equal(await evalJs('["slide-up","slide-down","slide-copy"].every((a) => document.querySelector("[data-action=" + a + "]").getAttribute("aria-disabled") === "true")'), true);
  assert.match(await evalJs('document.getElementById("pp-ptool-why").textContent'), /The cover stays first and the last slide stays last\./);
});

test('post at 390: the slide actions are 44 px, the one primary is fixed in the thumb zone and steps aside while typing', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'post', width: 390 });
  assert.equal(await evalJs('[...document.querySelectorAll(".pp-ptools .btn")].filter((b) => b.getBoundingClientRect().height < 43.5).length'), 0, 'slide actions are 44 px');
  const box = JSON.parse(await evalJs('JSON.stringify((() => { const r = document.querySelector(".statusbox .btn-neo").getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, fixed: getComputedStyle(document.querySelector(".statusbox .btn-neo")).position }; })())'));
  assert.equal(box.fixed, 'fixed');
  assert.ok(box.bottom <= 844 && box.top > 844 * 0.6, `Approve is in the lower part of the screen (${box.top}-${box.bottom} of 844)`);
  assert.ok(box.h >= 43.5, 'and 44 px tall');
  await evalJs('window.scrollTo(0, document.documentElement.scrollHeight)');
  await sleep(150);
  assert.equal(await evalJs('Math.round(document.querySelector(".statusbox .btn-neo").getBoundingClientRect().bottom) <= 844'), true, 'still on screen at the end of the page');
  assert.equal(await evalJs('(() => { const last = [...document.querySelectorAll("#view *")].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.getBoundingClientRect().bottom).reduce((a, b) => Math.max(a, b), 0); return last <= document.documentElement.scrollHeight; })()'), true);
  await evalJs('document.querySelector("#pp-cap").focus()');
  await sleep(150);
  assert.equal(await evalJs('getComputedStyle(document.querySelector(".statusbox .btn-neo")).position'), 'static', 'it steps aside while the caption is typed in');
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.postPhone, `the post page is ${page} px tall at 390 with the slide actions (limit ${LIMIT.postPhone})`);
});

test('list at 390: one column of compact rows, the first rows end within the first screen and a half', { skip, timeout: 120_000 }, async () => {
  const { evalJs, open } = await boot();
  await open({ page: 'list', width: 390 });
  const lefts = JSON.parse(await evalJs('JSON.stringify([...document.querySelectorAll(".pp-pcard")].map((c) => Math.round(c.getBoundingClientRect().left)))'));
  assert.equal(new Set(lefts).size, 1, 'one column');
  const first = await evalJs('Math.round(document.querySelector(".pp-pcard").getBoundingClientRect().height)');
  assert.ok(first <= 190, `a row is ${first} px tall (compact)`);
  const page = await evalJs('document.documentElement.scrollHeight');
  assert.ok(page <= LIMIT.listPhone, `the list is ${page} px tall (limit ${LIMIT.listPhone})`);
});

// P09 step 4 screenshots (the lead runs this with REEL_SHOTS_DIR set): the design-tools screens at 390 and 1440 (the slide previews also at 320 and 360).
const SHOTS = process.env.REEL_SHOTS_DIR || '';
const SHOT_SCREENS = [
  { name: 'settings-card-on', scenario: 'settings-on', page: 'list' }, { name: 'settings-card-off', scenario: 'settings-off', page: 'list' },
  { name: 'make-form', scenario: 'make-form', page: 'list', before: 'document.querySelector("[data-action=make]").click()' },
  { name: 'list-tags', scenario: 'list-tags', page: 'list' },
  { name: 'guide-checks-open', scenario: 'guide-checks', page: 'post', narrow: true },
  { name: 'single-review', scenario: 'single-review', page: 'post', narrow: true }, { name: 'single-approved', scenario: 'single-approved', page: 'post', narrow: true },
  { name: 'single-exported', scenario: 'single-exported', page: 'post', narrow: true, before: 'document.querySelector("[data-action=export-single]").click()' },
  { name: 'undo-disabled-reason', scenario: 'undo-disabled', page: 'post', narrow: true },
  { name: 'png-only-banner', scenario: 'png-only', page: 'post' },
];

test('screenshots (only when REEL_SHOTS_DIR is set): the design-tools screens, 390 and 1440 (previews also 320 and 360)', { skip: skip || (SHOTS ? false : 'set REEL_SHOTS_DIR to write screenshots'), timeout: 600_000 }, async () => {
  const { evalJs, open, shot } = await boot();
  for (const screen of SHOT_SCREENS) {
    for (const width of screen.narrow ? [320, 360, 390, 1440] : [390, 1440]) {
      await open({ page: screen.page, width, scenario: screen.scenario });
      if (screen.before) { await evalJs(screen.before); await sleep(400); }
      const file = path.join(SHOTS, `p09-${screen.name}-${width}.png`);
      await shot(file);
      assert.ok(fs.existsSync(file), file);
    }
  }
});
