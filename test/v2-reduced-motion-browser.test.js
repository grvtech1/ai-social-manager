// R4-V2 P3-B1 browser test (integration worktree only; the merge captain runs it): a fixture page holding every primitive
// (public/v2/ui/*.js drawn with the real stylesheet) has NO running animation when the user asks for reduced motion:
// document.getAnimations().length === 0, both for the system setting (prefers-reduced-motion) and for the app's own
// ?motion=reduce (data-motion="reduce"). A control run without the preference must show animations (the skeleton shimmer),
// so the zero is not an empty page. Fixture server = a tiny static server over public/ plus three generated files; no app server.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-reduced-motion-browser.test.js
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
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json' };

const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2"></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';

// The page script: every primitive once, in the states that animate (stamp, flash, skeleton, save bar).
const FIXTURE_JS = `
import { button, bindDisabledGuard } from '/v2/ui/button.js';
import { tag, STAGES } from '/v2/ui/tag.js';
import { count } from '/v2/ui/count.js';
import { field } from '/v2/ui/field.js';
import { optionCard } from '/v2/ui/option-card.js';
import { segmented } from '/v2/ui/segmented.js';
import { switchControl } from '/v2/ui/switch.js';
import { progressBar } from '/v2/ui/progress.js';
import { poster } from '/v2/ui/poster.js';
import { pageHeader } from '/v2/ui/page-header.js';
import { problemsBand } from '/v2/ui/problems-band.js';
import { nextActionCard, publishedMoment } from '/v2/ui/next-action.js';
import { filmStrip, runFilmCounts } from '/v2/ui/film-strip.js';
import { stageTracker } from '/v2/ui/stage-tracker.js';
import { listRow, videoRow } from '/v2/ui/list-row.js';
import { statusBox } from '/v2/ui/status-box.js';
import { loading, empty, error, offlineBanner } from '/v2/ui/state.js';
import { saveBar } from '/v2/ui/save-bar.js';
if (new URLSearchParams(location.search).get('motion') === 'reduce') document.documentElement.dataset.motion = 'reduce';
const v = { id: 'a1', title: 'Token basics', short: 'Token basics', style: 'pink', stage: 'review' };
const rows = [1, 2, 3].map((i) => ({ severity: 'danger', icon: 'alert', short: 'Problem ' + i, detail: 'Detail ' + i, button: { label: 'Fix ' + i, action: 'fix' + i } }));
const counts = { idea: 4, writing: 1, record: 2, editing: 1, review: 3, ready: 1, scheduled: 1, live: 12 };
const parts = [
  pageHeader({ strip: 'Today', title: 'Your videos', accentWord: 'videos', summaryHtml: 'Two things need you.' }),
  problemsBand({ rows, jobsLine: '3 jobs failed' }),
  nextActionCard({ marker: 'Your turn', title: 'Publish the ready video.', accentWord: 'ready', contextHtml: 'Approved.', facts: [{ icon: 'check', text: '0 failed', tone: 'good' }], primary: { label: 'Publish', action: 'publish' }, poster: poster({ video: v, size: 'lg', live: true }) }),
  publishedMoment({ video: v, platforms: ['YouTube'], next: { id: 'b2', short: 'Next one' } }),
  filmStrip({ counts, needsYou: 6, flash: { review: true } }),
  stageTracker({ stage: 'review' }),
  ['primary', 'neo', 'secondary', 'quiet', 'danger'].map((variant) => button({ label: variant, variant })),
  button({ label: 'Approve', disabledReason: 'Tick the checks first' }), button({ label: 'Save', busy: true, busyLabel: 'Saving' }),
  button({ variant: 'icon', icon: 'x', ariaLabel: 'Close' }),
  STAGES.map((stage) => tag({ stage })), count({ n: 3, tone: 'you', label: '3 need you' }),
  field({ id: 'cap', label: 'Caption', max: 100, counter: true, hint: 'Short', error: 'Too long' }),
  optionCard({ type: 'radio', name: 'w', value: 'now', title: 'Now', sub: 'Right away', checked: true }),
  segmented({ name: 'view', label: 'View', options: [{ value: 'list', label: 'List' }, { value: 'grid', label: 'Grid' }], value: 'list' }),
  switchControl({ id: 'sw', labelledBy: 'sw-l', on: true }), progressBar({ value: 2, max: 4, label: 'Setup' }),
  poster({ video: v, size: 'sm' }), poster({ video: v, size: 'md' }),
  listRow({ title: 'A row', metaHtml: 'meta', button: { label: 'Open', href: '#/videos/a1' } }), videoRow({ video: v, selected: true }),
  statusBox({ stage: 'ready', line: 'Your turn: publish it.', sub: '0 failed', primary: { label: 'Publish', action: 'publish' } }),
  loading({ shape: 'list' }), loading({ shape: 'card' }), loading({ shape: 'page' }),
  empty({ title: 'Nothing here', body: 'Start one.', action: { label: 'Start a video', action: 'newvideo' } }),
  error({ what: 'Could not load.', retryAction: 'retry' }), offlineBanner({ since: '6:02 PM' }), saveBar({ count: 2 }),
];
document.getElementById('view').innerHTML = parts.flat().join('');
bindDisabledGuard(document);
runFilmCounts(document.getElementById('view'), {}, counts);
window.__ready = true;
`;

function startFixtureServer() {
  const v2css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  // the captain adds the primitives import to v2.css; until then the fixture adds it so the page is the real thing
  const cssText = v2css.includes('components/primitives.css') ? v2css : v2css.replace(/(@layer [^;]+;)/, "$1\n@import url('./components/primitives.css') layer(components);");
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', cssText] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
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
    /** Loads the fixture with the given reduced-motion preference and returns the number of running animations after 600 ms. */
    const animations = async ({ reduce, query = '' }) => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${query}` });
      for (let i = 0; i < 100; i += 1) {
        if (await evalJs('window.__ready === true').catch(() => false)) break;
        await sleep(150);
      }
      assert.equal(await evalJs('window.__ready === true'), true, 'the fixture page drew every primitive');
      await sleep(600);
      return evalJs('document.getAnimations().length');
    };
    return { animations, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

test('control: without the preference the fixture does animate (the skeleton shimmer), so a zero below means something', { skip }, async () => {
  const { animations } = await boot();
  assert.ok((await animations({ reduce: false })) > 0);
});

test('prefers-reduced-motion: reduce -> document.getAnimations() is empty with every primitive on the page', { skip }, async () => {
  const { animations } = await boot();
  assert.equal(await animations({ reduce: true }), 0);
});

test('the app\'s own ?motion=reduce (data-motion="reduce") also stops every animation', { skip }, async () => {
  const { animations } = await boot();
  assert.equal(await animations({ reduce: false, query: '&motion=reduce' }), 0);
});
