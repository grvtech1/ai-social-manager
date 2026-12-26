// The Make screen in a real browser: a picked drawing and a made AI clip are their own thumbnails (the board, the shot panel,
// "Show this line as"), and the shot panel says what made the shot. Synthetic clips made here by ffmpeg (flat colours); the app's
// own security headers and file server (byte ranges); the make answer from test/fixtures/v5-make.json.
// Screenshots only when V5_SHOTS_DIR is set: made-{drawing,clip,newer}-{1440,390}.png.
import './helpers.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS, serveFile } from '../src/web/http.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const FIX = JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/v5-make.json'), 'utf8'));
const ID = FIX.contentId;
const SHOTS = process.env.V5_SHOTS_DIR ?? '';
const skip = !locateBrowser() ? 'no browser installed' : false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = '2026-12-26T12:00:00.000Z';
const clipUrl = (name) => `/api/content/${ID}/clips/ast_${name}`;
/** Each synthetic clip: its ground colour (checked on screen) and a block, so a picture of it is plainly not a sample. */
const CLIPS = Object.freeze({ drawing: { ground: [31, 111, 92], block: '0xf2c14e' }, aiclip: { ground: [44, 76, 160], block: '0xffffff' } });
const hex = (rgb) => `0x${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Line 2: a 3D shot of an older kit. Line 5: a Paper drawing he chose. Line 6: a made AI clip. */
function makeAnswer() {
  const make = structuredClone(FIX.make);
  make.shotPromotion = true;
  const set = (lineId, look, shot) => {
    make.lines.find((l) => l.lineId === lineId).look = look;
    make.shots = [...make.shots.filter((s) => s.lineId !== lineId), { lineId, look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, ...shot }];
  };
  set('l2', '3d', { madeWith: { engine: '3D', id: 'ab12cd34ef56', date: DAY, newer: true } });
  set('l5', 'riso', { pick: { route: 'riso-still', url: clipUrl('drawing') }, saved: { verdict: 'verified', reason: null }, madeWith: { engine: 'Paper', id: null, date: DAY, newer: false } });
  set('l6', 'clip', { previewUrl: clipUrl('aiclip'), madeWith: { engine: 'AI clip', id: 'ltx2_25_22B_distilled', date: DAY, newer: false } });
  return make;
}

function startServer(files, clipDir) {
  const json = (res, status, payload) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(payload)); };
  const answers = { [`/api/content/${ID}/make`]: makeAnswer(), [`/api/content/${ID}/looks/estimates`]: FIX.estimates, '/api/preflight': FIX.preflight, [`/api/assets/${FIX.make.voice.assetId}/waveform`]: FIX.waveform };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    const clip = files[pathname];
    if (clip) return serveFile(req, res, clip, clipDir);
    if (pathname.startsWith('/api/')) return answers[pathname] ? json(res, 200, { ok: true, data: answers[pathname], error: null }) : json(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    if (pathname === '/') { res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(PUBLIC, 'v5/index.html'), 'utf8').replace('__CSRF_TOKEN__', 'test-token')); }
    return serveFile(req, res, path.join(PUBLIC, decodeURIComponent(pathname)), PUBLIC);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

describe('v5 Make in the browser: what made a shot, and its own picture', { skip }, () => {
  let server;
  let browser;
  let send;
  let base;
  let dir;
  const errors = [];

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(120);
    }
  };
  const text = (sel) => evalJs(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
  const click = async (selector) => {
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(box, `no element ${selector}`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const LOADED = '[...document.querySelectorAll("video.mk-vt")].every((v) => v.readyState >= 2 && !v.seeking && v.videoWidth > 0)';
  /** The colour at the top left of the picture a video element shows now. */
  const colourOf = (sel) => evalJs(`(() => { const v = document.querySelector(${JSON.stringify(sel)}); if (!v) return null; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const g = c.getContext('2d'); g.drawImage(v, 0, 0); return [...g.getImageData(8, 8, 1, 1).data].slice(0, 3); })()`);
  const near = (got, want, what) => assert.ok(got && got.every((v, i) => Math.abs(v - want[i]) <= 12), `${what}: ${got} is not ${want}`);
  const shoot = async (name, width, height) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await evalJs('window.scrollTo(0, 0)');
    const tall = Math.max(height, await evalJs('document.documentElement.scrollHeight'));
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: tall, scale: 1 } });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  };
  const open = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/#/make/${ID}` });
    await wait('document.querySelectorAll(".mk-shot").length === 8 && document.querySelector("#mk-sel-h") !== null');
    await evalJs('document.querySelectorAll("img[loading=lazy]").forEach((i) => { i.loading = "eager"; })');
  };
  const pick = async (lineId, n) => {
    await click(`[data-shot="${lineId}"]`);
    await wait(`document.querySelector("#mk-sel-h")?.textContent.startsWith("Shot ${n}") && ${LOADED}`);
    await sleep(400); // the selection lift settles
  };
  const guards = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
    assert.ok(await evalJs('document.documentElement.scrollWidth <= window.innerWidth'), 'no sideways page scroll');
  };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'made-clips-'));
    const files = {};
    for (const [name, { ground, block }] of Object.entries(CLIPS)) {
      const file = path.join(dir, `${name}.mp4`);
      await ffmpeg(['-f', 'lavfi', '-i', `color=c=${hex(ground)}:s=360x640:d=1:r=10`, '-vf', `drawbox=x=60:y=180:w=240:h=200:color=${block}:t=fill,drawbox=x=90:y=430:w=180:h=60:color=${block}:t=fill`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-threads', '4', file]);
      files[clipUrl(name)] = file;
    }
    server = await startServer(files, dir);
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser({ width: 1440, height: 900 });
    const { cdp } = browser;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    send = (m, p = {}) => cdp.send(m, p, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));' });
  });

  after(async () => {
    await browser?.close().catch(() => {});
    server?.closeAllConnections?.();
    await new Promise((r) => (server ? server.close(r) : r()));
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    it(`at ${width}: the picked drawing is the picture on the board, in the panel and in "Show this line as"`, async () => {
      await open(width, height);
      await pick('l5', 5);
      near(await colourOf('[data-shot="l5"] video'), CLIPS.drawing.ground, 'the card');
      near(await colourOf('.mk-big video'), CLIPS.drawing.ground, 'the panel');
      near(await colourOf('[data-look="riso"] video'), CLIPS.drawing.ground, 'the tile');
      assert.equal(await evalJs('document.querySelectorAll(\'[data-shot="l5"] img, .mk-big img, [data-look="riso"] img\').length'), 0, 'no sample picture beside it');
      const sizes = await evalJs('(() => { const v = document.querySelector(".mk-big video").getBoundingClientRect(); const f = document.querySelector(".mk-big .fr").getBoundingClientRect(); return [v.width, f.width - 8, v.height, f.height - 8]; })()');
      assert.ok(Math.abs(sizes[0] - sizes[1]) <= 1 && Math.abs(sizes[2] - sizes[3]) <= 1, `the picture fills the frame: ${sizes}`);
      assert.equal(await text('.mk-made'), 'Your own drawing, engine version not recorded, added 26 Dec.');
      await guards();
      await shoot(`made-drawing-${width}.png`, width, height);
    });

    it(`at ${width}: a made AI clip is its own picture and names its model; an older 3D shot says the engine is newer, and nothing is off for it`, async () => {
      await open(width, height);
      await pick('l6', 6);
      near(await colourOf('[data-shot="l6"] video'), CLIPS.aiclip.ground, 'the card');
      near(await colourOf('.mk-big video'), CLIPS.aiclip.ground, 'the panel');
      near(await colourOf('[data-look="clip"] video'), CLIPS.aiclip.ground, 'the tile');
      assert.equal(await text('.mk-made'), 'Made with ltx2_25_22B_distilled, 26 Dec.');
      await guards();
      await shoot(`made-clip-${width}.png`, width, height);
      await evalJs('document.querySelector(\'[data-shot="l5"] video\').dataset.kept = "yes"');
      await pick('l2', 2);
      assert.equal(await evalJs('document.querySelector(\'[data-shot="l5"] video\').dataset.kept'), 'yes', 'a redraw keeps the loaded picture');
      assert.equal(await text('.mk-made'), 'Made with 3D engine ab12cd34ef56, 26 Dec. The engine is newer now. Make this shot again to use it.');
      assert.equal(await evalJs('document.querySelector(\'#mk-sel [data-act="remake"]\').matches(":disabled, [aria-disabled=true]")'), false);
      await guards();
      await shoot(`made-newer-${width}.png`, width, height);
    });
  }
});
