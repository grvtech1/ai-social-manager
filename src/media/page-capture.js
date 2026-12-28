// Real web pages for page B-roll, captured once: the page opened in a clean headless browser (a
// fresh profile: no logins, no history), its cookie banner declined (the privacy-preserving
// choice) and anything else pinned over it hidden, then one still of the chosen region at 2× and
// every word on it with its box (src/media/page-text.js finds any line in that later).
//
// Safety: only public http(s) pages are opened (the address is resolved and checked first, and
// again after redirects). Every connection the page makes (its frames, workers and WebSockets
// too) goes through the capture proxy (capture-proxy.js): a host is looked up once, anything on
// this PC or a private network is refused, and only ports 80/443 are used; requests are also
// screened as the page makes them. The browser is driven over a private pipe (no DevTools port).
// The page is read from a world of its own, so its scripts cannot change what the app sees, and
// what it returns is clipped and capped here. Downloads and pop-up dialogs are refused; nothing on
// the page is typed into or submitted. Sites that keep automated browsers out are respected: the
// capture stops and says so (use another source, or upload a screenshot).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { newId, nowIso, sha256File, truncate } from '../core/util.js';
import { assertPublicUrl, isPrivateAddress } from '../research/fetch.js';
import { launchBrowser } from './cdp.js';
import { hostVerdict, startCaptureProxy } from './capture-proxy.js';
import { isRejectLabel, piiBoxes } from './page-text.js';

export const CAPTURE_WIDTH = 900;
export const CAPTURE_HEIGHT = 1400;
// A page that fills the video by itself (1080 x 1920) is taken as a phone shows it: twice the size on the video, so its words can be read there.
export const PAGE_TALL = Object.freeze({ width: 540, height: 960 });
const MAX_HEIGHT = 2600;
const SCALE = 3; // picture pixels for each page pixel: the close-up on the video is about that large
const MAX_WORDS = 8000;
const MAX_BUTTONS = 200;
const MAX_BOXES = 2000; // blocks, photos and fields kept per capture
const FIELD_KINDS = new Set(['input', 'textarea', 'select']);
const LOCAL_SUFFIX = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;
// What a page shows instead of itself when it keeps automated browsers out (20 Oct 2026: Ars Technica answered
// "Human Verification … Let's confirm you are human … verifies that you are not a bot" in 30 words, and was kept).
const BOT_WALL = /(captcha|human verification|(verify|confirm) (that )?you('re| are) (a )?human|are you (a )?(robot|human)|you('re| are) not a (ro)?bot|complete the security check|performing security verification|checking (your browser|if the site connection is secure)|just a moment\.\.\.|access denied|you have been blocked|request blocked|attention required|unusual traffic|enable javascript and cookies to continue|press (and|&) hold)/i;
// A bot wall is a short page; the region of a real article holds far more words than this.
const BOT_WALL_WORDS = 80;
// A page behind a login shows the login in its place: a short page too, and its title or a password field says so.
const LOGIN_TITLE = /\b(log|sign)[ -]?in\b/i;
const LOGIN_ADDRESS = /(^|[./_-])(log|sign)[_-]?in([./_-]|$)|^accounts\./i;
const LOGIN_WORDS = 120;
const RIGHTS_NOTE = 'Screenshot of a public web page, shown briefly as a cited source (news reporting and commentary). The source is named on screen and in the description.';

/**
 * True when a capture is a bot check or a block page instead of the page itself: few words, and its title or
 * words say so. `words` as a capture keeps them ([text, …] each) or as { text }.
 */
export function isBotWall(capture) {
  const { title = '', words = [] } = capture ?? {};
  if (!Array.isArray(words) || words.length >= BOT_WALL_WORDS) return false;
  const text = words.map((w) => (Array.isArray(w) ? w[0] : w?.text) ?? '').join(' ');
  return BOT_WALL.test(String(title ?? '')) || BOT_WALL.test(text);
}

/** True when a login stands where the page `asked` for should be. A login page he gave the address of is the page itself. */
export function isLoginWall({ asked = '', title = '', words = [], password = false }) {
  if (words.length >= LOGIN_WORDS || !(password || LOGIN_TITLE.test(title))) return false;
  const { hostname, pathname } = new URL(asked);
  return !LOGIN_ADDRESS.test(hostname + pathname);
}

/** Whether the capture lets a request from the page through: 'continue' or 'block'. */
export function requestVerdict(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return 'block';
  }
  if (['data:', 'blob:', 'about:'].includes(u.protocol)) return 'continue';
  if (!['http:', 'https:'].includes(u.protocol)) return 'block';
  // A trailing dot ("localhost.") and one-word names ("router") are local too.
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || LOCAL_SUFFIX.test(host) || hostVerdict(host) === 'block') return 'block';
  if (net.isIP(host) && isPrivateAddress(host)) return 'block';
  if (u.port && !['80', '443'].includes(u.port)) return 'block';
  return 'continue';
}

const r1 = (v) => Math.round(Number(v) * 10) / 10;
const box = (b) => [r1(b[0]), r1(b[1]), r1(b[2]), r1(b[3])];
/** A box clipped to the captured region w×h, or null when nothing of it is inside. */
const clipBox = (b, w, h) => {
  const [x, y, bw, bh] = box(b);
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(w, x + bw);
  const y1 = Math.min(h, y + bh);
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? [r1(x0), r1(y0), r1(x1 - x0), r1(y1 - y0)] : null;
};
const listOf = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

/** The capture's data as kept with the still (rounded boxes, private details found, facts of the capture). */
export function compactCapture(raw, { url, scale = SCALE }) {
  // Everything here came from the page: boxes are clipped to the region, lists and texts capped.
  const W = Math.round(raw.width);
  const H = Math.round(raw.height);
  const words = listOf(raw.words, MAX_WORDS).map(([t, x, y, w, h, b]) => [String(t).slice(0, 80), r1(x), r1(y), r1(w), r1(h), Number.isInteger(b) ? b : -1])
    .filter((w) => w.slice(1, 5).every(Number.isFinite) && clipBox(w.slice(1, 5), W, H));
  const kept = (list, max, map) => listOf(list, max).map((b) => [clipBox(b, W, H), b]).filter(([c]) => c).map(([c, b]) => map(c, b));
  return {
    url,
    finalUrl: truncate(String(raw.finalUrl ?? url), 2000),
    title: truncate(String(raw.title ?? '').replace(/\s+/g, ' ').trim(), 200),
    capturedAt: nowIso(),
    css: { w: W, h: H },
    scale,
    y0: Math.round(raw.y0 ?? 0),
    docHeight: Math.round(raw.docHeight ?? 0),
    words,
    // Kept in place (words point at a block by its number); one wholly outside the region is null.
    blocks: listOf(raw.blocks, MAX_BOXES).map((b) => clipBox(b, W, H)),
    images: kept(raw.images, MAX_BOXES, (c) => c),
    fields: kept(raw.fields, MAX_BOXES, (c, f) => [...c, FIELD_KINDS.has(String(f[4])) ? String(f[4]) : 'input', Boolean(f[5])]),
    buttons: kept(raw.buttons, MAX_BUTTONS, (c, b) => [...c, truncate(String(b[4] ?? '').replace(/\s+/g, ' ').trim(), 60)]).filter((b) => b[4]),
    pii: piiBoxes(words),
    truncated: Boolean(raw.truncated) || (raw.words ?? []).length > MAX_WORDS,
  };
}

// ---------- run inside the page (serialised; they use nothing from this file) ----------

/** Visible buttons and links with short labels, each tagged so one can be clicked by number. */
function pageButtons() {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe')) {
    try {
      if (f.contentDocument) docs.push(f.contentDocument);
    } catch {
      // another site's frame: out of reach, and hidden later if it covers the page
    }
  }
  const out = [];
  let n = 0;
  for (const doc of docs) {
    for (const el of doc.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
      const r = el.getBoundingClientRect();
      const st = el.ownerDocument.defaultView.getComputedStyle(el);
      if (r.width < 4 || r.height < 4 || st.visibility === 'hidden' || st.display === 'none') continue;
      const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 60) continue;
      n += 1;
      el.setAttribute('data-asm-button', String(n));
      out.push({ n, text });
    }
  }
  return out;
}

function clickButton(n) {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe')) {
    try {
      if (f.contentDocument) docs.push(f.contentDocument);
    } catch {
      // out of reach
    }
  }
  for (const doc of docs) {
    const el = doc.querySelector(`[data-asm-button="${n}"]`);
    if (el) {
      el.click();
      return true;
    }
  }
  return false;
}

/**
 * Hide what is pinned over the page: headers, banners, chat bubbles. Run again after scrolling, as
 * many sites pin their header only once the page has scrolled (15 Oct: the police site's header
 * came back over the form). Returns how many were hidden.
 */
function hidePinned() {
  const vw = innerWidth;
  const vh = innerHeight;
  let hidden = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.hasAttribute('data-asm-hidden')) continue;
    const st = getComputedStyle(el);
    if (st.position !== 'fixed' && st.position !== 'sticky') continue;
    const r = el.getBoundingClientRect();
    const small = r.height < 240;
    const big = r.width * r.height > vw * vh * 0.25;
    const nag = /cookie|consent|privacy|gdpr|subscribe|newsletter|sign in|log in|notification/i.test(el.innerText || '');
    if (small || big || nag) {
      // Opacity too: a child marked visibility: visible (a header's search button) would still show.
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('opacity', '0', 'important');
      el.setAttribute('data-asm-hidden', '');
      hidden += 1;
    }
  }
  return hidden;
}

/** Unlock scrolling, drop wiki notices, load lazy photos, and work out the region to capture. */
function preparePage(o) {
  const de = document.documentElement;
  de.style.setProperty('scroll-behavior', 'auto', 'important');
  for (const el of [de, document.body]) {
    if (!el) continue;
    el.style.setProperty('overflow', 'visible', 'important');
    if (getComputedStyle(el).position === 'fixed') el.style.setProperty('position', 'static', 'important');
  }
  for (const sel of ['#siteNotice', '.mw-dismissable-notice', '#centralNotice', '.cdx-message']) document.querySelectorAll(sel).forEach((e) => e.remove());
  for (const img of document.querySelectorAll('img[loading="lazy"]')) img.loading = 'eager';
  const norm = (s) => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  let y0 = 0;
  if (o.top) {
    const want = norm(o.top);
    let best = null;
    for (const el of document.querySelectorAll('h1, h2, h3, h4, h5, p, li, td, th, blockquote, figcaption, dd, dt, span, a, div')) {
      const text = norm(el.innerText);
      if (!text.includes(want)) continue;
      if (!best || text.length < best.len) best = { el, len: text.length };
    }
    if (best) y0 = Math.max(0, best.el.getBoundingClientRect().top + scrollY - 24);
  }
  const docHeight = Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const height = Math.max(200, Math.min(o.height, o.maxHeight, docHeight - y0));
  return { y0: Math.round(y0), height: Math.round(height), docHeight };
}

/** Every visible word of the region with its box, its block, and the photos and form fields there. */
function collectPage(o) {
  const { y0, height, width, maxWords } = o;
  const vis = (el) => {
    if (!el) return false;
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0;
  };
  const blocks = [];
  const blockOf = new Map();
  const blockIndex = (el) => {
    let e = el;
    while (e && e !== document.body && /^(inline|contents)/.test(getComputedStyle(e).display)) e = e.parentElement;
    if (!e) return -1;
    if (!blockOf.has(e)) {
      const r = e.getBoundingClientRect();
      blockOf.set(e, blocks.length);
      blocks.push([r.left, r.top + scrollY - y0, r.width, r.height]);
    }
    return blockOf.get(e);
  };
  const words = [];
  let truncated = false;
  const range = document.createRange();
  // Text and elements inside open shadow roots count too (a widget's text is still on the page).
  const roots = [document];
  const texts = [];
  const visit = (root) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        if (/\S/.test(n.nodeValue)) texts.push(n);
      } else if (n.shadowRoot) {
        roots.push(n.shadowRoot);
        visit(n.shadowRoot);
      }
    }
  };
  if (document.body) visit(document.body);
  const all = (sel) => roots.flatMap((r) => [...r.querySelectorAll(sel)]);
  for (const n of texts) {
    if (truncated) break;
    const el = n.parentElement;
    if (!el || /^(script|style|noscript|template|title)$/i.test(el.tagName) || !vis(el)) continue;
    range.selectNodeContents(n);
    const whole = range.getBoundingClientRect();
    const top = whole.top + scrollY;
    if (whole.height === 0 || top > y0 + height || top + whole.height < y0) continue;
    const b = blockIndex(el);
    const re = /\S+/g;
    let m;
    while ((m = re.exec(n.nodeValue))) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const r = range.getClientRects()[0];
      if (!r || r.width < 1) continue;
      const y = r.top + scrollY - y0;
      if (y + r.height < 0 || y > height || r.left > width || r.right < 0) continue;
      words.push([m[0], r.left, y, r.width, r.height, b]);
      if (words.length >= maxWords) {
        truncated = true;
        break;
      }
    }
  }
  const inRegion = (r) => r.width >= 1 && r.height >= 1 && r.top + scrollY < y0 + height && r.bottom + scrollY > y0;
  // Photos to hide: pictures, video, frames, embeds, SVG images, and boxes painted with a photo
  // that hold no text; small ones too (a commenter's avatar), except the site's own logos and icons.
  const painted = all('*').filter((e) => /url\(/.test(getComputedStyle(e).backgroundImage) && !(e.innerText || '').trim());
  const siteBar = (e) => Boolean(e.closest('header, nav, [role="banner"], [role="navigation"]'));
  const images = [...all('img, picture, video, canvas, iframe, object, embed, svg image'), ...painted].filter(vis)
    .map((e) => ({ r: e.getBoundingClientRect(), bar: siteBar(e) }))
    .filter(({ r, bar }) => r.width >= 24 && r.height >= 24 && !(bar && r.width < 120 && r.height < 120) && inRegion(r))
    .map(({ r }) => [r.left, r.top + scrollY - y0, r.width, r.height]);
  const fields = all('input, textarea, select')
    .filter((e) => vis(e) && !/^(hidden|submit|button|checkbox|radio|reset|image|file)$/i.test(e.type || ''))
    .map((e) => {
      const r = e.getBoundingClientRect();
      return [r.left, r.top + scrollY - y0, r.width, r.height, e.tagName.toLowerCase(), e.tagName === 'SELECT' ? e.selectedIndex > 0 : Boolean(e.value)];
    })
    .filter((f) => f[2] >= 1 && f[3] >= 1 && f[1] < height && f[1] + f[3] > 0);
  // Buttons with their labels (a submit input's label is its value, not text on the page).
  const buttons = all('button, input[type="submit"], input[type="button"], [role="button"]')
    .filter(vis)
    .map((e) => {
      const r = e.getBoundingClientRect();
      return [r.left, r.top + scrollY - y0, r.width, r.height, (e.innerText || e.value || e.getAttribute('aria-label') || '').trim()];
    })
    .filter((b) => b[4] && b[4].length <= 60 && b[2] >= 4 && b[3] >= 4 && b[1] < height && b[1] + b[3] > 0);
  const password = all('input[type="password"]').some(vis);
  return { words, blocks, images, fields, buttons, password, truncated, finalUrl: location.href, title: document.title };
}

// ---------- the capture ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evaluate(send, fn, arg) {
  // In a world of its own: the page's scripts cannot change what these functions see or return.
  const { frameTree } = await send('Page.getFrameTree');
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'asm-capture' });
  const expression = `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`;
  const r = await send('Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new AppError('capture_failed', `The page could not be read: ${r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text}`, { status: 502 });
  return r.result?.value;
}

/**
 * Capture `url` into `out` (PNG). top: a text on the page; the region starts 24 CSS px above it
 * (default: the top of the page). height: CSS px of the region. Returns { file, meta }.
 * verifyUrl checks the address before it is opened and again after redirects (tests may pass
 * their own, with allowFile, for a local fixture page).
 */
export async function capturePage({ url, out, top = null, height = CAPTURE_HEIGHT, width = CAPTURE_WIDTH, verifyUrl = assertPublicUrl, allowFile = false, timeoutMs = 75_000, log = () => {} }) {
  await verifyUrl(url);
  const proxy = await startCaptureProxy();
  // No sub-pixel text: on Windows it draws red and blue edges on every letter, and a video shows them.
  const browser = await launchBrowser({ width, height: 1000, proxyPort: proxy.port, extraArgs: ['--disable-lcd-text'] }).catch(async (err) => {
    await proxy.close();
    throw err;
  });
  let timer = null;
  const work = (async () => {
    const { cdp } = browser;
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => cdp.send(method, params, sessionId);
    // Every request the page makes passes this gate: nothing local or private, nothing but the web.
    cdp.on('Fetch.requestPaused', (p, sid) => {
      if (sid !== sessionId) return;
      const reqUrl = p.request?.url ?? '';
      const verdict = allowFile && reqUrl.startsWith('file:') ? 'continue' : requestVerdict(reqUrl);
      const call = verdict === 'continue' ? send('Fetch.continueRequest', { requestId: p.requestId }) : send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' });
      call.catch(() => {});
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    cdp.on('Page.javascriptDialogOpening', (p, sid) => {
      if (sid === sessionId) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: SCALE, mobile: false });
    const loaded = cdp.once('Page.loadEventFired', { sessionId, timeoutMs: 30_000 }).catch(() => log('page capture: the page kept loading for 30 s; capturing what had loaded'));
    const nav = await send('Page.navigate', { url });
    if (nav.errorText) throw new AppError('capture_failed', `The page did not load (${nav.errorText})`, { status: 502, hint: 'Check the address, or try again later.' });
    await loaded;
    await sleep(2500);
    // The cookie banner: declined when it has a button that says so.
    const buttons = await evaluate(send, pageButtons).catch(() => []);
    const decline = (buttons ?? []).find((b) => isRejectLabel(b.text));
    if (decline) {
      await evaluate(send, clickButton, decline.n).catch(() => false);
      log(`page capture: cookie banner declined ("${decline.text}")`);
      await sleep(1200);
    }
    await evaluate(send, hidePinned);
    const asked = await evaluate(send, preparePage, { top, height: Math.min(height, MAX_HEIGHT), maxHeight: MAX_HEIGHT });
    // The region as this app allows it, whatever the page answered.
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const region = {
      y0: Math.round(Math.min(Math.max(0, num(asked?.y0)), 1_000_000)),
      height: Math.round(Math.min(Math.max(200, num(asked?.height)), Math.min(height, MAX_HEIGHT))),
      docHeight: Math.round(Math.min(Math.max(0, num(asked?.docHeight)), 10_000_000)),
    };
    // Photos that load as they scroll into view are given the chance to.
    for (const y of [region.y0, region.y0 + Math.max(0, region.height - 1000), region.y0]) {
      await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${Math.round(y)})` });
      await sleep(600);
    }
    // Headers some sites pin only after a scroll.
    const pinned = await evaluate(send, hidePinned);
    if (pinned) log(`page capture: ${pinned} element(s) pinned while scrolling were hidden`);
    const raw = await evaluate(send, collectPage, { y0: region.y0, height: region.height, width, maxWords: MAX_WORDS });
    if (!allowFile) await verifyUrl(raw.finalUrl);
    if (isBotWall({ title: raw.title, words: raw.words })) {
      throw new AppError('capture_blocked', 'This site does not let automated browsers in', { status: 422, hint: 'Use another source for this fact, or take a screenshot yourself and upload it.' });
    }
    if (isLoginWall({ asked: url, ...raw })) {
      throw new AppError('capture_login', 'This page opens only after a login', { status: 422, hint: 'Use a page that opens without one, or take a screenshot yourself and upload it.' });
    }
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: region.y0, width, height: region.height, scale: 1 }, captureBeyondViewport: true, fromSurface: true });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    return { file: out, meta: compactCapture({ ...raw, width, height: region.height, y0: region.y0, docHeight: region.docHeight }, { url, scale: SCALE }) };
  })();
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new AppError('capture_timeout', `The page took more than ${Math.round(timeoutMs / 1000)}s to capture`, { status: 504, retryable: true })), timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
    await browser.close();
    await proxy.close();
    if (proxy.refused()) log(`page capture: ${proxy.refused()} request(s) to this PC, a private network or an odd port were refused`);
    work.catch(() => {}); // settled after the browser closed: nothing more to do with it
  }
}

let capturing = false;

/**
 * Capture a page and keep it as a 'page_still' asset (data/uploads/pages/<id>.png) with its word
 * map in meta_json. One capture at a time (each runs a browser).
 */
export async function capturePageAsset({ db, url, contentId = null, publisher = null, top = null, height = CAPTURE_HEIGHT, width = CAPTURE_WIDTH, log = () => {} }) {
  if (capturing) throw new AppError('busy', 'A page is already being captured: wait a few seconds', { status: 429 });
  capturing = true;
  const id = newId('ast');
  const dir = path.join(paths.uploads, 'pages');
  const file = path.join(dir, `${id}.png`);
  const tmp = `${file}.part`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const { meta } = await capturePage({ url, out: tmp, top, height, width, log });
    fs.renameSync(tmp, file);
    let host = '';
    try {
      host = new URL(meta.finalUrl).hostname.replace(/^www\./, '');
    } catch {
      host = 'web page';
    }
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, 'page_still', ?, ?, ?, 'web_capture', '', ?, 'quoted', ?, '["youtube","instagram","facebook"]', 0, 0, 0, ?, ?, ?)`,
      id, file, truncate(`${host} (${meta.capturedAt.slice(0, 10)}).png`, 120), await sha256File(file), truncate(`${publisher || host} — ${meta.finalUrl}`, 200), RIGHTS_NOTE, contentId, nowIso(), JSON.stringify(meta)
    );
    return db.get('SELECT * FROM assets WHERE id = ?', id);
  } finally {
    fs.rmSync(tmp, { force: true });
    capturing = false;
  }
}
