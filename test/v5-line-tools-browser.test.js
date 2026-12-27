// UI3, one line of the video in a real browser: the AI clip's words, his own file, other tries of the voice (Make), and a new
// line for something he shows (Script). A small server on a free port serves public/ with the app's own security headers and
// answers from made-up data; every write the page makes is kept and checked. Real mouse presses at 1440 and at 390.
// Pictures (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from '../src/web/http.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { answer, click, sleep, skip, textOf, type } from './v5-ui3-browser-kit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures', name), 'utf8'));
const FIX = read('v5-make.json');
const SCRIPT = read('v5-script-looks.json').data;
const ID = FIX.contentId;
const L2 = FIX.make.lines[1].lineId;
const VERSION = FIX.make.versionId;
const WRITTEN = 'Two hands move paper cards across a wooden desk.';
const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.mp4': 'video/mp4', '.wav': 'audio/wav' });

function makeAnswer(approved) {
  const m = structuredClone(FIX.make);
  m.item.approved = approved;
  m.lines[1].look = 'clip';
  m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = [...m.shots.filter((s) => s.lineId !== L2), { lineId: L2, look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: false }];
  return m;
}
const PICTURE = () => `/v5/looks/${fs.readdirSync(path.join(PUBLIC, 'v5/looks')).find((f) => f.endsWith('.jpg'))}`;
const asset = (id, kind, name, url) => ({ id, kind, original_name: name, url, origin: 'own', privacy_checked: 1, created_at: '2026-01-02T03:04:05Z' });
const take = (id, heard) => ({ id, url: '/files/tone.wav', seconds: 1, seed: 1, diagnostics: { asrScore: 0.9, heard } });
const PACKAGE = { scenes: [{ id: 's1', role: 'hook', visual: { type: 'title' } }, { id: 's2', role: 'takeaway', visual: { type: 'title' } }], disclosures: {}, platforms: { instagram: {} } };

function answers(state) {
  const C = `/api/content/${ID}`;
  return {
    [`GET ${C}/make`]: () => makeAnswer(state.approved),
    [`GET ${C}/looks/estimates`]: () => FIX.estimates,
    'GET /api/preflight': () => FIX.preflight,
    [`GET /api/assets/${FIX.make.voice.assetId}/waveform`]: () => FIX.waveform,
    [`GET ${C}/ai-clips`]: () => ({ points: [{ sceneId: L2, shot: WRITTEN, gpuMinutes: 4 }], engine: { label: 'Sample clip model' }, setupMinutes: 14, account: { configured: true, minutes: 120, budgetMinutes: 1500 } }),
    [`GET ${C}/presenter`]: () => ({ scenes: FIX.make.lines.map((l, i) => ({ id: l.lineId, role: i === 0 ? 'hook' : 'context', clip: 'visual', visualType: 'bullets', veoPrompt: `SHOT: ${WRITTEN}\nTIMING: 5 seconds.` })), veo: { flowUrl: 'https://labs.google/fx/tools/flow' } }),
    'GET /api/assets': () => [asset('a_rec', 'screen_recording', 'sample screen recording.mp4', '/files/demo.mp4'), asset('a_ai', 'ai_video', 'sample clip from flow with a rather long name that wraps.mp4', '/files/demo.mp4'), asset('a_pic', 'screenshot', 'sample page picture.png', PICTURE())],
    [`GET ${C}/voice-candidates`]: () => ({ versionId: VERSION, available: true, units: [
      { id: 'u1', text: FIX.make.lines[0].text, selectedCandidateId: 'c1', candidates: [take('c1', FIX.make.lines[0].text), take('c2', 'the first words came out a bit different')] },
      { id: 'u2', text: FIX.make.lines[1].text, selectedCandidateId: 'c3', candidates: [take('c3', FIX.make.lines[1].text), take('c4', '')] },
    ] }),
    [`POST ${C}/shots/${L2}/remake`]: () => ({ shot: { lineId: L2, look: 'clip', state: 'queued', position: 1, ahead: [] }, job: { id: 'job_1', status: 'queued' } }),
    [`POST ${C}/clips`]: () => ({ versionNo: 2 }),
    [`POST ${C}/voice-candidates/select`]: () => ({ versionId: 'ver_2', jobId: 'job_2', needsReview: true }),
    [`GET ${C}/looks`]: () => ({ ...SCRIPT, canWrite: true, lineVoice: 'free' }),
    [`GET ${C}`]: () => ({ item: { id: ID }, posts: [], version: { id: state.scriptVersion, package: PACKAGE }, versions: [] }),
    [`GET ${C}/editor`]: () => ({ dirty: false, stale: false, rev: 1 }),
    [`POST ${C}/editor/reset`]: () => ({}),
    [`PUT ${C}/package`]: () => ({ versionId: 'ver_2' }),
  };
}

function serve(req, res, file, type) {
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const from = range ? Number(range[1]) : 0;
  const to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  res.writeHead(range ? 206 : 200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...(range ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}) });
  fs.createReadStream(file, { start: from, end: to }).pipe(res);
}

async function start(t) {
  const media = fs.mkdtempSync(path.join(os.tmpdir(), 'line-tools-'));
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=6', '-pix_fmt', 'yuv420p', path.join(media, 'demo.mp4')]);
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', path.join(media, 'tone.wav')]);
  const state = { approved: false, scriptVersion: SCRIPT.versionId, writes: [] };
  const table = answers(state);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (status, payload) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(payload)); };
    if (url.pathname.startsWith('/api/')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const key = `${req.method} ${url.pathname}`;
        if (req.method !== 'GET') state.writes.push({ key, body: body ? JSON.parse(body) : null });
        return table[key] ? json(200, { ok: true, data: table[key](), error: null }) : json(404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
      });
      return undefined;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME['.html'] });
      return res.end(fs.readFileSync(path.join(PUBLIC, 'v5/index.html'), 'utf8').replace('__CSRF_TOKEN__', 'test-token'));
    }
    const base = url.pathname.startsWith('/files/') ? media : PUBLIC;
    const file = path.resolve(base, `.${decodeURIComponent(url.pathname.startsWith('/files/') ? url.pathname.slice(6) : url.pathname)}`);
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    return serve(req, res, file, MIME[path.extname(file)] ?? 'application/octet-stream');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(() => { fs.rmSync(media, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); r(); }); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.notEqual(new URL(base).port, '8787', 'never the live app');
  const page = await openBrowser(t, { base, key: 'test' });
  return { page, state };
}

/** A JPG of the window (a dialog stays where it is), or of the whole page with full. */
async function shot(page, name, { full = false } = {}) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: full });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}

const written = async (state, key) => {
  for (let i = 0; i < 100 && !state.writes.some((w) => w.key.startsWith(key)); i += 1) await sleep(100);
  return state.writes.filter((w) => w.key.startsWith(key));
};
const value = (page, selector) => page.evalJs(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
/** A list is chosen the way the keyboard leaves it: its value, then the change. */
const choose = (page, selector, v) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const fits = (page) => page.evalJs("(() => { const d = document.querySelector('#lf-dlg'); return d.scrollWidth <= d.clientWidth; })()");

test('one line of the video, at 1440 and 390', { skip, timeout: 110_000 }, async (t) => {
  const { page, state } = await start(t);
  const C = `/api/content/${ID}`;
  const openLine = async () => {
    await page.go(`#/make/${ID}`, `document.querySelector('[data-shot="${L2}"]') !== null`);
    await click(page, `[data-shot="${L2}"]`);
    await page.wait(`document.querySelector('#mk-shot-text')?.value === ${JSON.stringify(WRITTEN)}`);
  };

  for (const width of [1440, 390]) {
    await t.test(`${width}: the words, the minutes, and the file on the line`, async () => {
      await page.size(width);
      state.writes.length = 0;
      await openLine();
      assert.match(await textOf(page, '.mk-side'), /About 18 minutes[\s\S]*1380 of 1500 minutes/);
      await shot(page, `make-clip-${width}`, { full: true });
      await click(page, '[data-lf="open"]');
      await page.wait("document.querySelector('#lf-dlg').open && document.querySelector('[data-lfpick=\"a_rec\"]') !== null");
      await sleep(600);
      await click(page, '[data-lfpick="a_rec"]');
      await page.wait("document.querySelector('#lf-see video')?.readyState >= 1 && document.querySelector('#lf-ends')?.textContent.includes('6 seconds')");
      await click(page, '#lf-start');
      await type(page, '1');
      await click(page, '#lf-end');
      await type(page, '4');
      assert.ok(await fits(page), 'no sideways scroll in the dialog');
      await shot(page, `file-${width}`);
      await answer(page, '[data-lf="send"]');
      const [sent] = await written(state, `POST ${C}/clips`);
      assert.deepEqual(sent.body, { sceneId: L2, kind: 'recording', assetId: 'a_rec', versionId: VERSION, clipStart: 1, clipEnd: 4 });
      await page.wait("!document.querySelector('#lf-dlg').open && document.querySelector('.lf-done') !== null");
      assert.equal(state.writes.filter((w) => !w.key.endsWith('/editor/reset')).length, 1, 'one send, at the end');
      await page.guards(width);
    });

    await t.test(`${width}: other tries, all in one press`, async () => {
      state.writes.length = 0;
      await openLine();
      await click(page, '[data-tries="show"]');
      await click(page, 'input[data-trypick="u1"][value="c2"]');
      await click(page, 'input[data-trypick="u2"][value="c4"]');
      await page.wait("document.querySelector('#mk-tries-foot').innerText.includes('2 sentences')");
      await shot(page, `tries-${width}`, { full: true });
      assert.equal(state.writes.length, 0);
      await answer(page, '[data-tries="use"]');
      const [sent] = await written(state, `POST ${C}/voice-candidates/select`);
      assert.deepEqual(sent.body.selections, [{ unitId: 'u1', candidateId: 'c2' }, { unitId: 'u2', candidateId: 'c4' }]);
      await page.guards(width);
    });
  }

  await t.test('other words go with Make this shot; with his OK a new file asks first; Escape puts the dialog away', async () => {
    await page.size(1440);
    state.writes.length = 0;
    await openLine();
    await page.evalJs("(() => { const e = document.querySelector('#mk-shot-text'); e.focus(); e.select(); return true; })()");
    await type(page, 'A red mug on a shelf in morning light.');
    await answer(page, '[data-act="remake"]');
    assert.equal((await written(state, `POST ${C}/shots/`))[0].body.shot, 'A red mug on a shelf in morning light.');

    state.approved = true;
    state.writes.length = 0;
    await openLine();
    await click(page, '[data-lf="open"]');
    await page.wait("document.querySelector('[data-lfpick=\"a_pic\"]') !== null");
    await sleep(600);
    await click(page, '[data-lfpick="a_pic"]');
    await answer(page, '[data-lf="send"]');
    await page.wait("document.querySelector('.lf-ask') !== null");
    await shot(page, 'file-ask-1440');
    assert.equal(state.writes.length, 0);
    assert.equal(await page.evalJs("document.activeElement?.dataset.lf"), 'cancel', 'the focus is on the safe answer');
    await page.key('Escape', 'Escape', 27);
    await page.wait("!document.querySelector('#lf-dlg').open");
    assert.equal(await page.evalJs("document.activeElement?.dataset.lf"), 'open', 'the focus is back on its button');
    assert.equal(state.writes.length, 0);
    state.approved = false;
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: Script, a new line for something he shows`, async () => {
      await page.size(width);
      state.writes.length = 0;
      await page.go(`#/script/${ID}`, "document.querySelector('[data-al=\"open\"]') !== null");
      await click(page, '[data-al="open"]');
      await page.wait("document.querySelector('#al-file') !== null");
      await click(page, '#al-words');
      await type(page, 'Here is the page I am talking about.');
      await choose(page, '#al-file', 'a_pic');
      await page.wait("document.querySelector('#al-name') !== null");
      assert.equal(await value(page, '#al-words'), 'Here is the page I am talking about.', 'his words stay through the redraw');
      await page.evalJs("document.querySelector('.al').scrollIntoView({ block: 'center' })");
      await shot(page, `add-line-${width}`);
      // a line of this script has no look yet, so the screen plans the looks once when it opens; nothing of his is written before the press
      assert.deepEqual(state.writes.map((w) => w.key).filter((k) => k !== `POST ${C}/looks/plan`), []);
      await answer(page, '[data-al="save"]');
      const [sent] = await written(state, `PUT ${C}/package`);
      assert.equal(sent.body.package.scenes.length, 3);
      assert.deepEqual(sent.body.package.scenes[1].visual, { type: 'media', assetId: 'a_pic', label: 'Real screenshot' });
      await page.wait("document.querySelector('.lpanel').innerText.includes('line is added')");
      await page.guards(width);
    });
  }
});
