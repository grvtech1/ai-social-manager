// App v5 P1A: the v5 Home in a real browser (src/media/cdp.js, headless Edge/Chrome) on a server with a throw-away data folder.
// Checks: no CSP violation or script error, the tabs, cards and closed looks of Videos at 1440 and 1280, no wrapped or overflowing
// button, Tab order, the preflight band hidden when /api/preflight fails, and the prompt starting a real script job.
// Screenshots (only when V5_SHOTS_DIR is set): videos-1440.png and videos-1280.png, full page. V5_SHOTS_DATA may point at a
// throw-away copy of a data folder (never the live one) so the shots show real numbers.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createContentItem } from '../src/content/store.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { timeText } from '../public/v5/core/clock.js';
import { seedPostVideo } from './v5-post-seed.mjs';


const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const DATA = process.env.V5_SHOTS_DATA ? path.resolve(process.env.V5_SHOTS_DATA) : null;
const skip = !locateBrowser() ? 'no browser installed' : false;

describe('v5 Home in the browser', { skip }, () => {
  let child;
  let browser;
  let send;
  let base;
  let postId = process.env.V5_SHOTS_POST ?? null; // with V5_SHOTS_DATA: the video the Post shots show
  let capId = null; // a second seeded video for the caption saves
  let coverId = null; // a third for the cover presses
  const errors = [];
  let held = null; // null = Fetch-paused requests get a 503; an array = they wait here until the test continues them

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 300)').catch(() => '')}`);
      await sleep(150);
    }
  };
  const READY = { '#/home': 'document.querySelectorAll(".dy").length === 7', '#/videos': 'document.querySelectorAll(".vtab").length === 5' };
  let opened = 0; // each opening is a fresh page (a changed fragment alone would keep the old one)
  const open = async (width, height, hash = '#/home') => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/?n=${opened += 1}${hash}` });
    await wait(`document.readyState === "complete" && ${READY[hash]} && !document.getElementById("view").hasAttribute("aria-busy")`);
    await sleep(400); // the preflight answer and the fonts
  };
  const press = async (key, code, vk, shift = false) => {
    const common = { key, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...common });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };

  before(async () => {
    let dataDir = DATA;
    if (!dataDir) {
      ensureDataDirs();
      dataDir = paths.data;
      const db = openDatabase(path.join(dataDir, 'app.db'));
      for (const [title, state] of [['First idea for a video', 'idea'], ['A script that is ready', 'scripted'], ['A video to check', 'rendered'], ['Approved and ready', 'approved'], ['Already posted video', 'published']]) {
        createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', state });
      }
      postId = await seedPostVideo(db);
      capId = await seedPostVideo(db); // the caption saves take its OK away, so they get their own video
      coverId = await seedPostVideo(db); // and the cover presses theirs (a saved caption leaves capId with no render, so no covers)
      db.close();
    }
    const port = 23000 + Math.floor(Math.random() * 400) * 2;
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_OFFLINE: '1', ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
    });
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
      await sleep(300);
    }
    const key = fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim();
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    cdp.on('Fetch.requestPaused', (p) => {
      if (held) { held.push(p); return; } // a test holds these requests and lets them go itself
      send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"ok":false,"data":null,"error":{"code":"down","message":"down"}}').toString('base64') }).catch(() => {});
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
    await send('Network.setCookie', { name: SESSION_COOKIE, value: key, url: base, httpOnly: true, sameSite: 'Strict' });
    await send('Network.setCookie', { name: 'ui', value: '3', url: base, httpOnly: true, sameSite: 'Strict' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    child?.kill();
    await sleep(800);
  });

  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    it(`Videos at ${width}: the v5 shell, no CSP violation or error, tabs, videos and looks in rows, no wrapped button`, async () => {
      await open(width, height, '#/videos');
      assert.equal(await evalJs('document.querySelector("link[href$=\'/v5/css/home.css\']") !== null'), true, 'the v5 shell');
      assert.equal(await evalJs('document.querySelector("link[href*=\'/v2/css\']")'), null, 'no v2 CSS');
      assert.deepEqual(await evalJs('window.__csp'), []);
      assert.deepEqual(errors, []);
      assert.match(await evalJs('document.querySelector("h1").textContent'), /^(My videos|\d+ videos? needs? you|\d+ posts? did not go out) \d+ videos?$/);
      assert.equal(await evalJs('document.querySelector(".looks-more").open'), false, 'the looks are closed');
      await evalJs('document.querySelector(".looks-more summary").click()');
      assert.equal(await evalJs('document.querySelectorAll(".lk").length'), 6);
      assert.equal(await evalJs('new Set([...document.querySelectorAll(".lk")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 1, 'looks in one row');
      assert.equal(await evalJs('new Set([...document.querySelectorAll(".vtab")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 1, 'tabs in one row');
      assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      const overflow = await evalJs('[...document.querySelectorAll("button, .chip, .tag, .kbd")].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getClientRects().length > 1)).map((e) => e.textContent.trim())');
      assert.deepEqual(overflow, [], 'no wrapped or cut button, chip or tag');
      const lookImgs = await evalJs('Promise.all(["face","d3a","scr","riso","clip"].map((n) => fetch("/v5/looks/" + n + ".jpg").then((r) => r.status)))');
      assert.deepEqual(lookImgs, [200, 200, 200, 200, 200]);
      const counts = await evalJs('[...document.querySelectorAll(".vtab .n")].map((e) => Number(e.textContent)).reduce((a, b) => a + b, 0)');
      assert.equal(await evalJs('document.querySelector("h1.sec + .vtabs") ? Number(document.querySelector("h1.sec span").textContent.match(/\\d+/)[0]) : -1'), counts, 'the tab counts add up to the total');
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const full = await evalJs('document.documentElement.scrollHeight');
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
        fs.writeFileSync(path.join(SHOTS, `videos-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    });
  }

  it('Videos at 390 (phone): no sideways scroll, nothing past the edge, no overlap, one video and 2 looks per row', async () => {
    await open(390, 844, '#/videos');
    await evalJs('document.querySelector("[data-tab=drafts]").click()');
    await evalJs('document.querySelector(".looks-more summary").click()');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true, `no sideways scroll (page is ${await evalJs('document.documentElement.scrollWidth')} px)`);
    const past = await evalJs('[...document.querySelectorAll(".top *, .looks-more *, #videos-slot *")].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > 390.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.className + ":" + e.textContent.trim().slice(0, 20))');
    assert.deepEqual(past, [], 'nothing in the top bar, looks or videos sticks out of the screen');
    const clipped = await evalJs('[...document.querySelectorAll(".lk .tag, .vc .chip, .top .chip")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim())');
    assert.deepEqual(clipped, [], 'no chip is cut');
    assert.equal(await evalJs('getComputedStyle(document.querySelector(".kbd")).display'), 'none', 'the Ctrl K hint is hidden');
    const box = () => evalJs('(() => { const b = document.querySelector(".search").getBoundingClientRect(); return [b.left, b.width, b.height]; })()');
    assert.deepEqual((await box()).slice(1), [44, 44], 'the search is a button');
    await evalJs('document.getElementById("search").focus()');
    const [left, wide] = await box();
    assert.ok(left >= 0 && wide > 300, 'and wide enough to type in once it is used');
    // Used, or left with text in it, it never lies over anything in the bar (the setup chip most of all).
    const free = `(() => { const s = document.querySelector(".search").getBoundingClientRect(); return [...document.querySelectorAll(".brand, .nav a, .setup-link")].every((e) => { const b = e.getBoundingClientRect(); return b.width === 0 || b.bottom <= s.top + 0.5 || b.top >= s.bottom - 0.5 || b.right <= s.left + 0.5 || b.left >= s.right - 0.5; }); })()`;
    assert.equal(await evalJs(free), true, 'nothing under the search while it is used');
    await evalJs('(() => { const s = document.getElementById("search"); s.value = "a"; s.blur(); })()');
    assert.equal(await evalJs(free), true, 'nor when it holds text');
    await evalJs('document.getElementById("search").value = ""');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".vc")].map((e) => Math.round(e.getBoundingClientRect().left))).size'), 1, 'one video per row');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".lk")].map((e) => Math.round(e.getBoundingClientRect().left))).size'), 2, '2 looks per row');
    assert.equal(await evalJs('(() => { const t = document.querySelector(".txtcard > span"); const g = document.querySelector(".txtcard .tag"); if (!t || !g) return true; const a = t.getBoundingClientRect(); const b = g.getBoundingClientRect(); return a.bottom <= b.top + 0.5; })()'), true, 'the sample text sits above its chip');
    assert.deepEqual(errors, []);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      const full = await evalJs('document.documentElement.scrollHeight');
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height: Math.max(844, full), scale: 1 } });
      fs.writeFileSync(path.join(SHOTS, 'videos-390.png'), Buffer.from(shot.data, 'base64'));
    }
  });

  // The brand's grid column shrinks to what the right side leaves, but its words do not: at 390 px with the Settings link and the needs chip the words "AI PopUp" ran
  // 37 px under "See results" while every box looked fine. So the words are measured with a range, not the brand's box.
  it('widths 320 to 1100 with the needs chip: the brand words, the five places (15 wait on Carousel) and the chip never overlap, and nothing sticks out of the screen', async () => {
    const MEASURE = `(() => {
      const box = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
      const words = document.createRange();
      words.selectNodeContents(document.querySelector('.top .brand').lastChild);
      const of = (name, sel) => [name, box(document.querySelector(sel).getBoundingClientRect())];
      const parts = Object.fromEntries([['brand words', box(words.getBoundingClientRect())], of('mark', '.top .mark'), of('Home', '.top .home-link'), of('Videos', '.top .videos-link'), of('Carousel', '.top .pictures-link'), of('Results', '.top .results-link'), of('Settings', '.top .settings-link'), of('chip', '.top .chip.needs'), of('search', '.top .search')]);
      return JSON.stringify({ parts, sideways: document.documentElement.scrollWidth, cut: [...document.querySelectorAll('.top .nav a')].filter((a) => { const r = a.getBoundingClientRect(); const w = document.createRange(); w.selectNodeContents(a); const t = w.getBoundingClientRect(); const slant = parseFloat(getComputedStyle(a).clipPath.match(/polygon\\(([\\d.]+)px/)?.[1] ?? 0) * (1 - (t.top - r.top) / r.height); return t.left < r.left + slant - 0.3 || t.right > r.right - slant + 0.3; }).map((a) => a.textContent), chips: document.querySelectorAll('.top .chip.needs').length });
    })()`;
    for (const width of [320, 360, 375, 376, 390, 414, 430, 450, 500, 640, 700, 860, 861, 1000, 1080, 1100]) {
      await open(width, 800);
      // release 11: a test machine has only a technician's setup lines, which are no chip: the bar's own chip for two of his own is put in,
      // and the bar is measured in the same turn (the setup check can answer at any time and would take the made-up chip away).
      const got = JSON.parse(await evalJs(`import('/v5/ui/top-bar.js').then((m) => { const t = document.createElement('template'); t.innerHTML = String(m.topBarView({ needs: 2 }));
        document.querySelector('.top .setup-link').replaceChildren(...t.content.querySelector('.setup-link').childNodes);
        document.querySelector('#pics-n').innerHTML = '<b class="n">15</b>'; return ${MEASURE}; })`));
      assert.equal(got.chips, 1, `${width}: the needs chip is on the page (the widest case)`);
      assert.deepEqual(got.cut, [], `${width}: the slanted edge of a tab cuts no word`);
      const names = Object.keys(got.parts);
      const hits = [];
      for (let i = 0; i < names.length; i += 1) {
        for (let j = i + 1; j < names.length; j += 1) {
          const a = got.parts[names[i]];
          const b = got.parts[names[j]];
          if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) hits.push(`${names[i]} on ${names[j]}`);
        }
      }
      assert.deepEqual(hits, [], `${width}: nothing in the top bar sits on anything else`);
      assert.deepEqual(names.filter((n) => got.parts[n].r > width + 0.5 || got.parts[n].l < -0.5), [], `${width}: nothing sticks out of the screen`);
      assert.ok(got.sideways <= width, `${width}: no sideways scroll (page is ${got.sideways} px)`);
    }
    assert.deepEqual(errors, []);
  });

  it('Tab order: skip link, the five places, (needs chip), search, the topic box, the way to the stories, the way for what he filmed, (Safety), Stop, (setup chip), then the card', async () => {
    await open(1440, 900);
    const seen = [];
    for (let i = 0; i < 19; i += 1) {
      await press('Tab', 'Tab', 9);
      seen.push(await evalJs('(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return (e.id || e.dataset.focus?.split(":")[0] || e.dataset.posting || e.className || e.tagName) + (r.width > 0 && r.height > 0 ? "" : " (hidden)"); })()'));
    }
    const order = seen.filter((s) => !['chip warn needs', 'safety', 'tlink brief-link'].includes(s) && !s.startsWith('band-chip')); // the brief's link is there only on a day with a brief
    // Polish round (27 Dec): the three paper labels under the bar (Ideas, Calendar, Your files: plain links, 'A') come next.
    assert.deepEqual(order.slice(0, 17), ['skip', 'home-link', 'videos-link', 'pictures-link', 'results-link', 'settings-link', 'search', 'A', 'A', 'A', 'topic', 'btn k', 'stories', 'filmed', 'stop', 'main', 'later'], seen.join(' > '));
    assert.ok(!seen.some((s) => s.endsWith('(hidden)')), seen.join(' > '));
  });

  it('the preflight band is hidden when /api/preflight fails', async () => {
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/preflight*' }] });
    try {
      await open(1440, 900);
      assert.equal(await evalJs('document.getElementById("preflight")'), null);
      assert.equal(await evalJs('document.querySelector(".chip.needs")'), null);
      assert.equal(await evalJs('document.querySelector("#now-h") !== null'), true, 'the page still works');
    } finally {
      await send('Fetch.disable');
    }
  });

  it('the prompt: a short topic is refused in words; a good one starts a real script (POST /api/topics, then /produce)', async () => {
    await open(1440, 900);
    await evalJs('document.getElementById("topic").focus()');
    await press('Enter', 'Enter', 13);
    await wait('document.querySelector(".say.bad")?.textContent === "Write a topic of 5 to 120 characters."');
    const title = `Browser test topic ${Date.now()}`;
    await send('Input.insertText', { text: title });
    await press('Enter', 'Enter', 13);
    await wait(`document.querySelector(".say")?.textContent.startsWith('Writing the script for "${title}"')`);
    assert.equal(await evalJs('document.getElementById("topic").value'), '');
    await wait(`document.querySelector("#work-slot").textContent.includes(${JSON.stringify(title)})`); // its script job is what the app works on
    await evalJs('location.hash = "#/videos?tab=drafts"');
    await wait(`document.querySelector(".vgrid.drafts")?.textContent.includes(${JSON.stringify(title)})`);
    const item = await evalJs(`fetch("/api/content").then((r) => r.json()).then((j) => j.data.find((i) => i.title === ${JSON.stringify(title)}) ?? null)`);
    assert.ok(item, 'a content item was made');
    assert.deepEqual(errors, []);
  });

  it('the top-bar search, typed on Home, moves nothing; Enter with nothing found shows Videos filtered by title; the box keeps the focus', async () => {
    await open(1440, 900);
    await evalJs('document.getElementById("search").focus()');
    await send('Input.insertText', { text: 'zzz-no-such-video' });
    await wait('document.querySelector("#find-note").textContent.includes("Nothing called")');
    assert.equal(await evalJs('location.hash.startsWith("#/videos")'), false, 'typing moves nothing');
    await press('Enter', 'Enter', 13);
    await wait('location.hash === "#/videos" && document.querySelector(".board-state")?.textContent.includes("No video matches")');
    assert.equal(await evalJs('document.activeElement.id'), 'search');
    assert.equal(await evalJs('document.getElementById("search").value'), 'zzz-no-such-video', 'his words are still there');
    await evalJs('(() => { const s = document.getElementById("search"); s.value = ""; s.dispatchEvent(new Event("input")); })()');
    await wait('document.querySelectorAll(".vtab").length === 5');
  });

  it('My videos: a tab goes in the address and comes back; the way back from a card shows the same tab; the focus stays on the tab', async () => {
    await open(1440, 900, '#/videos');
    assert.equal(await evalJs('document.querySelector(".vtab[aria-pressed=true]").dataset.tab'), 'needs', 'a video to check: it opens on Needs you');
    await evalJs('document.querySelector("[data-tab=drafts]").focus()');
    await evalJs('document.activeElement.click()');
    await wait('location.hash === "#/videos?tab=drafts" && document.querySelector(".vgrid.drafts") !== null');
    assert.equal(await evalJs('document.activeElement.dataset.tab'), 'drafts', 'the redraw keeps the focus on the tab');
    // The menu link goes to the plain address: the screen follows it, though the router has nothing new to open.
    await evalJs('document.querySelector(".top a[href=\'#/videos\']").click()');
    await wait('location.hash === "#/videos" && document.querySelector(".vgrid.needs") !== null');
    await evalJs('document.querySelector("[data-tab=drafts]").click()');
    await wait('document.querySelector(".vgrid.drafts") !== null');
    await evalJs('document.querySelector(".vgrid.drafts a.vl").click()');
    await wait('!location.hash.startsWith("#/videos") && document.querySelector(".videos-page") === null');
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector(".vgrid.drafts") !== null');
    await evalJs('location.hash = "#/home"');
    await wait('document.querySelector(".videos-page") === null');
    await evalJs('location.hash = "#/videos"');
    await wait('document.querySelector(".vgrid.needs") !== null');
    assert.deepEqual(errors, []);
  });

  // ---- v5 Post (PR 2): #/post/<id> ----
  const openPost = async (width, height, id = postId) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${base}/#/post/${id}` });
    await wait('document.readyState === "complete" && document.querySelector(".phead h2") !== null && !document.getElementById("view").hasAttribute("aria-busy")');
    await sleep(400);
  };
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const full = await evalJs('document.documentElement.scrollHeight');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  const seeded = () => !DATA; // the checks of exact words need the seeded video, not a copy of real data
  /** Holds every request matching `urlPattern` (Fetch domain) until release(); returns the list they wait in. */
  const hold = async (urlPattern) => {
    held = [];
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    return held;
  };
  const release = async () => {
    const waiting = held ?? [];
    held = null;
    for (const p of waiting) await send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    await send('Fetch.disable');
  };
  /** Answers every held request with this status and error (the server never sees them) and stops holding. */
  const answerWith = async (status, error) => {
    const waiting = held ?? [];
    held = null;
    const body = Buffer.from(JSON.stringify({ ok: false, data: null, error })).toString('base64');
    for (const p of waiting) await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body }).catch(() => {});
    await send('Fetch.disable');
  };
  const answerDown = () => answerWith(503, { code: 'down', message: 'down' });
  const waitHeld = async (list, n = 1, ms = 10_000) => {
    const end = Date.now() + ms;
    while (list.length < n) {
      if (Date.now() > end) throw new Error(`Timed out waiting for ${n} held request(s), have ${list.length}`);
      await sleep(50);
    }
  };

  it('Post at 1440: top row and stage track, the preview beside the four folded decisions, the sentence beside the one main button, why Facebook is not offered, covers with AI PICK', async () => {
    assert.ok(postId, 'a video to post');
    await openPost(1440, 900);
    assert.deepEqual(await evalJs('window.__csp'), []);
    assert.deepEqual(errors, []);
    assert.equal(await evalJs('document.querySelector(".back").getAttribute("href")'), '#/videos');
    assert.deepEqual(await evalJs('[...document.querySelectorAll(".steps .st")].map((e) => e.textContent.trim())'), ['Script', 'Make or Record', 'Edit', 'Check', '5Post']);
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".pgrid > *")].map((e) => Math.round(e.getBoundingClientRect().top))).size'), 1, 'the preview beside the decisions');
    assert.deepEqual(await evalJs('[...document.querySelectorAll(".pr-row [data-plan]")].map((b) => b.dataset.plan + ":" + b.getAttribute("aria-expanded"))'), ['where:false', 'when:false', 'cover:false', 'caption:false'], 'nothing needs him: all folded');
    assert.equal(await evalJs('document.querySelectorAll(".btn.k").length'), 1, 'one main button');
    assert.equal(await evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
    const overflow = await evalJs('[...document.querySelectorAll(".post-page button, .post-page .chip")].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getClientRects().length > 1)).map((e) => e.textContent.trim())');
    assert.deepEqual(overflow, [], 'no wrapped or cut button');
    if (seeded()) {
      assert.equal(await evalJs('document.querySelector(".vt").textContent'), await evalJs(`fetch("/api/content/${postId}").then((r) => r.json()).then((j) => j.data.item.title)`), 'the title the server has (a version sets it from its topic)');
      assert.match(await evalJs('document.getElementById("post-line").textContent'), /^Goes to Instagram and YouTube (today|tomorrow|on (Mon|Tue|Wed|Thu|Fri|Sat|Sun)[^,]*), \d{1,2}:\d\d [ap]m\.$/);
      assert.equal(await evalJs('document.getElementById("post-go").textContent'), 'Schedule');
      assert.equal(await evalJs('document.getElementById("post-go").disabled'), false);
      assert.equal(await evalJs('document.querySelector("[data-pf=facebook]")'), null, 'a platform that is not connected has no switch');
      assert.match(await evalJs('document.querySelector(".phead .p-off").textContent'), /Facebook is not connected/);
      assert.equal(await evalJs('document.querySelectorAll(".cv").length'), 2);
      assert.equal(await evalJs('document.querySelectorAll(".cv.on").length'), 1);
      assert.match(await evalJs('document.querySelector("#p-cover .pick")?.textContent ?? ""'), /AI pick.*The AI picked this cover/);
      assert.equal(await evalJs('document.querySelector("#cap-text").getAttribute("lang")'), 'hi-Latn');
    }
    await evalJs('document.querySelector("[data-plan=where]").click()'); // the switches are in the opened decision
    // The knob is a ::after of the track: it must really be drawn (content set, size, colour, side), not only named in the CSS.
    const knob = (sel) => evalJs(`(() => { const t = document.querySelector(${JSON.stringify(sel)} + " .trk"); if (!t) return null; const k = getComputedStyle(t, "::after"); const tr = getComputedStyle(t);
      return { content: k.content, w: parseFloat(k.width), h: parseFloat(k.height), bg: k.backgroundColor, left: k.left, right: k.right, track: tr.backgroundColor, trackW: parseFloat(tr.width) }; })()`);
    // Only platforms that can be chosen have a switch, so one is turned off to look at both looks of it.
    await evalJs('document.querySelector("[data-pf=youtube]").click()');
    await sleep(300);
    const on = await knob('.tg.on');
    assert.ok(on, 'an On switch is shown');
    assert.ok(on.content !== 'none' && on.content !== 'normal', `the On knob is drawn (content is ${on.content})`);
    assert.ok(on.w > 0 && on.h > 0, 'the On knob has a size');
    assert.equal(on.bg, 'rgb(247, 223, 46)', 'the On knob is yellow');
    assert.equal(on.track, 'rgb(22, 20, 15)', 'the On track is ink, not the knob colour');
    assert.ok(on.right === '3px' && on.left !== '3px', `the On knob sits on the right (left ${on.left}, right ${on.right})`);
    const off = await knob('.tg:not(.on)');
    assert.ok(off, 'an Off switch is shown');
    assert.ok(off.content !== 'none' && off.content !== 'normal', `the Off knob is drawn (content is ${off.content})`);
    assert.ok(off.w > 0 && off.h > 0, 'the Off knob has a size');
    assert.equal(off.bg, 'rgb(255, 255, 255)', 'the Off knob is white');
    assert.notEqual(off.bg, off.track, 'the Off knob differs from its track');
    assert.ok(off.left === '3px' && off.right !== '3px', `the Off knob sits on the left (left ${off.left}, right ${off.right})`);
    await evalJs('document.querySelector("[data-pf=youtube]").click()');
    await shoot('post-1440.png', 1440, 900);
  });

  it('Post at 390 (phone): no sideways scroll, nothing past the edge, one column', async () => {
    await openPost(390, 844);
    assert.equal(await evalJs('document.documentElement.scrollWidth <= 390'), true, `no sideways scroll (page is ${await evalJs('document.documentElement.scrollWidth')} px)`);
    const past = await evalJs('[...document.querySelectorAll(".post-page *")].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > 390.5 || e.getBoundingClientRect().left < -0.5)).map((e) => e.className + ":" + e.textContent.trim().slice(0, 20))');
    assert.deepEqual(past, [], 'nothing on the Post screen sticks out of the screen');
    assert.equal(await evalJs('new Set([...document.querySelectorAll(".pplan > .box")].map((e) => Math.round(e.getBoundingClientRect().left))).size'), 1, 'one column');
    const cut = await evalJs('[...document.querySelectorAll(".post-page .tg, .post-page .chip, .seg button, .wn b")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim())');
    assert.deepEqual(cut, [], 'no switch, chip or tab is cut');
    assert.deepEqual(errors, []);
    await shoot('post-390.png', 390, 844);
  });

  it('Post: leaving for Home while the video still loads leaves Home alone (no late drawing, no error)', { skip: DATA ? 'shots only' : false }, async () => {
    await open(1440, 900);
    const list = await hold(`*/api/content/${postId}`);
    try {
      await evalJs(`location.hash = "#/post/${postId}"`);
      await waitHeld(list);
      await evalJs('location.hash = "#/home"');
      await wait('document.querySelectorAll(".dy").length === 7 && !document.getElementById("view").hasAttribute("aria-busy")');
    } finally {
      await release();
    }
    await sleep(800); // the Post answer arrives now
    assert.equal(await evalJs('document.querySelectorAll(".dy").length'), 7, 'Home is still shown');
    assert.equal(await evalJs('document.querySelector(".post-page")'), null, 'no Post screen');
    assert.doesNotMatch(await evalJs('document.getElementById("view").textContent'), /Could not open this video/);
    assert.deepEqual(errors, []);
  });

  it('Post: editing a caption warns "Changing the caption needs a new OK" before anything is saved', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900);
    const before = await evalJs(`fetch("/api/content/${postId}").then((r) => r.json()).then((j) => j.data.versions.length)`);
    await typeCaption(' Naya.');
    await wait('document.querySelector("[data-cap=save]").disabled === false');
    await evalJs('document.querySelector("[data-cap=save]").click()');
    await wait('document.querySelector("#p-cap .confirm")?.textContent.includes("Changing the caption needs a new OK")');
    assert.equal(await evalJs('document.activeElement.dataset.hold'), 'cap', 'focus moves to the question itself, so a second Enter saves nothing');
    await evalJs('document.querySelector("[data-cap=cancel]").click()');
    await wait('!document.querySelector("#p-cap .confirm")');
    assert.equal(await evalJs(`fetch("/api/content/${postId}").then((r) => r.json()).then((j) => j.data.versions.length)`), before, 'nothing was saved');
    assert.doesNotMatch(await evalJs('document.getElementById("cap-text").value'), /Naya\.$/, 'the old caption is back');
  });

  it('Post: an unsaved caption edit turns the main button off ("Save or cancel the caption first"); Cancel brings the saved words back', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900);
    const saved = await evalJs('document.getElementById("cap-text").value');
    await typeCaption(' Naya.');
    await wait('document.getElementById("post-go").disabled === true');
    assert.equal(await evalJs('document.getElementById("post-why")?.textContent'), 'Save or cancel the caption first.');
    assert.equal(await evalJs('document.activeElement.id'), 'cap-text', 'typing keeps the focus in the caption');
    await evalJs('document.querySelector("#p-cap .ft [data-cap=cancel]").click()');
    await wait('document.getElementById("post-go").disabled === false');
    assert.equal(await evalJs('document.getElementById("cap-text").value'), saved, 'the saved caption is back');
    assert.equal(await evalJs('document.getElementById("post-why")'), null);
    assert.deepEqual(errors, []);
  });

  it('Post: after the shown slot passes, the main button offers the next free slot and says so (nothing is sent)', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900);
    const today = new Date().toISOString().slice(0, 10);
    await evalJs('(() => { const real = Date.now.bind(Date); Date.now = () => real() + 3 * 86_400_000; })()'); // 3 days later
    try {
      const list = await hold('*/api/content/*/publish');
      // a double press: both taps in one turn of the page, each on the button as it is drawn then
      await evalJs('(() => { const tap = () => document.getElementById("post-go").click(); tap(); tap(); })()');
      await wait('document.getElementById("post-done").textContent.startsWith("That time has passed. The next free slot is ")');
      assert.match(await evalJs('document.getElementById("post-done").textContent'), /Press the button again to confirm\.$/);
      assert.equal(await evalJs('document.getElementById("post-go").disabled'), false, 'he can press again to confirm');
      await new Promise((r) => setTimeout(r, WAIT_MS + 100)); // he reads the new time, then presses
      assert.equal(list.length, 0, 'a double press sends nothing: the new time is unread at the second tap');
      await evalJs('document.getElementById("post-go").click()');
      await waitHeld(list);
      const body = JSON.parse(list[0].request.postData);
      assert.ok((Date.parse(body.date) - Date.parse(today)) / 86_400_000 >= 2, `the second press sends the new slot (${body.date}, today is ${today})`);
      await answerDown(); // the server never sees it: no post is made
      await wait('document.getElementById("post-done").textContent.startsWith("Could not post")');
    } finally {
      if (held) await answerDown();
      await open(1440, 900); // a fresh page: the real clock and a fresh Post screen for the next test
    }
    assert.deepEqual(errors, []);
  });

  it('Post: the AI PICK Undo warns first, then goes back to no chosen cover (the AI pick Undo, or clearCover when there is no pick)', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900);
    // With the P1B backend the cover's AI pick has its own id (pck_...), so the Undo carries that id; without a pick it is "cover".
    await wait('document.querySelector("#p-cover [data-undo]") !== null');
    await evalJs('document.querySelector("#p-cover [data-undo]").click()');
    await wait('document.querySelector("#p-cover .confirm")?.textContent.includes("Changing the cover needs a new OK")');
    await evalJs('document.querySelector("[data-cv=confirm]").click()');
    await wait('!document.querySelector("#p-cover .pick") && document.querySelectorAll(".cv.on").length === 0');
    const rid = await evalJs(`fetch("/api/content/${postId}").then((r) => r.json()).then((j) => j.data.render.id)`);
    assert.equal(await evalJs(`fetch("/api/renders/${rid}/covers").then((r) => r.json()).then((j) => j.data.chosen)`), null);
    assert.deepEqual(errors, []);
  });

  it('Post: while a publish is being sent, Save and Cancel stay off and a caption press is refused', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900);
    const list = await hold(`*/api/content/${postId}/publish`);
    try {
      await evalJs('document.getElementById("post-go").click()');
      await waitHeld(list);
      await typeCaption(' Beech mein.');
      await sleep(150);
      assert.equal(await evalJs('document.querySelector("[data-cap=save]").disabled'), true, 'Save is off while posting');
      assert.equal(await evalJs('document.querySelector("#p-cap .ft [data-cap=cancel]").disabled'), true, 'Cancel is off while posting');
      await evalJs('(() => { const b = document.querySelector("[data-cap=save]"); b.disabled = false; b.click(); })()');
      await sleep(300);
      assert.equal(await evalJs('document.querySelector("#p-cap .confirm")'), null, 'the press is refused (no save, no question)');
      await answerDown(); // the post never reaches the server
    } finally {
      if (held) await release();
    }
    await wait('document.getElementById("post-done").textContent.startsWith("Could not post")');
    assert.equal(await evalJs('document.querySelector("[data-cap=save]").disabled'), false, 'Save is back once the publish is over');
    await evalJs('document.querySelector("#p-cap .ft [data-cap=cancel]").click()');
    await wait('document.getElementById("post-go").disabled === false');
    assert.deepEqual(errors, []);
  });

  it('Post: the main button schedules Instagram + YouTube and says what happened in a green chip', { skip: DATA ? 'shots only' : false }, async () => {
    await open(1440, 900); // a fresh page: nothing left over from the tests before
    await openPost(1440, 900);
    const line = await evalJs('document.getElementById("post-line").textContent');
    const approvalId = await evalJs(`fetch("/api/content/${postId}").then((r) => r.json()).then((j) => j.data.approvals.find((a) => a.decision === "approved" && !a.revoked_at)?.id ?? null)`);
    const list = await hold(`*/api/content/${postId}/publish`);
    let body;
    try {
      await evalJs('document.getElementById("post-go").click()');
      await waitHeld(list);
      body = JSON.parse(list[0].request.postData);
    } finally {
      await release();
    }
    assert.deepEqual(body.platforms, ['instagram', 'youtube'], 'the platforms that are On');
    assert.match(body.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(line.endsWith(`, ${timeText(body.time)}.`), `the time in the sentence: ${line} / ${body.time}`);
    assert.ok(approvalId, 'the seeded video has an OK');
    assert.equal(body.expectedApprovalId, approvalId, 'the OK this screen saw');
    await wait('document.querySelector("#post-done.chip.ok")?.textContent.startsWith("Scheduled for Instagram and YouTube · ")');
    assert.ok((await evalJs('document.querySelector("#post-done").textContent')).endsWith(` ${timeText(body.time)}`), 'the chip names the same time as the sentence');
    const posts = await evalJs(`fetch("/api/posts").then((r) => r.json()).then((j) => j.data.filter((p) => p.content_id === ${JSON.stringify(postId)}).map((p) => p.platform + ":" + p.state).sort())`);
    assert.deepEqual(posts, ['instagram:scheduled', 'youtube:scheduled']);
    assert.match(await evalJs('document.querySelector(".phead h2").textContent'), /^Goes out /);
    assert.equal(await evalJs('document.querySelector("#p-where").hidden'), true, 'no platform is left to choose');
    assert.deepEqual(errors, []);
  });

  // ---- caption saves (their own video: a save takes the OK away) ----
  const versionsOf = (id) => evalJs(`fetch("/api/content/${id}").then((r) => r.json()).then((j) => j.data.versions.length)`);
  const typeCaption = async (text) => {
    await evalJs('document.querySelector("[data-plan=caption][aria-expanded=false]")?.click()'); // folded: a folded box takes no typing
    await evalJs('document.getElementById("cap-text").focus()');
    await send('Input.insertText', { text });
  };

  it('Post: typing while a caption saves keeps Save off; the save makes a new version and Save greys out', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900, capId);
    const before = await versionsOf(capId);
    await typeCaption(' Pehla.');
    await wait('document.querySelector("[data-cap=save]").disabled === false');
    await evalJs('document.querySelector("[data-cap=save]").click()');
    await wait('Boolean(document.querySelector("[data-cap=confirm]"))');
    const list = await hold(`*/api/content/${capId}/package`);
    try {
      await evalJs('document.querySelector("[data-cap=confirm]").click()');
      await waitHeld(list);
      assert.equal(await evalJs('document.getElementById("cap-text").readOnly && document.getElementById("cap-tags").readOnly'), true, 'the fields are read-only while saving');
      await typeCaption(' Doosra.');
      assert.doesNotMatch(await evalJs('document.getElementById("cap-text").value'), /Doosra/, 'nothing can be typed (it would be lost on the reload)');
      assert.equal(await evalJs('document.querySelector("[data-cap=save]").disabled'), true, 'Save stays off while saving');
      await evalJs('(() => { const b = document.querySelector("[data-cap=save]"); b.disabled = false; b.click(); })()');
      await sleep(300);
      assert.equal(list.length, 1, 'a second press while saving sends nothing');
      assert.equal(await evalJs('document.querySelector("#p-cap .confirm")'), null, 'and asks nothing');
    } finally {
      await release();
    }
    await wait('document.querySelector("#p-cap .say")?.textContent === "Caption saved as a new version. Approve the video again before it posts."');
    assert.equal(await versionsOf(capId), before + 1, 'one new version');
    assert.equal(await evalJs('document.querySelector("[data-cap=save]").disabled'), true, 'Save greys out: nothing left to save');
    const shown = await evalJs('document.getElementById("cap-text").value');
    assert.match(shown, /Pehla\./, 'the saved words are shown');
    assert.doesNotMatch(shown, /Doosra/, 'words typed during the save were not saved');
    assert.equal(await evalJs('document.getElementById("cap-text").readOnly'), false, 'editable again after the save');
    assert.equal(await evalJs('document.getElementById("post-go")'), null, 'the new version has no OK yet, so there is no post button');
    assert.deepEqual(errors, []);
  });

  /** Presses Save, and "yes" when the video still has an OK (the first save of a test run alone). */
  const pressSave = async () => {
    await wait('document.querySelector("[data-cap=save]").disabled === false');
    await evalJs('document.querySelector("[data-cap=save]").click()');
    await sleep(200);
    await evalJs('document.querySelector("[data-cap=confirm]")?.click()');
  };

  it('Post: a caption that saved but whose page refresh failed says so (not "could not save")', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900, capId);
    const before = await versionsOf(capId);
    await typeCaption(' Teesra.');
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/content/${capId}` }] }); // the reload after the save gets a 503
    try {
      await pressSave();
      await wait('document.querySelector("#p-cap .say")?.textContent.length > 0');
      assert.equal(await evalJs('document.querySelector("#p-cap .say").textContent'), 'Saved, but the page could not refresh. Reload to see it.');
    } finally {
      await send('Fetch.disable');
    }
    assert.equal(await versionsOf(capId), before + 1, 'the save did happen');
    assert.equal(await evalJs('document.querySelector("[data-cap=save]").disabled'), true, 'nothing left to save: no second version by accident');
    assert.equal(await evalJs('document.getElementById("post-go")'), null, 'the new version has no OK yet, so there is no post button');
    assert.deepEqual(errors, []);
  });

  it('Post: a caption saved from a copy that changed meanwhile is refused: "This video changed since you opened it..."', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900, capId);
    // Another tab saves a new version after this screen loaded (the page's own API transport, with its CSRF token).
    await evalJs(`import("/v2/core/dom.js").then(async ({ api }) => {
      const d = await api("GET", "/api/content/${capId}");
      const p = d.version.package;
      await api("PUT", "/api/content/${capId}/package", { package: { ...p, platforms: { ...p.platforms, instagram: { ...p.platforms.instagram, caption: "Kahin aur se badla" } } }, note: "test" });
      return true;
    })`);
    const before = await versionsOf(capId);
    await typeCaption(' Purani copy se.');
    await pressSave();
    await wait('document.querySelector("#p-cap .say")?.textContent.length > 0');
    assert.equal(await evalJs('document.querySelector("#p-cap .say").textContent'), 'This video changed since you opened it. Reload to see the latest caption.');
    assert.equal(await versionsOf(capId), before, 'the old copy did not overwrite the newer caption');
    assert.deepEqual(errors, []);
  });

  it('Post: another 409 (a post is uploading) shows the server\'s own reason, not "changed since you opened it"', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900, capId);
    await typeCaption(' Upload ke beech.');
    const list = await hold(`*/api/content/${capId}/package`);
    try {
      await pressSave();
      await waitHeld(list);
      await answerWith(409, { code: 'conflict', message: 'Cannot edit while a youtube post is uploading' });
    } finally {
      if (held) await release();
    }
    await wait('document.querySelector("#p-cap .say")?.textContent.length > 0');
    assert.equal(await evalJs('document.querySelector("#p-cap .say").textContent'), 'Could not save the caption: Cannot edit while a youtube post is uploading');
    assert.deepEqual(errors, []);
  });

  it('Post: a second cover press while the first is being saved is ignored (one request, no answers out of order)', { skip: DATA ? 'shots only' : false }, async () => {
    await openPost(1440, 900, coverId);
    const pick = async () => {
      await evalJs('document.querySelector(".cv:not(.on)").click()');
      await sleep(200);
      await evalJs('document.querySelector("[data-cv=confirm]")?.click()'); // only when the video still has an OK
    };
    const target = await evalJs('document.querySelector(".cv:not(.on)").dataset.id');
    const list = await hold('*/api/renders/*/cover');
    try {
      await pick();
      await waitHeld(list);
      await pick();
      await sleep(300);
      assert.equal(list.length, 1, 'one cover request at a time');
    } finally {
      await release();
    }
    await wait(`document.querySelector(".cv.on")?.dataset.id === ${JSON.stringify(target)}`);
    assert.deepEqual(errors, []);
  });
});
