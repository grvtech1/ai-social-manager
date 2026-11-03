// HTML (three.js) move engine: renders a 3D move to a PNG sequence in the app's own headless browser.
// Part 1 uses a fake browser (fast, no process): the contract, the cache, the input checks, cleanup on error / timeout / abort.
// Part 2 uses the real browser: seek-safety, transparent corners, blocked network, no leftover profile.
// Part 2 is skipped when no browser is installed or a reel render holds C:\tmp\reel-render.lock.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { ensureDataDirs, paths } from '../src/config.js';
import { registry } from '../src/moves/registry.js';
import { move } from '../src/moves/lib/count-up-3d.js';
import { cacheHit } from '../src/moves/cache.js';
import { MOVES_FPS } from '../src/moves/engine-svg.js';
import { locateBrowser, launchBrowser, browserLaunchArgs } from '../src/media/cdp.js';
import {
  HTML_FPS, MAX_HTML_FRAMES, MAX_DURATION, html3dEnabled, htmlMoveHash, htmlFramePlan, htmlFrameTimes, countHtmlFrames, renderHtmlFrames, ensureHtmlMoveFrames,
} from '../src/moves/engine-html.js';
import { ORIGIN, resolveAsset, stageFingerprint, stageFingerprintOf, HTML_DIR } from '../src/moves/html/assets.js';
import { installRequestGate, openHtmlBrowser, HTML_BROWSER_ARGS, PAGE_LOAD_TIMEOUT_MS } from '../src/moves/html/session.js';
import { normaliseSceneDesc } from '../src/moves/html/scene-desc.js';
import { pngInfo, decodePngRgba, alphaAt } from '../src/moves/png-probe.js';

const ROOT = path.join(import.meta.dirname, '..');
const SIZE = move.size({});
const PARAMS = { from: 0, to: 0.24, decimals: 2, unit: 'Wh' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ON = { moves: { html3d: true } };
const OFF = { moves: { html3d: false } };

registry.register(move);

// ── a fake browser: same CDP calls as the real one, PNG bytes made in Node ─────

function makePng(w, h, seed) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(h * stride);
  raw[1] = seed & 255; raw[2] = (seed >> 8) & 255; raw[4] = 255;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

function fakeBrowser(opts = {}) {
  const state = { launches: 0, closes: 0, frames: [], inits: [], calls: [], profileOpen: false };
  let size = { width: SIZE.w, height: SIZE.h };
  const listeners = new Map();
  const cdp = {
    timeoutMs: 30_000,
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); },
    once() { return Promise.resolve({}); },
    async send(method, params = {}) {
      state.calls.push(method);
      if (method === 'Target.createTarget') return { targetId: 'T1' };
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') return { result: { objectId: 'obj-1' } };
      if (method === 'Runtime.callFunctionOn') {
        const fn = params.functionDeclaration;
        const arg = params.arguments?.[0]?.value;
        if (/this\.init/.test(fn)) { state.inits.push(arg); size = { width: arg.width, height: arg.height }; return { result: { value: { renderer: 'FAKE GL', three: '186' } } }; }
        if (/this\.frame/.test(fn)) {
          const n = state.frames.length;
          if (opts.hangAtFrame === n) return new Promise(() => {});
          if (opts.failAtFrame === n) return { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom in the page' } } };
          opts.onFrame?.(n, arg);
          state.frames.push(arg);
          const png = makePng(opts.wrongSize ? 10 : size.width, opts.wrongSize ? 10 : size.height, n + 1);
          return { result: { value: png.toString('base64') } };
        }
        if (/fetch/.test(fn)) return { result: { value: 'BLOCKED' } };
      }
      return {};
    },
  };
  const launch = async () => {
    state.launches += 1;
    if (opts.launchFails) throw new Error('no browser started');
    state.profileOpen = true;
    return { cdp, bin: 'fake', async close() { state.closes += 1; state.profileOpen = false; if (opts.closeThrows) throw new Error('close failed'); } };
  };
  return { launch, state };
}

function scratch(t, prefix = 'c3d-') {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.tmp, prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function instanceFor(mod = move, d = 1.0, params = PARAMS, style = {}) {
  const hash = htmlMoveHash(mod, params, mod.size(params), style, d);
  return { uid: 'u1', move: mod.id, version: mod.version, hash, params, spans: mod.spans(d, params), start: 0, end: d };
}

// ── vendored files and the page ────────────────────────────────────────────────

test('the vendored three.js r186 files match the SHA256 values recorded in the README', () => {
  const dir = path.join(HTML_DIR, 'vendor');
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  assert.match(readme, /three@0\.186\.0/);
  const rows = [...readme.matchAll(/\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|/g)];
  assert.ok(rows.length >= 7, `README lists ${rows.length} files`);
  for (const [, file, hash] of rows) assert.equal(sha(fs.readFileSync(path.join(dir, file))), hash, file);
  assert.match(readme, /bd68159ee0b8d10fe24b9daa2e32f19686f9d8269a79dc8d44203a66298bfa2f/); // the font
  assert.ok(fs.existsSync(path.join(dir, 'three', 'LICENSE')));
  assert.match(fs.readFileSync(path.join(dir, 'three', 'LICENSE'), 'utf8'), /MIT|Permission is hereby granted/);
});

test('no new runtime dependency: package.json does not list three', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@anthropic-ai/sdk', '@expo-google-fonts/inter', '@expo-google-fonts/noto-sans-devanagari', '@resvg/resvg-js', 'fast-xml-parser', 'kokoro-js', 'opentype.js', 'zod']);
  assert.equal(pkg.devDependencies, undefined);
});

test('vendored size stays small (the three module pair is the only large file)', () => {
  let total = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else total += fs.statSync(p).size; } };
  walk(path.join(HTML_DIR, 'vendor'));
  assert.ok(total < 2_500_000, `vendored ${total} bytes`);
});

test('stage.js and stage.html: no clocks, no randomness, no network, no markup from strings, no remote URL', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const js = strip(fs.readFileSync(path.join(HTML_DIR, 'stage.js'), 'utf8'));
  const html = fs.readFileSync(path.join(HTML_DIR, 'stage.html'), 'utf8');
  const banned = [
    [/\bDate\b/, 'Date'], [/Math\.random/, 'Math.random'], [/\bfetch\b/, 'fetch'], [/XMLHttpRequest|WebSocket|sendBeacon|EventSource/, 'network API'],
    [/\beval\s*\(|new Function\b|\bimport\s*\(/, 'dynamic code'], [/innerHTML|outerHTML|insertAdjacentHTML|document\.write/, 'markup from strings'],
    [/requestAnimationFrame|setAnimationLoop|setTimeout|setInterval/, 'free-running loop or timer'], [/\bperformance\s*\./, 'performance clock'],
    [/new THREE\.Clock|new THREE\.Timer|\.getDelta\b/, 'three clock'], [/localStorage|sessionStorage|indexedDB|document\.cookie/, 'storage'],
  ];
  for (const [re, label] of banned) assert.doesNotMatch(js, re, `stage.js uses ${label}`);
  assert.doesNotMatch(html, /https?:\/\/(?!asm-moves\.invalid)/, 'stage.html names a remote address');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'stage.html has an inline event handler');
  assert.doesNotMatch(html, /<script(?![^>]*(type="module"|type="importmap"))[^>]*>/i, 'stage.html has a classic script');
});

// ── the allow-list gate: the page may load only these files ───────────────────

test('resolveAsset: only exact files on the private origin are served', () => {
  for (const p of ['/stage.html', '/stage.js', '/vendor/three/three.module.js', '/vendor/three/three.core.js', '/vendor/three/addons/environments/RoomEnvironment.js']) {
    const r = resolveAsset(`${ORIGIN}${p}`);
    assert.ok(r, p);
    assert.ok(path.resolve(r.file).startsWith(path.resolve(HTML_DIR) + path.sep), `${p} is inside src/moves/html`);
    assert.ok(fs.existsSync(r.file), `${p} exists`);
    assert.match(r.type, /^text\/(html|javascript)/);
  }
  const refused = [
    'https://example.com/stage.js', 'http://asm-moves.invalid/stage.js', `${ORIGIN}:8443/stage.js`, `${ORIGIN}/stage.js?x=1`, `${ORIGIN}/stage.js#a`,
    `${ORIGIN}/../package.json`, `${ORIGIN}/vendor/three/../../../../package.json`, `${ORIGIN}/vendor/%2e%2e/%2e%2e/package.json`, `${ORIGIN}/vendor/three/README.md`,
    `${ORIGIN}/favicon.ico`, `${ORIGIN}/`, 'file:///C:/Windows/win.ini', 'data:text/javascript,alert(1)', 'blob:https://asm-moves.invalid/x', 'ws://127.0.0.1:1/', 'not a url', '', null, undefined, 42,
  ];
  for (const u of refused) assert.equal(resolveAsset(u), null, String(u));
});

test('request gate: allowed files are answered from disk, every other request fails, nothing continues to the network', async () => {
  const sent = [];
  const handlers = new Set();
  const cdp = { on: (ev, fn) => { assert.equal(ev, 'Fetch.requestPaused'); handlers.add(fn); return () => handlers.delete(fn); }, send: async (m, p, sid) => { sent.push({ m, p, sid }); return {}; } };
  const net = { served: 0, blocked: [] };
  const off = installRequestGate(cdp, 'S1', net);
  const fire = (url, sid = 'S1') => { for (const h of handlers) h({ requestId: `r-${url}`, request: { url } }, sid); };
  fire(`${ORIGIN}/stage.js`);
  fire('https://example.com/a.js');
  fire('http://127.0.0.1:9/x');
  fire('file:///C:/Windows/win.ini');
  fire(`${ORIGIN}/stage.js`, 'OTHER-TAB');
  await new Promise((r) => setImmediate(r));
  const methods = sent.map((s) => s.m);
  assert.equal(methods.filter((m) => m === 'Fetch.fulfillRequest').length, 1);
  assert.equal(methods.filter((m) => m === 'Fetch.failRequest').length, 3);
  assert.equal(methods.filter((m) => m === 'Fetch.continueRequest').length, 0, 'no request is ever continued');
  const ok = sent.find((s) => s.m === 'Fetch.fulfillRequest');
  assert.equal(ok.p.responseCode, 200);
  assert.match(ok.p.responseHeaders.find((h) => h.name === 'Content-Type').value, /javascript/);
  assert.equal(Buffer.from(ok.p.body, 'base64').toString('utf8'), fs.readFileSync(path.join(HTML_DIR, 'stage.js'), 'utf8'));
  assert.ok(sent.filter((s) => s.m === 'Fetch.failRequest').every((s) => s.p.errorReason === 'BlockedByClient'));
  assert.equal(net.served, 1);
  assert.equal(net.blocked.length, 3);
  off();
  assert.equal(handlers.size, 0);
});

test('request gate: the list of blocked addresses is capped so a runaway page cannot grow memory', async () => {
  const handlers = new Set();
  const cdp = { on: (ev, fn) => { handlers.add(fn); return () => handlers.delete(fn); }, send: async () => ({}) };
  const net = { served: 0, blocked: [] };
  installRequestGate(cdp, 'S1', net);
  for (let i = 0; i < 500; i += 1) for (const h of handlers) h({ requestId: `r${i}`, request: { url: `https://x.example/${'a'.repeat(1000)}${i}` } }, 'S1');
  assert.ok(net.blocked.length <= 50);
  assert.ok(net.blocked.every((u) => u.length <= 200));
  assert.equal(net.blockedCount, 500);
});

// ── the scene description that goes to the page ───────────────────────────────

const GOOD = () => ({ scene: 'number-slab', label: '0.24 Wh', fitLabel: '0.24 Wh', pose: { rotX: 0, rotY: -0.1, rotZ: 0, scale: 1, y: 0 }, colors: { slab: '#0B1226', text: '#F5F7FF', rim: '#22D3EE' } });

test('scene description: a good one passes and comes back as a new plain object', () => {
  const input = GOOD();
  const out = normaliseSceneDesc(input);
  assert.deepEqual(out, input);
  assert.notEqual(out, input);
  assert.notEqual(out.pose, input.pose);
});

test('scene description: unknown keys are dropped, control characters stripped, text stays text', () => {
  const out = normaliseSceneDesc({ ...GOOD(), label: '1,20,\u0000000\u0007', fitLabel: '1,20,000', html: '<script>x</script>', __proto__: { evil: 1 }, pose: { ...GOOD().pose, extra: 1 } });
  assert.equal(out.label, '1,20,000');
  assert.equal('html' in out, false);
  assert.equal('extra' in out.pose, false);
  assert.equal(out.evil, undefined);
  assert.equal(normaliseSceneDesc({ ...GOOD(), label: '<img src=x onerror=alert(1)>', fitLabel: '<img src=x onerror=alert(1)>' }).label, '<img src=x onerror=alert(1)>'); // data, never HTML: the page draws glyphs
});

test('scene description: bad input is refused with a clear error', () => {
  const bad = [
    null, 'x', [], {}, { ...GOOD(), scene: 'other' }, { ...GOOD(), label: '' }, { ...GOOD(), label: 'x'.repeat(41) }, { ...GOOD(), fitLabel: 5 },
    { ...GOOD(), pose: null }, { ...GOOD(), pose: { ...GOOD().pose, scale: NaN } }, { ...GOOD(), pose: { ...GOOD().pose, rotY: Infinity } },
    { ...GOOD(), pose: { ...GOOD().pose, scale: 99 } }, { ...GOOD(), pose: { ...GOOD().pose, rotX: 'a' } },
    { ...GOOD(), colors: { ...GOOD().colors, rim: 'red' } }, { ...GOOD(), colors: { ...GOOD().colors, rim: 'url(javascript:1)' } }, { ...GOOD(), colors: null },
  ];
  for (const b of bad) assert.throws(() => normaliseSceneDesc(b), (e) => e.code === 'validation_failed', JSON.stringify(b));
});

// ── hash, frame times, settings ───────────────────────────────────────────────

test('the engine renders at the same 30 fps as the SVG engine', () => {
  assert.equal(HTML_FPS, 30);
  assert.equal(HTML_FPS, MOVES_FPS);
});

test('htmlMoveHash: same inputs same hash; version, params, size, style, duration and stage code all change it', () => {
  const base = htmlMoveHash(move, PARAMS, SIZE, {}, 2);
  assert.match(base, /^[0-9a-f]{40}$/);
  assert.equal(htmlMoveHash(move, PARAMS, SIZE, {}, 2), base);
  assert.notEqual(htmlMoveHash({ ...move, version: move.version + 1 }, PARAMS, SIZE, {}, 2), base, 'move version');
  assert.notEqual(htmlMoveHash(move, { ...PARAMS, to: 0.25 }, SIZE, {}, 2), base, 'params');
  assert.notEqual(htmlMoveHash(move, PARAMS, { w: 540, h: 300 }, {}, 2), base, 'size');
  assert.notEqual(htmlMoveHash(move, PARAMS, SIZE, { accent: '#112233' }, 2), base, 'style');
  assert.notEqual(htmlMoveHash(move, PARAMS, SIZE, {}, 3), base, 'duration');
  assert.notEqual(htmlMoveHash(move, PARAMS, SIZE, {}, 2, 'another-stage'), base, 'stage code');
});

test('stage fingerprint follows the stage code and the three.js revision', () => {
  const a = stageFingerprintOf({ html: '<a>', js: 'one', three: '186' });
  assert.equal(stageFingerprintOf({ html: '<a>', js: 'one', three: '186' }), a);
  assert.notEqual(stageFingerprintOf({ html: '<a>', js: 'two', three: '186' }), a);
  assert.notEqual(stageFingerprintOf({ html: '<b>', js: 'one', three: '186' }), a);
  assert.notEqual(stageFingerprintOf({ html: '<a>', js: 'one', three: '187' }), a);
  assert.match(stageFingerprint(), /^[0-9a-f]{40}$/);
  assert.equal(stageFingerprint(), stageFingerprint());
});

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('frame plan: draws the frames inside the spans (and frame 0), then one hold frame', () => {
  assert.deepEqual(htmlFramePlan(2, [[0, 0.3]]), { drawn: range(0, 9), length: 11 });
  const times = htmlFrameTimes(2, [[0, 0.3]]);
  assert.equal(times.length, 10);
  assert.equal(times[0], 0);
  assert.ok(Math.abs(times.at(-1) - 0.3) < 1e-9);
  assert.equal(countHtmlFrames({ start: 0, end: 2, spans: [[0, 0.3]] }), 11);
  assert.deepEqual(htmlFramePlan(2, []), { drawn: [0], length: 1 });
  assert.equal(countHtmlFrames({ start: 0, end: 2, spans: [] }), 1);
});

test('frame plan: the picture is carried through a gap between spans, so the timeline is kept', () => {
  // 1 s clip: moves 0..0.2 s, still until 0.5 s, moves 0.5..0.6 s, then still to the end (the end is the hold)
  assert.deepEqual(htmlFramePlan(1, [[0, 0.2], [0.5, 0.6]]), { drawn: [...range(0, 6), ...range(15, 18)], length: 20 });
  // nothing moves before 0.5 s: frame 0 is still drawn (the picture to carry), then 15..18
  assert.deepEqual(htmlFramePlan(1, [[0.5, 0.6]]), { drawn: [0, ...range(15, 18)], length: 20 });
  assert.equal(countHtmlFrames({ start: 2, end: 3, spans: [[0, 0.2], [0.5, 0.6]] }), 20);
});

test('html3dEnabled: off unless moves.html3d is exactly true', () => {
  assert.equal(html3dEnabled(ON), true);
  for (const s of [OFF, {}, null, undefined, { moves: {} }, { moves: { html3d: 'true' } }, { moves: { html3d: 1 } }]) assert.equal(html3dEnabled(s), false, JSON.stringify(s));
});

// ── rendering with the fake browser ────────────────────────────────────────────

test('renderHtmlFrames: writes mv_<hash>_%04d.png for the span frames plus one hold, every frame asked at t = i/30 inside a span', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const inst = instanceFor();
  const { files, framesDrawn } = await renderHtmlFrames(inst, dir, {}, { launch: fake.launch });
  assert.equal(files.length, countHtmlFrames(inst));
  assert.equal(framesDrawn, files.length - 1);
  assert.equal(framesDrawn, fake.state.frames.length);
  files.forEach((f, i) => assert.equal(path.basename(f), `mv_${inst.hash}_${String(i).padStart(4, '0')}.png`));
  assert.deepEqual(fs.readdirSync(dir).sort(), files.map((f) => path.basename(f)).sort());
  const times = htmlFrameTimes(1.0, inst.spans);
  assert.equal(fake.state.frames.length, times.length);
  fake.state.frames.forEach((desc, i) => assert.deepEqual(desc, normaliseSceneDesc(move.frame(times[i], 1.0, PARAMS, {}))));
  // the last file is the hold: a copy of the last drawn frame
  assert.deepEqual(fs.readFileSync(files.at(-1)), fs.readFileSync(files.at(-2)));
  assert.notDeepEqual(fs.readFileSync(files[0]), fs.readFileSync(files[1]));
  assert.equal(fake.state.launches, 1);
  assert.equal(fake.state.closes, 1);
  assert.deepEqual(fake.state.inits[0].width, SIZE.w);
  assert.ok(fake.state.inits[0].fontJson?.glyphs, 'the font goes in as data');
});

test('renderHtmlFrames: a still hold between two spans keeps its place in the sequence (file i is time i/30)', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const d = 3;
  const inst = instanceFor(move, d); // count-up-3d: entrance + count, a still hold, then the exit
  const plan = htmlFramePlan(d, inst.spans);
  const firstGapIdx = plan.drawn.find((v, k) => plan.drawn[k + 1] > v + 1) + 1;
  const lastGapIdx = plan.drawn.find((v, k) => plan.drawn[k - 1] < v - 1) - 1;
  assert.ok(lastGapIdx - firstGapIdx > 20, 'a 3 s clip has a long still hold');
  const { files, framesDrawn } = await renderHtmlFrames(inst, dir, {}, { launch: fake.launch });
  assert.equal(files.length, plan.length);
  assert.equal(files.length, d * 30 + 1, '90 pictures for 3 s plus the one hold');
  assert.equal(framesDrawn, plan.drawn.length);
  assert.ok(framesDrawn < 70, `only the moving frames are drawn (${framesDrawn})`);
  assert.equal(fake.state.frames.length, framesDrawn);
  const bytes = (i) => fs.readFileSync(files[i]);
  for (let i = firstGapIdx; i <= lastGapIdx; i += 1) assert.deepEqual(bytes(i), bytes(firstGapIdx - 1), `frame ${i} carries the picture of frame ${firstGapIdx - 1}`);
  assert.notDeepEqual(bytes(lastGapIdx + 1), bytes(lastGapIdx), 'the exit starts right after the hold');
  assert.notDeepEqual(bytes(firstGapIdx - 1), bytes(firstGapIdx - 2), 'the count moved until the gap');
  assert.deepEqual(bytes(files.length - 1), bytes(files.length - 2), 'the last file is the hold copy');
});

test('renderHtmlFrames: with no span frames the t=0 picture is the one hold frame', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const inst = { ...instanceFor(), spans: [] };
  const { files, framesDrawn } = await renderHtmlFrames(inst, dir, {}, { launch: fake.launch });
  assert.equal(files.length, 1);
  assert.equal(framesDrawn, 1);
  assert.equal(countHtmlFrames(inst), 1);
});

test('renderHtmlFrames: refuses bad input before any browser starts', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const ok = instanceFor();
  const cases = [
    [{ ...ok, end: 0.1 }, /duration/i],
    [{ ...ok, end: 31 }, /duration/i],
    [{ ...ok, start: NaN }, /duration|time/i],
    [{ ...ok, move: 'count-up', version: 3 }, /./],
    [{ ...ok, move: 'nope' }, /not registered/],
    [{ ...ok, params: { to: 'x' } }, /to/],
    [{ ...ok, params: { to: 1, unit: '₹' } }, /unit/],
    [{ ...ok, hash: '../../x' }, /hash/],
    [{ ...ok, hash: 'a'.repeat(41) }, /hash/],
    [{ ...ok, start: 0, end: 30.01, spans: [[0, 30.01]] }, /duration/],
  ];
  for (const [inst, re] of cases) {
    await assert.rejects(renderHtmlFrames(inst, dir, {}, { launch: fake.launch }), (e) => re.test(e.message), JSON.stringify(inst).slice(0, 80));
  }
  assert.equal(fake.state.launches, 0);
  assert.equal(MAX_HTML_FRAMES, MAX_DURATION * HTML_FPS + 1, 'the cap is the longest clip plus its one hold frame');
  assert.deepEqual(fs.readdirSync(dir), []);
});

// Review fix M2: MAX_DURATION (30 s) passed the duration check but a clip between about 29.967 s and 30 s plans 901
// files (900 pictures + the hold frame), which the old cap of 900 refused with "too many frames".
const wholeClip = (d) => ({ ...instanceFor(move, d), spans: [[0, d]] });

test('frame cap: no accepted duration plans more files than MAX_HTML_FRAMES (29.9 s .. 30 s in 1 ms steps)', () => {
  for (let ms = 29_900; ms <= 30_000; ms += 1) {
    const d = ms / 1000;
    const files = countHtmlFrames(wholeClip(d));
    assert.ok(files <= MAX_HTML_FRAMES, `${d} s plans ${files} files, cap ${MAX_HTML_FRAMES}`);
  }
});

test('duration boundary: 29.96, 29.97 and 30 s get as far as the browser; 30.01 s is refused for its duration', async (t) => {
  const dir = scratch(t);
  for (const d of [29.96, 29.97, 30]) {
    const fake = fakeBrowser({ launchFails: true });
    await assert.rejects(
      renderHtmlFrames(wholeClip(d), dir, {}, { launch: fake.launch }),
      (e) => /no browser started/.test(e.message) && !/too many frames|duration/.test(e.message),
      `${d} s`,
    );
    assert.equal(fake.state.launches, 1, `${d} s must reach the browser`);
  }
  const fake = fakeBrowser();
  await assert.rejects(renderHtmlFrames(wholeClip(30.01), dir, {}, { launch: fake.launch }), (e) => /duration must be between/.test(e.message));
  assert.equal(fake.state.launches, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('ensureHtmlMoveFrames: a 30 s clip passes the same checks as renderHtmlFrames (it is not refused for frames)', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser({ launchFails: true });
  await assert.rejects(
    ensureHtmlMoveFrames(wholeClip(29.97), dir, {}, { settings: ON, launch: fake.launch }),
    (e) => /no browser started/.test(e.message),
  );
  assert.equal(fake.state.launches, 1);
});

test('renderHtmlFrames: a page that errors mid-way rejects, closes the browser once, removes the half-written frames', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser({ failAtFrame: 3 });
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch }), /boom in the page/);
  assert.equal(fake.state.closes, 1);
  assert.equal(fake.state.profileOpen, false);
  assert.deepEqual(fs.readdirSync(dir), [], 'no partial sequence is left');
});

test('renderHtmlFrames: a picture of the wrong size is refused', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser({ wrongSize: true });
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch }), /size/i);
  assert.equal(fake.state.closes, 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('renderHtmlFrames: a page that never answers times out, the browser is closed, frames removed', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser({ hangAtFrame: 2 });
  const started = Date.now();
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch, timeoutMs: 150 }), (e) => e.code === 'html_timeout');
  assert.ok(Date.now() - started < 3000, 'gave up quickly');
  assert.equal(fake.state.closes, 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('renderHtmlFrames: abort stops between frames, closes the browser once, removes frames', async (t) => {
  const dir = scratch(t);
  const ctl = new AbortController();
  const fake = fakeBrowser({ onFrame: (n) => { if (n === 2) ctl.abort(); } });
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch, signal: ctl.signal }), (e) => e.code === 'html_aborted');
  assert.ok(fake.state.frames.length <= 4, `kept drawing after abort: ${fake.state.frames.length}`);
  assert.equal(fake.state.closes, 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('renderHtmlFrames: abort while the page is busy returns at once', async (t) => {
  const dir = scratch(t);
  const ctl = new AbortController();
  const fake = fakeBrowser({ hangAtFrame: 1 });
  setTimeout(() => ctl.abort(), 60);
  const started = Date.now();
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch, signal: ctl.signal, timeoutMs: 60_000 }), (e) => e.code === 'html_aborted');
  assert.ok(Date.now() - started < 3000);
  assert.equal(fake.state.closes, 1);
});

test('renderHtmlFrames: already aborted, nothing starts', async (t) => {
  const dir = scratch(t);
  const ctl = new AbortController();
  ctl.abort();
  const fake = fakeBrowser();
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch, signal: ctl.signal }), (e) => e.code === 'html_aborted');
  assert.equal(fake.state.launches, 0);
});

test('renderHtmlFrames: a browser that will not start gives a clear error, and a failing close never hides the real error', async (t) => {
  const dir = scratch(t);
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fakeBrowser({ launchFails: true }).launch }), /no browser started/);
  const fake = fakeBrowser({ failAtFrame: 0, closeThrows: true });
  await assert.rejects(renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch }), /boom in the page/);
  assert.equal(fake.state.closes, 1);
});

test('renderHtmlFrames: finishing normally also closes the browser exactly once', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  await renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch });
  assert.equal(fake.state.closes, 1);
  assert.equal(fake.state.profileOpen, false);
});

// ── the cache-aware entry: gated by the setting ───────────────────────────────

test('ensureHtmlMoveFrames: with moves.html3d off nothing starts and nothing is written', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  await assert.rejects(ensureHtmlMoveFrames(instanceFor(), dir, {}, { settings: OFF, launch: fake.launch }), (e) => e.code === 'html3d_off');
  await assert.rejects(ensureHtmlMoveFrames(instanceFor(), dir, {}, { launch: fake.launch }), (e) => e.code === 'html3d_off');
  assert.equal(fake.state.launches, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('ensureHtmlMoveFrames: second call is a cache hit with 0 frames drawn and no browser', async (t) => {
  const dir1 = scratch(t);
  const dir2 = scratch(t);
  const fake = fakeBrowser();
  const inst = instanceFor(move, 0.9, { ...PARAMS, to: 0.31 });
  assert.equal(cacheHit(inst.hash), false);
  const first = await ensureHtmlMoveFrames(inst, dir1, {}, { settings: ON, launch: fake.launch });
  assert.equal(first.cached, false);
  assert.ok(first.framesDrawn > 0);
  assert.equal(cacheHit(inst.hash), true);
  const second = await ensureHtmlMoveFrames(inst, dir2, {}, { settings: ON, launch: async () => { throw new Error('the browser must not start on a cache hit'); } });
  assert.equal(second.cached, true);
  assert.equal(second.framesDrawn, 0);
  assert.equal(second.files.length, first.files.length);
  for (const f of second.files) {
    const st = fs.lstatSync(f);
    assert.equal(st.isSymbolicLink(), false);
    assert.ok(st.nlink >= 2, 'hard-linked from the cache');
  }
  assert.deepEqual(fs.readdirSync(dir2).sort(), fs.readdirSync(dir1).sort());
});

test('ensureHtmlMoveFrames: a new move version has a new hash, so it renders again', async (t) => {
  const dirA = scratch(t);
  const dirB = scratch(t);
  const params = { ...PARAMS, to: 0.77 };
  const v2 = { ...move, version: move.version + 1 };
  registry.register(v2);
  const fake = fakeBrowser();
  const a = instanceFor(move, 0.9, params);
  const b = instanceFor(v2, 0.9, params);
  assert.notEqual(a.hash, b.hash);
  await ensureHtmlMoveFrames(a, dirA, {}, { settings: ON, launch: fake.launch });
  const r = await ensureHtmlMoveFrames(b, dirB, {}, { settings: ON, launch: fake.launch });
  assert.equal(r.cached, false);
  assert.ok(r.framesDrawn > 0);
  assert.equal(fake.state.launches, 2);
});

test('ensureHtmlMoveFrames: a failed render stores nothing in the cache', async (t) => {
  const dir = scratch(t);
  const inst = instanceFor(move, 0.9, { ...PARAMS, to: 0.55 });
  await assert.rejects(ensureHtmlMoveFrames(inst, dir, {}, { settings: ON, launch: fakeBrowser({ failAtFrame: 2 }).launch }));
  assert.equal(cacheHit(inst.hash), false);
});

// ── PNG helpers ───────────────────────────────────────────────────────────────

test('png probe: size, alpha at a pixel, and a refusal of anything that is not an RGBA8 PNG', () => {
  const png = makePng(40, 20, 7);
  assert.deepEqual(pngInfo(png), { w: 40, h: 20, depth: 8, colorType: 6 });
  const img = decodePngRgba(png);
  assert.equal(img.w, 40);
  assert.equal(alphaAt(img, 0, 0), 255);
  assert.equal(alphaAt(img, 39, 19), 0);
  assert.throws(() => pngInfo(Buffer.from('not a png')), /PNG/);
  assert.throws(() => pngInfo(Buffer.alloc(0)), /PNG/);
});

test('png probe: all five row filters (none, sub, up, average, paeth) decode to the original pixels', () => {
  const w = 3;
  const rows = [0, 1, 2, 3, 4].map((y) => Uint8Array.from({ length: w * 4 }, (_, x) => (y * 53 + x * 29 + (x % 4 === 3 ? 100 : 0)) & 255));
  const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  const filtered = rows.map((row, f) => {
    const prev = f ? rows[f - 1] : new Uint8Array(w * 4);
    const out = Buffer.alloc(w * 4 + 1);
    out[0] = f;
    row.forEach((v, x) => {
      const a = x >= 4 ? row[x - 4] : 0; const b = prev[x]; const c = x >= 4 ? prev[x - 4] : 0;
      const sub = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0;
      out[x + 1] = (v - sub) & 255;
    });
    return out;
  });
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(rows.length, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(filtered))), chunk('IEND', Buffer.alloc(0))]);
  const img = decodePngRgba(png);
  assert.deepEqual([...img.rgba], rows.flatMap((r) => [...r]));
  // a PNG that is not 8-bit RGBA is refused
  const gray = Buffer.from(png); gray[25] = 0;
  assert.throws(() => decodePngRgba(gray), /RGBA/);
});

test('an instance without its spans gets them from the move (the plan and the count agree)', () => {
  const inst = { uid: 'u', move: move.id, version: move.version, params: PARAMS, start: 4, end: 7 };
  assert.equal(countHtmlFrames(inst), htmlFramePlan(3, move.spans(3, { ...move.defaults, ...PARAMS })).length);
  assert.equal(countHtmlFrames(inst), 91);
});

// ── the real browser ──────────────────────────────────────────────────────────

const LOCK = 'C:\\tmp\\reel-render.lock';
const skipReal = process.env.ASM_SKIP_BROWSER_TESTS ? 'ASM_SKIP_BROWSER_TESTS is set'
  : !locateBrowser() ? 'no Edge, Chrome or Chromium installed'
    : fs.existsSync(LOCK) ? `a reel render holds ${LOCK}`
      : false;
const profiles = () => { try { return fs.readdirSync(paths.tmp).filter((n) => n.startsWith('browser-')).length; } catch { return 0; } };
const descAt = (tSec, d = 1.0) => normaliseSceneDesc(move.frame(tSec, d, PARAMS, { accent: '#22D3EE' }));

test('real browser: the same frame asked twice, or in another order, or in another browser, is the same picture', { skip: skipReal, timeout: 120_000 }, async () => {
  const before = profiles();
  const h1 = await openHtmlBrowser({ width: SIZE.w, height: SIZE.h });
  let first;
  try {
    const tab = await h1.openTab();
    assert.ok(tab.info.renderer, 'the page reports its GL renderer');
    assert.equal(tab.info.three, '186');
    const a1 = await tab.render(descAt(0.5));
    const b1 = await tab.render(descAt(0.9));
    const a2 = await tab.render(descAt(0.5));
    assert.equal(sha(a1), sha(a2), 'same t twice');
    assert.notEqual(sha(a1), sha(b1), 'different t differs');
    first = { a: sha(a1), b: sha(b1) };
  } finally { await h1.close(); }
  const h2 = await openHtmlBrowser({ width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h2.openTab();
    const b = await tab.render(descAt(0.9)); // other order, fresh browser
    const a = await tab.render(descAt(0.5));
    assert.equal(sha(a), first.a);
    assert.equal(sha(b), first.b);
  } finally { await h2.close(); }
  assert.equal(profiles(), before, 'no browser profile is left behind');
});

test('real browser: transparent corners, solid centre, exact size', { skip: skipReal, timeout: 120_000 }, async () => {
  const h = await openHtmlBrowser({ width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h.openTab();
    const png = await tab.render(descAt(0.6));
    assert.deepEqual([pngInfo(png).w, pngInfo(png).h], [SIZE.w, SIZE.h]);
    const img = decodePngRgba(png);
    for (const [x, y] of [[0, 0], [SIZE.w - 1, 0], [0, SIZE.h - 1], [SIZE.w - 1, SIZE.h - 1]]) assert.equal(alphaAt(img, x, y), 0, `corner ${x},${y}`);
    assert.equal(alphaAt(img, SIZE.w / 2, SIZE.h / 2), 255, 'the slab is solid in the middle');
  } finally { await h.close(); }
});

test('real browser: every request outside the allow-list is refused; a normal render makes none', { skip: skipReal, timeout: 120_000 }, async () => {
  const h = await openHtmlBrowser({ width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h.openTab();
    await tab.render(descAt(0.4));
    assert.equal(tab.net.blocked.length, 0, `unexpected requests: ${tab.net.blocked.join(', ')}`);
    assert.ok(tab.net.served >= 8, 'the page loaded its own files');
    for (const url of ['https://example.com/x.js', 'http://127.0.0.1:9/', 'file:///C:/Windows/win.ini']) assert.equal(await tab.probe(url), 'BLOCKED', url);
    // the two web addresses reach the gate and are refused there; the browser itself refuses file: from a web page
    // before the gate sees it
    assert.deepEqual(tab.net.blocked, ['https://example.com/x.js', 'http://127.0.0.1:9/']);
    assert.equal(tab.net.blockedCount, 2);
  } finally { await h.close(); }
});

test('real browser: a full move render writes the sequence, the cache serves the second call, no profile is left', { skip: skipReal, timeout: 180_000 }, async (t) => {
  const dir1 = scratch(t);
  const dir2 = scratch(t);
  const before = profiles();
  const params = { ...PARAMS, to: 0.42 };
  const inst = instanceFor(move, 1.0, params, { accent: '#3A5BFF' });
  const first = await ensureHtmlMoveFrames(inst, dir1, { accent: '#3A5BFF' }, { settings: ON });
  assert.equal(first.cached, false);
  assert.equal(first.files.length, countHtmlFrames(inst));
  for (const f of first.files) {
    const info = pngInfo(fs.readFileSync(f));
    assert.deepEqual([info.w, info.h], [SIZE.w, SIZE.h]);
  }
  assert.notEqual(sha(fs.readFileSync(first.files[0])), sha(fs.readFileSync(first.files.at(-1))), 'the move animates');
  assert.equal(profiles(), before);
  const second = await ensureHtmlMoveFrames(inst, dir2, { accent: '#3A5BFF' }, { settings: ON });
  assert.equal(second.cached, true);
  assert.equal(second.framesDrawn, 0);
});

test('real browser: abort in the middle closes the browser and removes the profile and the frames', { skip: skipReal, timeout: 120_000 }, async (t) => {
  const dir = scratch(t);
  const before = profiles();
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 2500);
  const inst = instanceFor(move, 10, PARAMS);
  const spans = [[0, 10]];
  await assert.rejects(renderHtmlFrames({ ...inst, spans }, dir, {}, { signal: ctl.signal }), (e) => e.code === 'html_aborted');
  assert.equal(profiles(), before);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// ── review fix L1 (security): the Fetch gate covers http/https/fetch, not WebSocket or WebRTC ───────────────────────

const START_ARGS = (profile) => [
  '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
  '--disable-component-update', '--disable-default-apps', '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
];

test('browserLaunchArgs: every existing launch keeps its exact command line; extra args go just before the start page', () => {
  const plain = browserLaunchArgs({ profile: 'P', width: 900, height: 1000 });
  assert.deepEqual(plain, [...START_ARGS('P'), '--mute-audio', '--hide-scrollbars', '--window-size=900,1000', 'about:blank']);
  const proxied = browserLaunchArgs({ profile: 'P', width: 10, height: 20, proxyPort: 4321 });
  assert.deepEqual(proxied, [
    ...START_ARGS('P'), '--proxy-server=http://127.0.0.1:4321', '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--mute-audio', '--hide-scrollbars', '--window-size=10,20', 'about:blank',
  ]);
  const extra = browserLaunchArgs({ profile: 'P', width: 10, height: 20, extraArgs: ['--one', '--two'] });
  assert.deepEqual(extra, [...START_ARGS('P'), '--mute-audio', '--hide-scrollbars', '--window-size=10,20', '--one', '--two', 'about:blank']);
});

test('the 3D launch (and only it) switches name lookups off and bans non-proxied WebRTC UDP', async () => {
  const want = ['--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
  assert.deepEqual([...HTML_BROWSER_ARGS], want);
  const seen = [];
  const launch = async (o) => { seen.push(o); return { cdp: {}, async close() {} }; };
  const h = await openHtmlBrowser({ launch, width: 11, height: 22 });
  assert.deepEqual(seen[0], { width: 11, height: 22, extraArgs: want });
  await h.close();
  for (const flag of want) assert.ok(!browserLaunchArgs({ profile: 'P' }).includes(flag), `${flag} is not in the default command line`);
});

/** A local TCP listener that counts every connection made to it. */
async function connectionCounter() {
  const hits = { n: 0 };
  const server = net.createServer((sock) => { hits.n += 1; sock.on('error', () => {}); sock.destroy(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { hits, port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('real browser: a page-side WebSocket to a local listener makes no connection, and the render still works', { skip: skipReal, timeout: 120_000 }, async () => {
  const listener = await connectionCounter();
  const h = await openHtmlBrowser({ width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h.openTab();
    assert.ok(tab.info.renderer, 'the page still loads with the extra flags (its own address is answered by the gate, never looked up)');
    const png = await tab.render(descAt(0.5));
    assert.deepEqual([pngInfo(png).w, pngInfo(png).h], [SIZE.w, SIZE.h]);
    assert.equal(await tab.probeSocket(`ws://127.0.0.1:${listener.port}`), 'BLOCKED');
    await pause(400);
    assert.equal(listener.hits.n, 0, 'the listener saw no connection');
    assert.equal(tab.net.blocked.length, 0, 'the page itself needed nothing outside the allow-list');
  } finally { await h.close(); await listener.close(); }
});

test('real browser (control): the same WebSocket from a browser WITHOUT the extra flags does reach the listener', { skip: skipReal, timeout: 120_000 }, async () => {
  const listener = await connectionCounter();
  const h = await openHtmlBrowser({ launch: (o) => launchBrowser({ width: o.width, height: o.height }), width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h.openTab();
    await tab.probeSocket(`ws://127.0.0.1:${listener.port}`);
    await pause(400);
    assert.ok(listener.hits.n >= 1, 'without the flags the gate does not see WebSockets: this is the hole the flags close');
  } finally { await h.close(); await listener.close(); }
});

// ── review fix L6: ensureHtmlMoveFrames does not trust instance.hash ──────────────────────────────────────────────

test('ensureHtmlMoveFrames: a hash that is not the one of this move, settings, style and length is refused (nothing starts, nothing is written)', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const good = instanceFor(move, 0.9, { ...PARAMS, to: 0.61 });
  const wrongStyle = [{ ...good }, { accent: '#FF0000' }];
  const cases = [
    ['made-up hash', { ...good, hash: 'a'.repeat(40) }, {}],
    ['other params', { ...good, params: { ...good.params, to: 0.62 } }, {}],
    ['other length', { ...good, end: 1.2 }, {}],
    ['other style', wrongStyle[0], wrongStyle[1]],
  ];
  for (const [name, inst, style] of cases) {
    await assert.rejects(
      ensureHtmlMoveFrames(inst, dir, style, { settings: ON, launch: fake.launch }),
      (e) => e.code === 'validation_failed' && /hash/.test(e.message),
      name,
    );
  }
  assert.equal(fake.state.launches, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(cacheHit(good.hash), false);
});

test('ensureHtmlMoveFrames: an instance cannot borrow another effect\'s cached frames by claiming its hash', async (t) => {
  const dirA = scratch(t);
  const dirB = scratch(t);
  const fake = fakeBrowser();
  const a = instanceFor(move, 0.9, { ...PARAMS, to: 0.63 });
  await ensureHtmlMoveFrames(a, dirA, {}, { settings: ON, launch: fake.launch });
  assert.equal(cacheHit(a.hash), true);
  const thief = { ...instanceFor(move, 0.9, { ...PARAMS, to: 0.99 }), hash: a.hash }; // other settings, A's hash
  await assert.rejects(
    ensureHtmlMoveFrames(thief, dirB, {}, { settings: ON, launch: fake.launch }),
    (e) => e.code === 'validation_failed' && /hash/.test(e.message),
  );
  assert.deepEqual(fs.readdirSync(dirB), [], 'nothing from A\'s cache was linked into B');
  assert.equal(fake.state.launches, 1);
});

test('ensureHtmlMoveFrames: the right hash still works with settings left to the move\'s defaults', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const params = { to: 0.64 }; // from / decimals / unit come from the defaults
  const merged = { ...move.defaults, ...params };
  const hash = htmlMoveHash(move, merged, move.size(merged), {}, 0.9);
  const inst = { uid: 'u9', move: move.id, version: move.version, hash, params, spans: move.spans(0.9, merged), start: 0, end: 0.9 };
  const r = await ensureHtmlMoveFrames(inst, dir, {}, { settings: ON, launch: fake.launch });
  assert.equal(r.cached, false);
  assert.ok(r.files.length > 1);
});

// ── review fix L7: the stage fingerprint covers the font and every vendored file, not only stage.html / stage.js ─────

test('stageFingerprintOf: the bytes of each vendored file (the three.js module pair, add-ons, font) change the fingerprint', () => {
  const same = { html: '<a>', js: 'one', three: '186' };
  const files = { 'vendor/three/three.module.js': 'module', 'vendor/three/three.core.js': 'core', 'vendor/fonts/helvetiker_bold.typeface.json': '{}' };
  const base = stageFingerprintOf({ ...same, files });
  assert.match(base, /^[0-9a-f]{40}$/);
  assert.equal(stageFingerprintOf({ ...same, files: { ...files } }), base, 'same bytes, same fingerprint');
  assert.notEqual(stageFingerprintOf({ ...same }), base, 'having no vendored files is a different stage');
  for (const rel of Object.keys(files)) {
    assert.notEqual(stageFingerprintOf({ ...same, files: { ...files, [rel]: `${files[rel]} ` } }), base, `one changed byte in ${rel}`);
  }
  assert.notEqual(stageFingerprintOf({ ...same, files: { ...files, 'vendor/three/extra.js': 'x' } }), base, 'an added file');
});

test('computeStageFingerprint: swapping a vendored file (read through an injected reader) changes the hash; the real files are never touched', async () => {
  const { computeStageFingerprint, FINGERPRINT_FILES } = await import('../src/moves/html/assets.js');
  const real = (rel) => fs.readFileSync(path.join(HTML_DIR, rel));
  const base = computeStageFingerprint(real);
  assert.match(base, /^[0-9a-f]{40}$/);
  assert.equal(computeStageFingerprint(real), base);
  assert.equal(stageFingerprint(), base, 'the cached fingerprint is the computed one');
  for (const rel of [
    'vendor/three/three.module.js', 'vendor/three/three.core.js', 'vendor/fonts/helvetiker_bold.typeface.json',
    'vendor/three/addons/environments/RoomEnvironment.js', 'vendor/three/addons/loaders/FontLoader.js', 'stage.js', 'stage.html',
  ]) {
    assert.ok(FINGERPRINT_FILES.includes(rel), `${rel} is in the fingerprint list`);
    const swapped = (r) => (r === rel ? Buffer.concat([real(r), Buffer.from('\n')]) : real(r));
    assert.notEqual(computeStageFingerprint(swapped), base, `one changed byte in ${rel}`);
  }
});

test('the fingerprint list holds every file the request gate can serve, plus the font', async () => {
  const { FINGERPRINT_FILES } = await import('../src/moves/html/assets.js');
  const served = ['/stage.html', '/stage.js', '/vendor/three/three.module.js', '/vendor/three/three.core.js',
    '/vendor/three/addons/environments/RoomEnvironment.js', '/vendor/three/addons/geometries/RoundedBoxGeometry.js',
    '/vendor/three/addons/geometries/TextGeometry.js', '/vendor/three/addons/loaders/FontLoader.js'];
  for (const p of served) {
    const route = resolveAsset(`${ORIGIN}${p}`);
    assert.ok(route, p);
    assert.ok(FINGERPRINT_FILES.includes(path.relative(HTML_DIR, route.file).split(path.sep).join('/')), `${p} is fingerprinted`);
  }
  assert.ok(FINGERPRINT_FILES.includes('vendor/fonts/helvetiker_bold.typeface.json'));
  assert.equal(FINGERPRINT_FILES.length, served.length + 1);
});

// ── review fixes L8 / L10: tab.net is a copy; a failed navigation clears the page-load timer ─────────────────────────

test('tab.net is a snapshot: changing what you got back never changes the page\'s own counters', async () => {
  const fake = fakeBrowser();
  const h = await openHtmlBrowser({ launch: fake.launch, width: SIZE.w, height: SIZE.h });
  try {
    const tab = await h.openTab();
    const first = tab.net;
    first.blocked.push('mutated');
    first.served = 99;
    first.blockedCount = 7;
    const second = tab.net;
    assert.notEqual(second, first);
    assert.notEqual(second.blocked, first.blocked);
    assert.deepEqual(second, { served: 0, blocked: [], blockedCount: 0 });
  } finally { await h.close(); }
});

test('renderHtmlFrames: the net summary it returns is a plain copy of the counters', async (t) => {
  const dir = scratch(t);
  const fake = fakeBrowser();
  const { net } = await renderHtmlFrames(instanceFor(), dir, {}, { launch: fake.launch });
  assert.deepEqual(net, { served: 0, blocked: [], blockedCount: 0 });
  assert.equal(Object.getPrototypeOf(net), Object.prototype);
  assert.ok(Array.isArray(net.blocked));
});

/** A browser whose page navigation fails; `once()` hands back a promise with a cancel() we can watch. */
function navFailingBrowser(navigate) {
  const state = { onceCalls: [], cancels: 0, closes: 0 };
  const cdp = {
    timeoutMs: 30_000,
    on() { return () => {}; },
    once(event, opts) {
      state.onceCalls.push({ event, opts });
      const p = new Promise(() => {}); // the load event never comes
      p.cancel = () => { state.cancels += 1; };
      return p;
    },
    async send(method) {
      if (method === 'Target.createTarget') return { targetId: 'T1' };
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Page.navigate') return navigate();
      return {};
    },
  };
  return { state, launch: async () => ({ cdp, bin: 'fake', async close() { state.closes += 1; } }) };
}

test('openTab: when Page.navigate throws, the 30 s page-load wait is cancelled (no timer left running)', async () => {
  assert.equal(PAGE_LOAD_TIMEOUT_MS, 30_000);
  const fake = navFailingBrowser(() => { throw new Error('navigation refused'); });
  const h = await openHtmlBrowser({ launch: fake.launch, width: 100, height: 100 });
  await assert.rejects(h.openTab(), /navigation refused/);
  assert.equal(fake.state.cancels, 1);
  assert.deepEqual(fake.state.onceCalls.map((c) => [c.event, c.opts.timeoutMs]), [['Page.loadEventFired', PAGE_LOAD_TIMEOUT_MS]]);
  await h.close();
});

test('openTab: when the page reports a load error, the page-load wait is cancelled too', async () => {
  const fake = navFailingBrowser(() => ({ errorText: 'net::ERR_BLOCKED_BY_CLIENT' }));
  const h = await openHtmlBrowser({ launch: fake.launch, width: 100, height: 100 });
  await assert.rejects(h.openTab(), (e) => e.code === 'html_page_failed' && /did not load/.test(e.message));
  assert.equal(fake.state.cancels, 1);
  await h.close();
});

test('CdpClient.once: cancel() removes the listener and the timer, so nothing rejects later', async () => {
  const { CdpClient } = await import('../src/media/cdp.js');
  const client = new CdpClient({ send() {}, close() {} }, { timeoutMs: 20 });
  const outcome = [];
  const waiting = client.once('Some.event', { timeoutMs: 40 });
  waiting.then((v) => outcome.push(['resolved', v]), (e) => outcome.push(['rejected', e.code]));
  assert.equal(typeof waiting.cancel, 'function');
  assert.equal(client.listeners.get('Some.event').size, 1);
  waiting.cancel();
  assert.equal(client.listeners.get('Some.event').size, 0);
  await pause(120);
  assert.deepEqual(outcome, [], 'a cancelled wait never settles');
  // the control: without cancel() the same wait times out
  const timed = client.once('Other.event', { timeoutMs: 40 });
  await assert.rejects(timed, (e) => e.code === 'cdp_timeout');
});
