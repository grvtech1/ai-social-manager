// Capturing real web pages for page B-roll (src/media/cdp.js, src/media/page-capture.js): which
// browser runs, the DevTools connection (a pipe, no port), which requests the capture lets through, and the data
// kept with each still. A live capture runs only with ASM_TEST_BROWSER=1 (it needs Edge or Chrome).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { CdpClient, PipeTransport, clearBrowserLeftovers, locateBrowser } from '../src/media/cdp.js';
import { PAGE_TALL, compactCapture, requestVerdict, capturePage, isBotWall, isLoginWall } from '../src/media/page-capture.js';
import { decodeRgba, pngSize } from '../src/media/page-pixels.js';

test('locateBrowser: ASM_BROWSER first, then Edge, then Chrome; null when none', () => {
  const have = (files) => (p) => files.includes(p);
  const env = { 'ProgramFiles(x86)': 'C:\\PF86', ProgramFiles: 'C:\\PF', LOCALAPPDATA: 'C:\\LA' };
  const edge = path.join('C:\\PF86', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  const chrome = path.join('C:\\PF', 'Google', 'Chrome', 'Application', 'chrome.exe');
  assert.equal(locateBrowser({ env: { ...env, ASM_BROWSER: 'D:\\b.exe' }, platform: 'win32', exists: have(['D:\\b.exe', edge]) }), 'D:\\b.exe');
  assert.equal(locateBrowser({ env, platform: 'win32', exists: have([edge, chrome]) }), edge);
  assert.equal(locateBrowser({ env, platform: 'win32', exists: have([chrome]) }), chrome);
  assert.equal(locateBrowser({ env, platform: 'win32', exists: have([]) }), null);
  assert.equal(locateBrowser({ env: {}, platform: 'linux', exists: have(['/usr/bin/chromium']) }), '/usr/bin/chromium');
});

test('PipeTransport: NUL-ended messages, split across reads or several in one, letters kept whole', () => {
  const out = new PassThrough();
  const inp = new PassThrough();
  const pipe = new PipeTransport(out, inp);
  const got = [];
  pipe.onmessage = (ev) => got.push(JSON.parse(ev.data));
  const one = Buffer.from(`${JSON.stringify({ id: 1, result: { text: 'नमस्ते ✓' } })}\0`);
  // A letter of several bytes cut in two between reads, then two messages in one read.
  inp.write(one.subarray(0, 30));
  inp.write(one.subarray(30));
  inp.write(Buffer.from(`${JSON.stringify({ id: 2 })}\0${JSON.stringify({ method: 'Page.loadEventFired' })}\0`));
  return new Promise((resolve) => setImmediate(() => {
    assert.deepEqual(got, [{ id: 1, result: { text: 'नमस्ते ✓' } }, { id: 2 }, { method: 'Page.loadEventFired' }]);
    pipe.send('{"id":3}');
    assert.equal(String(out.read()), '{"id":3}\0');
    let closed = false;
    pipe.onclose = () => { closed = true; };
    inp.destroy();
    setImmediate(() => {
      assert.ok(closed, 'the browser closing the pipe closes the connection');
      resolve();
    });
  }));
});

test('clearBrowserLeftovers: old profiles of a browser the app lost are removed, a fresh one is kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-left-'));
  try {
    const old = path.join(dir, 'browser-old');
    const fresh = path.join(dir, 'browser-new');
    const other = path.join(dir, 'take-xyz');
    for (const d of [old, fresh, other]) fs.mkdirSync(d);
    fs.utimesSync(old, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    assert.equal(clearBrowserLeftovers({ dir }), 1);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['browser-new', 'take-xyz']);
    assert.equal(clearBrowserLeftovers({ dir: path.join(dir, 'missing') }), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

class FakeSocket {
  constructor() { this.sent = []; this.readyState = 1; }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.onclose?.(); }
  reply(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
}

test('CdpClient: answers are matched by id, errors reject, events reach their listeners', async () => {
  const ws = new FakeSocket();
  const cdp = new CdpClient(ws, { timeoutMs: 1000 });
  const p1 = cdp.send('Page.navigate', { url: 'https://a.example' }, 'S1');
  const p2 = cdp.send('Runtime.evaluate', { expression: '1' });
  assert.deepEqual(ws.sent[0], { id: 1, method: 'Page.navigate', params: { url: 'https://a.example' }, sessionId: 'S1' });
  assert.equal(ws.sent[1].sessionId, undefined);
  ws.reply({ id: 2, error: { message: 'boom' } });
  ws.reply({ id: 1, result: { frameId: 'F' } });
  assert.deepEqual(await p1, { frameId: 'F' });
  await assert.rejects(p2, /Runtime\.evaluate: boom/);
  const seen = [];
  cdp.on('Page.loadEventFired', (params, sessionId) => seen.push([params, sessionId]));
  ws.reply({ method: 'Page.loadEventFired', params: { timestamp: 1 }, sessionId: 'S1' });
  assert.deepEqual(seen, [[{ timestamp: 1 }, 'S1']]);
});

test('CdpClient: a call with no answer times out; a closed socket fails what is waiting', async () => {
  const ws = new FakeSocket();
  const cdp = new CdpClient(ws, { timeoutMs: 30 });
  await assert.rejects(cdp.send('Page.enable'), /timed out/);
  const waiting = cdp.send('Page.enable');
  ws.close();
  await assert.rejects(waiting, /closed/);
  await assert.rejects(cdp.send('Page.enable'), /closed/);
});

test('requestVerdict: public http(s) and inline data go through; local and private addresses never do', () => {
  for (const ok of ['https://www.theregister.com/a', 'http://example.com/x.js', 'data:image/png;base64,AAAA', 'blob:https://a.example/123', 'about:blank']) {
    assert.equal(requestVerdict(ok), 'continue', ok);
  }
  for (const bad of ['http://localhost:8787/api/settings', 'http://127.0.0.1:8787/', 'http://[::1]/', 'http://10.0.0.5/', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data', 'http://printer.local/', 'http://app.localhost/', 'http://0.0.0.0/', 'file:///C:/Windows/win.ini', 'ftp://example.com/x', 'chrome://settings', 'ws://localhost:9222/', 'http://intranet.internal/']) {
    assert.equal(requestVerdict(bad), 'block', bad);
  }
});

test('compactCapture: rounds boxes, finds private details, keeps the capture facts', () => {
  const raw = {
    finalUrl: 'https://www.example.com/a?utm=x', title: '  A   title ', width: 900, height: 1000, y0: 120.4, docHeight: 4000, truncated: false,
    words: [['Mail', 10.26, 20.71, 40.04, 19.6, 0], ['tips@example.com', 55.5, 20.7, 150.2, 19.6, 0]],
    blocks: [[0.4, 10.2, 880.6, 40.1]], images: [[100.6, 200.2, 300.1, 150.9]], fields: [[10, 300, 400, 40, 'input', true]],
    buttons: [[10.04, 360.66, 90, 36, '  Submit   now '], [200, 360, 90, 36, '']],
  };
  const meta = compactCapture(raw, { url: 'https://example.com/a', scale: 2 });
  assert.equal(meta.url, 'https://example.com/a');
  assert.equal(meta.finalUrl, 'https://www.example.com/a?utm=x');
  assert.equal(meta.title, 'A title');
  assert.deepEqual(meta.css, { w: 900, h: 1000 });
  assert.equal(meta.scale, 2);
  assert.deepEqual(meta.words[0], ['Mail', 10.3, 20.7, 40, 19.6, 0]);
  assert.deepEqual(meta.pii, [[55.5, 20.7, 150.2, 19.6, 'email']]);
  assert.deepEqual(meta.images, [[100.6, 200.2, 300.1, 150.9]]);
  assert.deepEqual(meta.fields, [[10, 300, 400, 40, 'input', true]]);
  assert.deepEqual(meta.buttons, [[10, 360.7, 90, 36, 'Submit now']], 'buttons with their labels; one without a label is dropped');
  assert.ok(meta.capturedAt);
});

const LIVE = process.env.ASM_TEST_BROWSER === '1' && locateBrowser();
test('capturePage (live browser): a page still with every word and its box, cookie banner declined', { skip: !LIVE && 'set ASM_TEST_BROWSER=1 with Edge or Chrome installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cap-'));
  try {
    const html = path.join(dir, 'page.html');
    fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;font:20px/1.4 Arial">
      <div style="position:fixed;bottom:0;left:0;right:0;height:120px;background:#333;color:#fff" id="cc">We use cookies <button onclick="document.getElementById('cc').remove()">Reject all</button> <button>Accept all</button></div>
      <header style="position:sticky;top:0;height:60px;background:#eee">Site header</header>
      <nav id="pin" style="height:50px;background:#223">Pinned on scroll</nav>
      <script>addEventListener('scroll', () => { const n = document.getElementById('pin'); n.style.position = 'fixed'; n.style.top = '0'; n.style.left = '0'; n.style.right = '0'; });</script>
      <h1>Claude submitted fake murder tip</h1><p>The tip was flagged as <a href="#">spam</a> and never reached investigators. Mail tips@example.com.</p>
      <form><label>Date <input value="October 15, 2026"></label><textarea></textarea><input type="submit" value="Submit"></form>
      <div style="height:1500px"></div></body></html>`);
    const out = path.join(dir, 'still.png');
    const r = await capturePage({ url: pathToFileURL(html).href, out, top: 'Claude submitted fake', height: 600, verifyUrl: async () => {}, allowFile: true });
    assert.ok(fs.statSync(out).size > 1000);
    assert.equal(r.meta.scale, 3);
    const text = r.meta.words.map((w) => w[0]).join(' ');
    assert.match(text, /The tip was flagged as spam and never reached investigators/);
    assert.ok(!/We use cookies/.test(text), 'the cookie banner is gone');
    assert.ok(!/Site header/.test(text), 'the sticky header is hidden');
    assert.ok(!/Pinned on scroll/.test(text), 'a header the page pins once it scrolls is hidden too');
    assert.equal(r.meta.pii.length, 1);
    assert.equal(r.meta.fields.filter((f) => f[5]).length, 1, 'the filled-in date field is known');
    assert.equal(r.meta.fields.filter((f) => f[4] === 'textarea').length, 1, 'the empty text box is known (a re-creation can type into it)');
    assert.ok(r.meta.buttons.some((b) => b[4] === 'Submit'), 'the submit button with its label (not text on the page)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('capturePage (live browser): a page for the whole picture of the video is laid out as on a phone and has its shape', { skip: !LIVE && 'set ASM_TEST_BROWSER=1 with Edge or Chrome installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cap-'));
  try {
    const html = path.join(dir, 'page.html');
    fs.writeFileSync(html, `<!doctype html><html><head><style>.wide { display: none } @media (min-width: 700px) { .wide { display: block } }</style></head><body style="margin:0;font:18px/1.5 Arial">
      <h1>A made-up page about seeds</h1><p class="wide">Only beside a wide window</p><p>${'Water them in the morning. '.repeat(20)}</p><div style="height:1500px"></div></body></html>`);
    const out = path.join(dir, 'still.png');
    const r = await capturePage({ url: pathToFileURL(html).href, out, ...PAGE_TALL, verifyUrl: async () => {}, allowFile: true });
    assert.deepEqual(pngSize(out), { w: 1620, h: 2880 }, '9 to 16, as the video');
    assert.deepEqual(r.meta.css, { w: 540, h: 960 });
    const text = r.meta.words.map((w) => w[0]).join(' ');
    assert.match(text, /A made-up page about seeds Water them/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('isBotWall: a bot check or block page in few words is caught; an article that mentions one is not', () => {
  const words = (t) => t.split(' ').map((w, i) => [w, i * 10, 0, 10, 10]);
  // Ars Technica answered the capture with this on 20 Oct 2026 (and it was kept as the article).
  const ars = "Let's confirm you are human Complete the security check before continuing. This step verifies that you are not a bot, which helps to protect your account and prevent spam.";
  assert.equal(isBotWall({ title: 'Human Verification', words: words(ars) }), true);
  assert.equal(isBotWall({ title: '', words: words(ars) }), true, 'its words alone say it');
  assert.equal(isBotWall({ title: 'Just a moment...', words: words('Checking if the site connection is secure') }), true);
  assert.equal(isBotWall({ title: 'Access Denied', words: words("You don't have permission to access this server.") }), true);
  assert.equal(isBotWall({ title: 'Verify', words: words('Press & Hold to confirm you are a human (and not a bot).') }), true);
  assert.equal(isBotWall({ title: 'Apple to host event', words: words('Apple said on Monday it would host an event in Los Angeles') }), false);
  const article = 'The court heard that access denied errors hit the bank for weeks. '.repeat(10).trim();
  assert.equal(isBotWall({ title: 'Bank outage', words: words(article) }), false, 'a real article region holds many more words');
  assert.equal(isBotWall({ title: 'x', words: [{ text: 'captcha' }] }), true, 'words as { text }');
  assert.equal(isBotWall({}), false);
});

test('isLoginWall: a login in place of the page is caught; a page that only mentions one, and a login page he asked for, are not', () => {
  const words = (t) => t.split(' ').map((w, i) => [w, i * 10, 0, 10, 10]);
  const asked = 'https://docs.example.com/plan/42';
  assert.equal(isLoginWall({ asked, title: 'Sign in - Example Accounts', words: words('Sign in Use your account Email or phone Next Create account') }), true);
  assert.equal(isLoginWall({ asked, title: 'Example', words: words('Welcome back Password Remember me'), password: true }), true, 'a password field says it');
  for (const own of ['https://example.com/login', 'https://example.com/users/sign_in?next=1', 'https://accounts.example.com/']) {
    assert.equal(isLoginWall({ asked: own, title: 'Log in', words: words('Log in Password'), password: true }), false, own);
  }
  const article = 'How to sign in with a passkey instead of a password. '.repeat(14).trim();
  assert.equal(isLoginWall({ asked, title: 'How to sign in with a passkey', words: words(article), password: true }), false, 'a real page holds many more words');
  assert.equal(isLoginWall({ asked, title: 'Plan 42', words: words('The plan for spring') }), false);
  assert.equal(isLoginWall({}), false);
});

test('capturePage (live browser): a page that shows its login form instead is not kept', { skip: !LIVE && 'set ASM_TEST_BROWSER=1 with Edge or Chrome installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cap-'));
  try {
    const html = path.join(dir, 'plan.html');
    fs.writeFileSync(html, '<!doctype html><html><head><title>Example</title></head><body><h1>Welcome back</h1><form><input type="email"><input type="password"><button>Go on</button></form></body></html>');
    const out = path.join(dir, 'still.png');
    await assert.rejects(capturePage({ url: pathToFileURL(html).href, out, verifyUrl: async () => {}, allowFile: true }), (err) => err.code === 'capture_login' && /only after a login/.test(err.message));
    assert.equal(fs.existsSync(out), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

// Windows draws text for a screen with coloured sub-pixel edges; on a video that is a red and blue fringe.
test('capturePage (live browser): black text is three times the size and has no coloured edges', { skip: !LIVE && 'set ASM_TEST_BROWSER=1 with Edge or Chrome installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cap-'));
  try {
    const html = path.join(dir, 'page.html');
    const line = 'The quick brown fox jumps over the lazy dog while the small kettle boils. ';
    fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;padding:20px;background:#fff;color:#000;font:16px/1.5 'Segoe UI',Arial">
      <h1>A made-up page about kettles</h1><p>${line.repeat(12)}</p></body></html>`);
    const out = path.join(dir, 'still.png');
    const r = await capturePage({ url: pathToFileURL(html).href, out, height: 300, verifyUrl: async () => {}, allowFile: true });
    const size = pngSize(out);
    assert.deepEqual(size, { w: 2700, h: 900 }, 'three picture pixels for each page pixel');
    assert.equal(r.meta.scale, 3);
    const rgba = await decodeRgba(out, size);
    let edge = 0;
    let coloured = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const light = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
      if (light < 20 || light > 235) continue;
      edge += 1;
      if (Math.abs(rgba[i] - rgba[i + 2]) > 24) coloured += 1;
    }
    assert.ok(edge > 1000, `there is text on the picture (${edge} half-tone pixels)`);
    assert.ok(coloured <= edge * 0.02, `${coloured} of ${edge} half-tone edge pixels are coloured`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
