// What a tester met on Edit with a real recording, and when the app was started again, in a real browser with the app's own server: the caption field beside an
// open panel, a press on the time of a sentence, a change that was refused, and a page that is signed out. Every recording here is made up. Pictures only with
// ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { SIGNED_OUT as S } from '../public/v5/strings/en.signed-out.js';
import { click, errorJson, intercept, rectOf, rewrite, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';
import { recorded } from './v5-making-browser-data.mjs';

process.env.ASM_NO_WORKER = '1';
const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const [HIS, PHONE] = [[1280, 580], [390, 844]];

/** A page of another site (localhost is another site than 127.0.0.1): a link to `to`, and at /once a page that reads itself again once. Keeps what the browser said of each request. */
async function otherSite(t, to) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, site: req.headers['sec-fetch-site'], cookie: req.headers.cookie ?? '' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'strict=1; Path=/; SameSite=Strict' });
    res.end(req.url === '/once'
      ? "<h1>Once</h1><script>if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); location.reload(); }</script>"
      : `<a id="to-app" href="${to}">Made-up link</a><br><br><a id="to-once" href="http://127.0.0.1:${server.address().port}/once">Made-up link</a>`);
  });
  await new Promise((resolve) => { server.listen(0, resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: `http://localhost:${server.address().port}/`, own: `http://127.0.0.1:${server.address().port}/` };
}

test('the walk through Edit, and a restart of the app', { skip, timeout: 600_000 }, async (t) => {
  const { page, seed, server } = await startKit(t, { prepare: async (db) => ({ video: await recorded(db, 'Seeds in the soil') }) });
  const { evalJs, wait } = page;
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 640 });
  const shot = async (name) => {
    await sleep(400);
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const edit = async (size) => {
    await sized(size);
    await page.go(`#/edit/${seed.video}`, "document.querySelector('.tx .w') !== null");
    await wait("document.querySelector('#e-video')?.readyState >= 1");
  };
  const says = (selector, text) => wait(`(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '').includes(${JSON.stringify(text)})`);

  await t.test('a press on the time of a sentence takes the player there', async () => {
    await edit(HIS);
    assert.equal(await evalJs("document.querySelector('#e-video').currentTime"), 0);
    await click(page, '.ln[data-line="1"] [data-goline]');
    await wait("document.querySelector('#e-video').currentTime > 0.5");
    assert.equal((await textOf(page, '#e-vt')).split(' / ')[0], await textOf(page, '.ln[data-line="1"] [data-goline]'), 'the player and the sentence say the same time');
    await shot('1-time-1280');
  });

  await t.test('a corrected caption with "Add an effect" open: the field is wide enough to read and write in, here and on a phone', async () => {
    await click(page, '#e-cap-text');
    await evalJs("document.querySelector('#e-cap-text').select()");
    await type(page, 'Every single morning we water all of the seeds in the big garden');
    await click(page, '#e-cap-save');
    await wait("document.querySelector('#e-cap-back') !== null");
    await click(page, '.edock [data-fxline]');
    await wait("document.querySelector('#e-fx').childElementCount > 0");
    await evalJs("document.querySelector('.capline').scrollIntoView({ block: 'center' })");
    const field = await rectOf(page, '#e-cap-text');
    await shot('2-caption-and-effect-1280');
    assert.ok(field.w >= 240, `the field is ${Math.round(field.w)} px wide`);
    assert.ok(await evalJs("(() => { const e = document.querySelector('#e-cap-text'); return e.scrollWidth <= e.clientWidth; })()"));
    await edit(PHONE);
    await click(page, '.ln[data-line="1"] [data-goline]');
    await wait("document.querySelector('#e-cap-text') !== null");
    assert.ok((await rectOf(page, '#e-cap-text')).w >= 240);
    await shot('2-caption-390');
  });

  await t.test('a refused cut is named, and the line goes when the same word is cut', async () => {
    await edit(HIS);
    const word = await evalJs("document.querySelector('.ln[data-line=\"2\"] [data-w]').dataset.w");
    const no = await intercept(page, '*/editor/command*', (r) => (r.method === 'POST' ? errorJson(422, 'validation_failed', 'Made up') : null));
    await click(page, `[data-w="${word}"]`);
    await says('.etop .saved', 'Could not save a cut. It is not kept.');
    await shot('3-refused-1280');
    await sized(PHONE);
    await shot('3-refused-390');
    await sized(HIS);
    await no.off();
    await sleep(600);
    await click(page, `[data-w="${word}"]`);
    await says('.etop .saved', 'Saved in your draft');
    assert.doesNotMatch(await textOf(page, '.etop .saved'), /Could not save/);
  });

  await t.test('Check names a file that is heard again beside his own edit, next to the button that makes the video', async () => {
    const beside = 'The app is listening to garden-2.mp4 again. Your own edit stays as it is.';
    const more = await rewrite(page, `*/api/content/${seed.video}`, (data) => ({ ...data, making: { ...data.making, beside } }));
    for (const size of [HIS, PHONE]) {
      await sized(size);
      await page.go(`#/review/${seed.video}`, "document.querySelector('.mv-sheet') !== null");
      await says('.mv-sheet', beside);
      await says('.mv-sheet', 'Make the video');
      await page.guards(size[0]);
      await shot(`6-heard-beside-${size[0]}`);
    }
    await more.off();
  });

  await t.test('the app was started again: a page says so, goes on by itself, and what he typed stays', async () => {
    await sized(HIS);
    await page.go('#/home', "document.querySelector('#now-slot, .hm') !== null");
    await evalJs("window.sameage = true");
    const signedOut = () => intercept(page, '*/api/*', () => errorJson(401, 'unauthenticated', 'Made up'));
    const visible = "document.dispatchEvent(new Event('visibilitychange'))";
    let out = await signedOut();
    await evalJs(visible);
    await says('.signed-out', S.restarted);
    await shot('4-signed-out-1280');
    await sized(PHONE);
    await shot('4-signed-out-390');
    await page.guards(PHONE[0]);
    await sized(HIS);
    await out.off();
    await wait('window.sameage === undefined', 15_000); // read again: nothing of his was on it
    await wait("document.querySelector('.hm') !== null");
    assert.equal(await textOf(page, '.signed-out'), '');

    await evalJs("(() => { window.sameage = true; const box = document.querySelector('#prompt-slot textarea, #prompt-slot input'); box.focus(); })()");
    await type(page, 'Why seeds sleep');
    out = await signedOut();
    await evalJs(visible);
    await says('.signed-out', S.restarted);
    await evalJs("document.querySelector('meta[name=\"csrf-token\"]').content = 'old'");
    await out.off();
    await wait("document.querySelector('.signed-out').innerText === ''", 15_000);
    assert.deepEqual(await evalJs("[window.sameage, document.querySelector('#prompt-slot textarea, #prompt-slot input').value]"), [true, 'Why seeds sleep']);
  });

  await t.test('a page opened while signed out says what to do, and opens by itself after the sign-in', async () => {
    const { cookies } = await page.send('Network.getCookies');
    await page.send('Network.clearBrowserCookies');
    await evalJs('window.location.reload()').catch(() => {});
    await wait("document.querySelector('.callback h1')?.textContent === 'Sign-in needed'");
    await shot('5-sign-in-needed-1280');
    for (const { name, value, domain, path: at, httpOnly, sameSite } of cookies) await page.send('Network.setCookie', { name, value, domain, path: at, httpOnly, ...(sameSite ? { sameSite } : {}) });
    await wait("document.querySelector('.hm') !== null", 15_000);
  });

  await t.test('a link on another site to /?ui=1 opens the app he has: his look is not switched, and the page is not read again and again', async (t) => {
    const site = await otherSite(t, `${server.base}/?ui=1`);
    await page.send('Page.navigate', { url: `${site.own}cookie` });
    await wait("document.querySelector('#to-once') !== null");
    await page.send('Page.navigate', { url: site.url });
    await wait(`location.origin + '/' === ${JSON.stringify(site.url)} && document.querySelector('#to-once') !== null`);
    await click(page, '#to-once');
    await wait("document.querySelector('h1')?.textContent === 'Once'");
    await sleep(1500);
    t.diagnostic(`a reload after a link on another site: ${JSON.stringify(site.seen.filter((x) => x.url === '/once').map(({ site: from, cookie }) => ({ from, strict: cookie.includes('strict=1') })))}`);

    const cookies = async () => (await page.send('Network.getCookies', { urls: [server.base] })).cookies.map((c) => `${c.name}=${c.value}`).sort();
    // As the app itself sets them: a link on another site does not carry them, so it leads to "Sign-in needed" although he is signed in.
    for (const { name, value, httpOnly } of (await page.send('Network.getCookies', { urls: [server.base] })).cookies) await page.send('Network.setCookie', { name, value, url: server.base, httpOnly, sameSite: 'Strict' });
    const before = await cookies();
    await page.send('Page.navigate', { url: site.url });
    await wait("document.querySelector('#to-app') !== null");
    const asked = page.calls.length;
    await click(page, '#to-app');
    await wait("document.querySelector('.hm') !== null", 15_000);
    assert.equal(await evalJs('location.search'), '');
    assert.deepEqual(await cookies(), before, 'the look is still his');
    await evalJs('window.sameage = true');
    await sleep(6000);
    assert.equal(await evalJs('window.sameage'), true);
    const pages = page.calls.slice(asked).map(([, url]) => url).filter((url) => url.startsWith(`${server.base}/?`) || url.replace(/#.*/, '') === `${server.base}/`);
    assert.deepEqual(pages.map((url) => url.slice(server.base.length)), ['/?ui=1', '/'], 'opened by the link, then read again once without it');
  });
});
