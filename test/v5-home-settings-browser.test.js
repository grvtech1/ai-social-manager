// UI3 parcel E1 (Home, Accounts, This computer) in one real browser with made-up answers: the setup list's buttons, the Accounts line and
// the Pages chooser, the 3D check, the voices by language and "Is this laptop ready?", at 1440 and 390 px. The answers of the checks are
// made here, so nothing of this PC is read into a picture. JPG pictures are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, focused, intercept, okJson, rectOf, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const CHECKS = [
  { id: 'token-youtube', level: 'block', message: 'YouTube sign-in has ended', fix: 'Reconnect now; it takes about 1 minute.' },
  { id: 'ffmpeg', level: 'block', message: 'The video tools are missing, so videos cannot be made', fix: 'Run the app setup again.' },
  { id: 'ai', level: 'warn', message: '4 AI calls failed in the last 24 hours (made-up 4)', fix: 'The app tries the other free AIs by itself. If scripts keep failing, check the keys in Settings → AI.' },
  { id: 'drive-d', level: 'warn', message: 'Drive D is not connected', fix: 'Plug in drive d. Until then some video and voice tools cannot run.' },
  { id: 'whisper', level: 'warn', message: 'Offline speech reading is not set up', fix: 'Set its program and model folder in the tools file of the app.' },
];
const ACCOUNTS = {
  youtube: { status: 'expired', account_name: 'Made Up Channel', clientConfigured: true },
  instagram: { status: 'connected', account_name: 'made_up', appConfigured: true, tunnelHelper: false, details: {} },
  facebook: { status: 'disconnected', appConfigured: true },
};
const VOICES = [
  { name: 'Made-up David', culture: 'en-US' }, { name: 'Made-up Zira', culture: 'en-US' }, { name: 'Made-up Hedda', culture: 'de-DE' },
  { name: 'Made-up Kalpana', culture: 'hi-IN' }, { name: 'Made-up Ravi', culture: 'en-IN' },
];
const PAGES = Array.from({ length: 100 }, (_, i) => ({ id: String(i + 1), name: `Made-up Page ${i + 1}`, canPost: true }));
const ANSWERS = {
  '/api/preflight': { checks: CHECKS },
  '/api/accounts': ACCOUNTS,
  '/api/voices': VOICES,
  '/api/engine-reels/status': { enabled: true, rootReady: true, missingTools: ['rhubarb', 'rig'], settings: {}, jobs: [] },
  '/api/production/tools': { localAi: { ready: true, note: 'x' }, speech: { ready: false, note: 'x' }, ffmpeg: { ready: true, note: 'x' } },
};

async function jpg(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  await sleep(250);
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}
const show = (page, selector) => page.evalJs(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start', behavior: 'instant' }), window.scrollBy(0, -70), true`);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('the small things of Home, Accounts and This computer at 1440 and 390 px', { skip, timeout: 600_000 }, async (t) => {
  const { page } = await startKit(t);
  const asked = [];
  await intercept(page, '*/api/*', ({ method, url }) => {
    const { pathname } = new URL(url);
    asked.push(`${method} ${pathname}`);
    if (method === 'GET' && Object.hasOwn(ANSWERS, pathname)) return okJson(ANSWERS[pathname]);
    if (method === 'POST' && pathname === '/api/accounts/facebook/token') return { status: 409, json: { ok: false, data: null, error: { code: 'choose_page', message: 'x', details: { pages: PAGES } } } };
    return null;
  });
  await page.go('#/home', `document.querySelector('.band') && document.querySelector('.choose-make')`);
  // the voices are read only for the Windows voice engine
  await page.evalJs(`import('/v2/core/dom.js').then((m) => m.api('PUT', '/api/settings', { production: { voice: { provider: 'sapi' } } })).then(() => true)`);

  for (const width of [1440, 390]) {
    await page.size(width);
    await page.go('#/home', `document.querySelector('.band') && document.querySelector('.choose-make') && document.querySelector('#week-slot a')`);
    await sleep(600);
    await jpg(page, `home-${width}`);
    // the line to Your files lies on its own, under the week: it covers no other link
    const boxes = await page.evalJs(`[...document.querySelectorAll('#view .hm a, #view .hm button')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { say: e.textContent.trim(), href: e.getAttribute('href'), x: r.x, y: r.y, w: r.width, h: r.height }; })`);
    const files = boxes.find((b) => b.href === '#/files');
    assert.ok(files, 'the line to Your files is on Home');
    assert.deepEqual(boxes.filter((b) => b !== files && overlap(b, files)).map((b) => b.say), [], `nothing lies over the Your files line at ${width}`);
    await show(page, '#week-slot');
    await jpg(page, `home-week-${width}`);
    await page.evalJs(`document.querySelector('#view a[href="#/files"]').scrollIntoView({ block: 'center', behavior: 'instant' }), true`);
    await jpg(page, `home-files-${width}`);

    await page.evalJs('window.scrollTo(0, 0), true');
    await click(page, 'a[href="#preflight"]');
    await page.wait(`document.getElementById('preflight').open`);
    assert.equal(await page.evalJs(`document.querySelectorAll('.band-row').length`), 5);
    assert.equal(await page.evalJs(`document.querySelectorAll('.band-row .band-go').length`), 5, 'one button for each line');
    assert.ok(!(await textOf(page, '.band-list')).includes('→'));
    assert.equal((await rectOf(page, '.band-row .band-go')).h, width < 600 ? 44 : 40, 'the button of a line');
    await show(page, '#preflight');
    await jpg(page, `home-setup-${width}`);

    // Check again, by keyboard: the line stays, so it says so and the focus stays on the button
    await page.evalJs(`document.querySelector('[data-again="ffmpeg"]').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`document.querySelector('.band-said').textContent.includes('still the same')`);
    assert.match(await focused(page), /data-again="?ffmpeg/);
    await page.guards(width);

    await click(page, '.band-go[href="#/settings/accounts?field=youtube"]');
    await page.wait(`document.querySelector('[data-region="card-instagram"]')?.textContent.includes('free helper is missing')`);
    await show(page, '[data-region="card-instagram"]');
    await jpg(page, `accounts-${width}`);
    await click(page, '[data-acc="token-open"][data-platform="facebook"]');
    await page.wait(`document.getElementById('acc-tok-in-facebook')`);
    await page.evalJs(`document.getElementById('acc-tok-in-facebook').focus(), true`);
    await type(page, 'made-up-token-not-real');
    await click(page, '[data-acc="token-send"][data-platform="facebook"]');
    await page.wait(`document.getElementById('acc-tok-page-facebook')`);
    assert.equal(await page.evalJs(`document.querySelectorAll('#acc-tok-page-facebook option').length`), 101);
    assert.ok((await textOf(page, '[data-region="token-facebook"]')).includes('The app shows 100 Pages.'));
    await show(page, '[data-region="token-facebook"]');
    await jpg(page, `accounts-pages-${width}`);
    await page.guards(width);

    await page.go('#/settings/reel-engine?field=engineReels.enabled', `document.querySelector('#reel-check [data-check]')`);
    assert.ok((await textOf(page, '#reel-check')).includes('Not set up yet: 2 things are missing.'));
    await show(page, '#reel-check');
    await jpg(page, `reel-check-${width}`);
    // Check again by keyboard: the button stays where it is, the card says it is checking and then answers
    const read = asked.filter((x) => x === 'GET /api/engine-reels/status').length;
    await page.evalJs(`document.querySelector('[data-reel]').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`!document.querySelector('[data-reel]').hasAttribute('aria-busy') && document.querySelector('[data-reel-said]').textContent.includes('2 things')`);
    assert.equal(asked.filter((x) => x === 'GET /api/engine-reels/status').length, read + 1);
    assert.match(await focused(page), /data-reel="?check/);
    await page.guards(width);

    const before = asked.filter((a) => a === 'GET /api/production/tools').length;
    await page.go('#/settings/personal?field=ready', `document.querySelector('#per-ready [data-per="ready"]') && document.querySelector('.per-voices')`);
    assert.equal(asked.filter((a) => a === 'GET /api/production/tools').length, before, 'opening the group asks nothing about the laptop');
    assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('.per-voices')].map((d) => [d.dataset.lang, d.open])`), [['hi-IN', true], ['en-IN', true], ['en-US', false], ['de-DE', false]]);
    await show(page, '#per-machine');
    await jpg(page, `voices-${width}`);
    await page.evalJs(`document.querySelector('#per-ready [data-per="ready"]').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`document.querySelector('#per-ready [data-ready]')`);
    assert.equal(asked.filter((a) => a === 'GET /api/production/tools').length, before + 1);
    assert.match(await focused(page), /data-per="?ready/);
    await show(page, '#per-ready');
    await jpg(page, `laptop-ready-${width}`);
    await page.guards(width);
    // the rows are only small in height; a button that is pressed on a phone is 44 px
    const go = await rectOf(page, '#per-ready [data-per="ready"]');
    assert.ok(go.h >= (width < 600 ? 44 : 32), `button height ${go.h}`);
  }
});
