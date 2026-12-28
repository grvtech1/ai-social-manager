// App v5 P1B (PR B5): the v5 Script screen in a real browser (src/media/cdp.js, headless Edge/Chrome) on a server with a throw-away
// data folder. The Script screen's API answers come from a fake (v5-script-browser-fake.js, built from the shared fixture the real
// backend must match); the shell, the CSS and the screen's code are the real ones. No live database, no port 8787.
// Checks: the screen opens from #/script/<id>; the planned looks and the AI PICK note; the tag menu and a look pick; Undo of the AI's
// looks; the hook block (another hook, Undo, the new-OK strip); Ask AI to change (writing, then the new script); a 409 shows the
// plain error; no script yet; the phone (no change controls, the laptop note); no CSP violation, style attribute, violet or wrapped
// button; Paper drawing is never an AI pick; Next: Make goes to the video page. Screenshots only when V5_SHOTS_DIR is set:
// script-1440.png, script-1280.png, script-390.png, script-undone-1440.png (full page).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { makeFake, ID } from './v5-script-browser-fake.js';
import { pace } from './v5-mouse-pace.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.V5_SHOTS_DIR ?? process.env.ASM_SHOTS_DIR ?? ''; // the second is the runner's folder on GitHub
const skip = !locateBrowser() ? 'no browser installed' : false;
const VIOLET = '(() => { const hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn; const s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60; return [h, s, l]; }; const bad = []; for (const e of document.querySelectorAll("#view *")) { const cs = getComputedStyle(e); for (const p of ["color", "background-color", "border-top-color", "outline-color", "fill", "stroke"]) { const m = cs[p] && cs[p].match(/rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)/); if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue; const [h, s, l] = hsl(+m[1], +m[2], +m[3]); if (h >= 250 && h <= 330 && s >= .3 && l > .1 && l < .8) bad.push(e.tagName + "." + e.className + " " + p + " " + cs[p]); } } return bad.slice(0, 10); })()';
const WRAPPED = '[...document.querySelectorAll("#view button, #view .btn, #view .chip, #view .tag, #view .ask-chip")].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getClientRects().length > 1)).map((e) => e.textContent.trim())';
const PAST = (w) => `[...document.querySelectorAll("#view *, #top *")].filter((e) => !e.closest("svg") && e.getClientRects().length && (e.getBoundingClientRect().right > ${w} + .5 || e.getBoundingClientRect().left < -.5)).map((e) => e.tagName + "." + e.className + ":" + e.textContent.trim().slice(0, 20))`;
const TAGS_AFTER_PLAN = ['Your face', 'Text card', 'Real screen', '3D', 'Paper drawing', 'AI clip', 'Your face', 'Your face'];

describe('v5 Script in the browser', { skip }, () => {
  let child;
  let browser;
  let send;
  let base;
  let opened = 0;
  const fake = makeFake();
  const errors = [];
  const navigations = [];

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage errors: ${errors.join(' | ')}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(120);
    }
  };
  const PLANNED = 'document.querySelectorAll(".ln").length === 8 && [...document.querySelectorAll(".ln [data-tag]")].every((b) => b.dataset.look || b.disabled) && !document.querySelector(".pick-note[role=status]")?.textContent.includes("Picking")';
  /** Opens the screen on a fresh fake (options: approved, canWrite, data, hookUndo) and waits for the lines (and the one plan). */
  const openScript = async (width, height, opts = {}, ready = PLANNED) => {
    fake.reset(opts);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    opened += 1;
    await send('Page.navigate', { url: `${base}/?n=${opened}#/script/${ID}` });
    await wait(`document.readyState === "complete" && !document.getElementById("view").hasAttribute("aria-busy") && (${ready})`);
    await sleep(300);
  };
  const click = async (selector) => {
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(box, `no element ${selector}`);
    const hit = await evalJs(`(() => { const t = document.elementFromPoint(${box.x}, ${box.y}); const e = document.querySelector(${JSON.stringify(selector)}); return t && (e === t || e.contains(t)) ? 'ok' : (t ? t.tagName + '.' + t.className : 'nothing') + ' covers it; busy=' + e.disabled; })()`);
    assert.equal(hit, 'ok', `${selector} is not what the mouse hits`);
    await pace(evalJs, selector);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const text = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`);
  const tagWords = () => evalJs('[...document.querySelectorAll(".ln .lk [data-tag]")].map((b) => b.textContent.trim())');
  const callsTo = (method, pathPart) => fake.calls.filter((c) => c.method === method && c.path.includes(pathPart));
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await evalJs('window.scrollTo(0, document.documentElement.scrollHeight)'); // lazy images load only when near the view
    await wait('[...document.images].every((i) => i.complete)', 8000).catch(() => {});
    await evalJs('window.scrollTo(0, 0)');
    const full = await evalJs('document.documentElement.scrollHeight');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  const cleanPage = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("[style]").length'), 0, 'no style attribute anywhere');
    assert.deepEqual(await evalJs(VIOLET), [], 'no violet');
    assert.deepEqual(await evalJs(WRAPPED), [], 'no wrapped or cut button, chip or tag');
  };

  before(async () => {
    ensureDataDirs();
    const port = 24500 + Math.floor(Math.random() * 300) * 2;
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: paths.data, ASM_NO_WORKER: '1', ASM_OFFLINE: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
    });
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
      await sleep(300);
    }
    const key = fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim();
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Page.frameRequestedNavigation', (p) => navigations.push(p.url));
    cdp.on('Fetch.requestPaused', async (p) => {
      const u = new URL(p.request.url);
      const reply = (status, type, body) => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
      if (u.search.includes('ui=2')) { await reply(200, 'text/html', '<!doctype html><title>Make</title>'); return; } // the v2 video page: not opened here, the cookie stays on v5
      const r = fake.handle(p.request.method, u.pathname, u.search, p.request.postData ?? '');
      if (!r) { await send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); return; }
      await reply(r.status, r.type ?? 'application/json', r.raw ?? JSON.stringify(r.body));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Network.enable');
    await send('Fetch.enable', { patterns: [`*/api/content/${ID}*`, '*/api/ai-picks/*', '*/api/takes/*', '*/files/pages/*', '*ui=2*'].map((urlPattern) => ({ urlPattern })) });
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    child?.kill();
    await sleep(800);
  });

  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    it(`at ${width}: opens from #/script/<id>, the planned looks, the AI PICK note, the hooks, clean page`, async () => {
      await openScript(width, height);
      await cleanPage();
      assert.equal(await text('h1'), 'Gemini ab aapka kaam khud karega');
      assert.equal(await text('.shead h2'), 'Your script');
      assert.deepEqual(await tagWords(), TAGS_AFTER_PLAN, 'every line has its look; the line with none was planned');
      assert.equal(callsTo('POST', '/looks/plan').length, 1, 'the plan ran once');
      assert.equal(await evalJs('document.querySelectorAll(".ln.hot").length'), 1, 'one hot line (the hook)');
      assert.match(await text('.lpanel .pick'), /AI pick.*Looks picked from what each line shows\./);
      assert.equal(await evalJs('document.querySelector(".lpanel .pick [data-undo]")?.dataset.undo'), 'pck_lookplan0001');
      assert.equal(await evalJs('document.querySelectorAll(".hooks .hk").length'), 3);
      assert.equal(await evalJs('document.querySelector(".hooks .hk.on [data-x], .hooks .hk.on")?.dataset.hook'), '0', 'the first hook is the one in use');
      assert.match(await text('.hpanel .pick'), /Famous name first/);
      assert.equal(await evalJs('document.querySelector(".hpanel .pick [data-undo]")'), null, 'no hook Undo when the AI did not change the hook');
      assert.equal(await evalJs('new Set([".hpanel", ".lpanel"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top))).size'), 1, 'two panels side by side');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      assert.equal(await evalJs('document.querySelector(".ln .txtcard") !== null && document.querySelectorAll(".ln .smp").length'), 3, 'the card frame, and three Sample captions');
      assert.equal(await evalJs('getComputedStyle(document.querySelector("[data-look=text]")).backgroundColor === getComputedStyle(document.querySelector("[data-look=face]")).backgroundColor'), true, 'Text card and Your face are both yellow');
      await shoot(`script-${width}.png`, width, height);
    });
  }

  it('Paper drawing is never an AI pick: its line is his pick, with no AI reason; the menu lists it last, to pick by hand', async () => {
    await openScript(1440, 900);
    assert.equal(await evalJs('document.querySelector(".ln [data-look=riso]").closest(".ln").querySelector(".why")'), null, 'no AI reason on the Paper drawing line');
    assert.equal(await evalJs('document.querySelector(".ln [data-look=riso]").closest(".ln").querySelector(".own").textContent'), 'Your pick');
    await click('[data-tag="s3"]');
    await wait('document.querySelector(".lmenu[role=listbox]") !== null');
    assert.deepEqual(await evalJs('[...document.querySelectorAll(".lmenu [data-pick]")].map((b) => b.dataset.pick)'), ['face', '3d', 'screen', 'clip', 'text', 'riso']);
    assert.equal(await evalJs('document.querySelector(".lmenu [data-pick=riso] .note")?.textContent.length > 0'), true, 'the menu says it is made later / by hand');
    assert.equal(callsTo('POST', '/looks/plan').length, 1);
    assert.equal(fake.data.lines.filter((l) => l.look === 'riso' && l.source === 'ai').length, 0);
  });

  it('at 390 (phone): no change controls, the laptop note, one column, no sideways scroll, nothing cut', async () => {
    await openScript(390, 844, { canWrite: false, data: { unplanned: 0 } }, 'document.querySelectorAll(".ln").length === 8');
    await cleanPage();
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true, `page is ${await evalJs('document.documentElement.scrollWidth')} px wide`);
    assert.deepEqual(await evalJs(PAST(390)), [], 'nothing sticks out of the screen');
    assert.equal(await text('.shead .laptop'), 'Change this at the laptop');
    assert.equal(await evalJs('[...document.querySelectorAll("#view [data-tag], #view [data-hook], #view [data-chip], #view [data-act=ask], #view [data-act=next], #view #ask-text")].every((e) => e.disabled)'), true, 'every change control is off');
    assert.equal(await evalJs('document.querySelectorAll("#view [data-undo]").length'), 0, 'no Undo on the phone');
    assert.equal(await evalJs('[...document.querySelectorAll("#view [data-act=plan], #view [data-act=write]")].every((e) => e.disabled)'), true, 'Plan looks again is off');
    assert.equal(await evalJs('document.querySelector("[data-act=plan]") !== null'), true, 'the Plan looks again button is on this screen');
    assert.deepEqual(await evalJs('[...document.querySelectorAll("#view button.btn[disabled]")].filter((e) => { const cs = getComputedStyle(e); return cs.backgroundColor !== "rgb(234, 225, 205)" || cs.borderTopStyle !== "dashed" || cs.cursor !== "not-allowed"; }).map((e) => e.textContent.trim() || e.className)'), [], 'every disabled button looks disabled (muted fill, dashed edge, not-allowed cursor), also the yellow Plan looks again');
    assert.equal(fake.calls.filter((c) => c.method !== 'GET').length, 0, 'the phone changed nothing, planned nothing');
    assert.equal(await evalJs('new Set([".hpanel", ".lpanel"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left))).size'), 1, 'one column');
    await shoot('script-390.png', 390, 844);
  });

  it('at 390 on a laptop window: the tag menu stays inside the screen and nothing is cut', async () => {
    await openScript(390, 844);
    await click('[data-tag="s2"]');
    await wait('document.querySelector(".lmenu") !== null');
    assert.equal(await evalJs('(() => { const r = document.querySelector(".lmenu").getBoundingClientRect(); return r.left >= -.5 && r.right <= innerWidth + .5; })()'), true, 'the menu is within the width');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true);
    assert.deepEqual(await evalJs(PAST(390)), []);
    assert.deepEqual(await evalJs(WRAPPED), []);
  });

  it('a look pick: the tag menu, ArrowDown, Escape, a pick; the line saved with its rev, "Your pick", the AI note is gone from that line', async () => {
    await openScript(1440, 900);
    await click('[data-tag="s3"]');
    await wait('document.querySelector(".lmenu") !== null');
    assert.equal(await evalJs('document.activeElement?.dataset.pick'), 'screen', 'the focus is on the look in use');
    await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))');
    await wait('document.activeElement?.dataset.pick === "clip"');
    await click('[data-pick="3d"]');
    await wait('document.querySelector("[data-tag=s3]")?.textContent.trim() === "3D" && !document.querySelector(".lmenu")');
    const put = callsTo('PUT', '/looks/s3');
    assert.equal(put.length, 1);
    assert.deepEqual(put[0].body, { look: '3d', rev: 1 });
    assert.equal(await evalJs('document.querySelector("[data-tag=s3]").closest(".ln").querySelector(".own")?.textContent'), 'Your pick');
    await wait('document.activeElement?.dataset.tag === "s3"', 5000).catch(() => {}); // the tag is off while the line saves; the focus returns when it is back on
    assert.equal(await evalJs('document.activeElement?.dataset.tag'), 's3', 'the focus is back on the tag');
    assert.equal(await evalJs('document.querySelector(".lmenu")'), null);
    await click('[data-tag="s2"]');
    await wait('document.querySelector(".lmenu") !== null');
    await evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    await wait('document.querySelector(".lmenu") === null');
    assert.deepEqual(errors, []);
  });

  it('a click elsewhere closes the open look menu: outside the screen (the page header) and inside it (the title); a click on the tag itself closes it too', async () => {
    await openScript(1440, 900);
    for (const outside of ['#top', '.shead h2', '[data-tag="s3"]']) {
      await click('[data-tag="s3"]');
      await wait('document.querySelector(".lmenu") !== null');
      await click(outside);
      await wait('document.querySelector(".lmenu") === null', 5000);
    }
    assert.equal(callsTo('PUT', '/looks/').length, 0, 'closing a menu saves nothing');
    assert.deepEqual(errors, []);
  });

  it('Undo of the AI looks puts the lines back, says so, and the plan does not run again', async () => {
    await openScript(1440, 900);
    await click('.lpanel .pick [data-undo]');
    await wait('document.querySelector(".lpanel .say[role=status]")?.textContent.startsWith("Looks taken back.")');
    assert.deepEqual(callsTo('POST', '/ai-picks/pck_lookplan0001/undo').map((c) => c.search), ['?content=cnt_fix']);
    assert.deepEqual(await tagWords(), ['Pick a look', 'Pick a look', 'Pick a look', '3D', 'Paper drawing', 'Pick a look', 'Pick a look', 'Pick a look'], 'only his own picks (3D, Paper drawing) are kept');
    assert.equal(await evalJs('document.querySelector(".lpanel .pick")'), null, 'no AI note left');
    assert.equal(await evalJs('document.querySelector(".pick-note [data-act=plan]")?.textContent.trim()'), 'Plan looks again');
    assert.equal(callsTo('POST', '/looks/plan').length, 1, 'no second plan by itself');
    await cleanPage();
    await shoot('script-undone-1440.png', 1440, 900);
    await click('.pick-note [data-act=plan]');
    await wait('document.querySelectorAll(".ln [data-look]").length === 8 && document.querySelector(".lpanel .pick") !== null');
    assert.equal(callsTo('POST', '/looks/plan').length, 2, 'Plan looks again runs the plan');
  });

  it('hooks: another hook is saved at once; the Undo of an AI hook asks first on an approved video', async () => {
    await openScript(1440, 900);
    await click('[data-hook="1"]');
    await wait('document.querySelector(".hooks .hk.on")?.dataset.hook === "1"');
    assert.deepEqual(callsTo('POST', '/hooks/choose').map((c) => c.body), [{ index: 1, versionId: 'ver_fixture01', text: 'Free mein assistant? Gemini ka naya Tasks' }]);
    assert.equal(await text('.hpanel .say'), 'Hook changed. The video is being made again.');
    await openScript(1440, 900, { approved: true, hookUndo: true });
    assert.equal(await evalJs('document.querySelector(".hpanel .pick [data-undo]").dataset.undo'), 'pck_hookpick0001');
    await click('.hpanel .pick [data-undo]');
    await wait('document.querySelector(".hpanel .confirm") !== null');
    assert.match(await text('.hpanel .confirm'), /Changing the hook needs a new OK/);
    assert.equal(callsTo('POST', '/ai-picks/').length, 0, 'nothing was sent before his answer');
    await click('[data-hk=cancel]');
    await wait('document.querySelector(".hpanel .confirm") === null');
    assert.equal(callsTo('POST', '/ai-picks/').length, 0);
    await click('.hpanel .pick [data-undo]');
    await wait('document.querySelector("[data-hk=confirm]") !== null');
    await click('[data-hk=confirm]');
    await wait('document.querySelector(".hpanel .say")?.textContent.startsWith("Hook put back.")');
    assert.deepEqual(callsTo('POST', '/ai-picks/').map((c) => c.search), ['?content=cnt_fix']);
    assert.match(await text('.hpanel .say'), /needs a new OK/);
    assert.equal(await evalJs('document.querySelector(".hooks .hk.on").dataset.hook'), '1');
  });

  it('Ask AI to change: it asks first, shows that it is writing, then the new script is drawn and its lines are planned', async () => {
    await openScript(1440, 900);
    await click('[data-chip="0"]');
    assert.equal(await evalJs('document.getElementById("ask-text").value'), 'Use simpler words.');
    await click('[data-act=ask]');
    await wait('document.querySelector("[data-ask=confirm]") !== null');
    assert.equal(callsTo('POST', '/regenerate').length, 0, 'asks first');
    assert.match(await text('.lpanel .confirm'), /Write a new script\?/);
    await click('[data-ask=confirm]');
    await wait('document.querySelector(".lpanel .say[role=status]")?.textContent.includes("Writing a new script...")');
    assert.deepEqual(callsTo('POST', '/regenerate').map((c) => c.body), [{ stage: 'script', instructions: 'Use simpler words.' }]);
    assert.equal(await evalJs('document.getElementById("ask-text").disabled'), true, 'no second ask while it writes');
    await wait('document.querySelector(".ln .tw")?.textContent.startsWith("New words for line 1.")', 25_000);
    await wait(PLANNED);
    assert.equal(callsTo('POST', '/looks/plan').length, 2, 'the new script got its looks planned once more');
    assert.equal(await evalJs('document.getElementById("ask-text").value'), '');
    assert.equal(await evalJs('document.getElementById("ask-text").disabled'), false);
    await cleanPage();
  });

  it('a look save refused with a 409: the plain message shows in the line, the lines are read again, nothing is retried', async () => {
    await openScript(1440, 900);
    fake.conflict = true;
    await click('[data-tag="s3"]');
    await wait('document.querySelector(".lmenu") !== null');
    await click('[data-pick="face"]');
    await wait('document.querySelector("[data-tag=s3]")?.closest(".ln").querySelector(".say.bad") !== null');
    assert.match(await text('[data-line=s3] .say.bad'), /^This line was changed in another window\./);
    assert.equal(callsTo('PUT', '/looks/s3').length, 1, 'no blind retry');
    await wait('document.querySelector("[data-tag=s3]")?.textContent.trim() === "AI clip"'); // the lines are read again after the message: the line shows what the other window set
    assert.deepEqual(errors, []);
  });

  it('no script yet: Write the script is a visible button that writes it; a failed script shows Try again', async () => {
    await openScript(1440, 900, { data: fake.noScript() }, 'document.querySelector(".sstate") !== null');
    assert.equal(await text('.sstate h2'), 'No script yet');
    assert.equal(await evalJs('document.querySelector("[data-act=write]").disabled'), false);
    await cleanPage();
    await click('[data-act=write]');
    await wait('document.querySelectorAll(".ln").length === 8', 25_000);
    assert.equal(callsTo('POST', '/regenerate').length, 1);
    await openScript(1440, 900, { data: { ...fake.noScript(), script: { state: 'failed', error: 'The AI did not answer in time.', jobId: null } } }, 'document.querySelector(".sstate") !== null');
    assert.equal(await text('.sstate h2'), 'The script could not be written');
    assert.equal(await text('.sstate .why'), 'The AI did not answer in time.');
    assert.equal(await evalJs('document.querySelector("[data-act=retry]").disabled'), false);
  });

  it('the pick with fewer checks says why it is the pick, a video with no face says so once, and the phone fits', async () => {
    const FACE_LESS = 'This video has no face, so a card shows this line.';
    fake.reset();
    const hooks = fake.data.hooks.map((h, i) => ({ ...h, chosen: i === 0, checksPassed: 2 + i, checksTotal: 4, overTime: i === 0, supported: i === 0, why: i === 0 ? undefined : 'no_answer' }));
    const lines = fake.data.lines.map((l) => ({ ...l, look: 'text', source: 'ai', reason: FACE_LESS, frame: { kind: 'card', text: l.narration } }));
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await openScript(width, height, { data: { hooks, lines, unplanned: 0, canWrite: width > 600 } }, 'document.querySelector(".lines-all") !== null');
      assert.equal(await text('.hk.on .mine'), 'Your script answers this one');
      assert.equal(await text('.hk.on .late'), 'Too long for the first 3 seconds');
      assert.equal(await text('.lines-all'), 'This video has no face, so a card shows every line.');
      assert.equal(await evalJs(`document.querySelector(".lines").textContent.includes(${JSON.stringify(FACE_LESS)})`), false);
      // on the phone nothing is changed: a plain link to look at Make; on the laptop Next is the one black button
      assert.equal(await evalJs('[...document.querySelectorAll("#view .btn.k, #view .btn.y")].filter((b) => !b.disabled && b.getClientRects().length && b.getBoundingClientRect().top < innerHeight).length'), width > 600 ? 1 : 0);
      if (width <= 600) assert.equal(await text('.shead .laptop'), 'Change this at the laptop');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true);
      await shoot(`polish-script-noface-${width}.png`, width, height);
    }
    await cleanPage();
  });

  it('a face script with nothing recorded: Next: Record is the black button and Make is the other way on', async () => {
    fake.reset();
    await openScript(1440, 900, { data: { madeAs: 'face', recordNext: true, canWrite: true } });
    assert.equal(await text('.shead a.btn.k'), 'Next: Record');
    assert.equal(await evalJs('document.querySelector(".shead a.btn.k").getAttribute("href")'), `#/record/${ID}`);
    assert.equal(await text('.shead [data-act=next]'), 'Other ways to make it');
    assert.equal(await evalJs('document.querySelectorAll(".shead .btn.k, .shead .btn.y").length'), 1);
    await shoot('polish-script-face-1440.png', 1440, 900);
    await cleanPage();
  });

  it('Next: Make opens the new Make screen for this id, in the same interface (no page load, no old interface)', async () => {
    await openScript(1440, 900);
    const search = await evalJs('location.search');
    navigations.length = 0;
    await click('[data-act=next]');
    await wait(`location.hash === ${JSON.stringify(`#/make/${ID}`)}`);
    assert.equal(await evalJs('location.search'), search, 'the query (the interface) stays the same');
    assert.ok(!navigations.some((u) => u.includes('ui=2')), `went to: ${navigations.join(' | ')}`);
  });
});
