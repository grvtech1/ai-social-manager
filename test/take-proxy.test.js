// Editor phase 2b (12 Dec night): a light copy of each take for the Edit screen's player. His phone keys a frame only every
// ~8.3 s, so Chrome seeks on the original miss 250 ms (phase 0: p95 252-332 ms); a 540-wide copy keyed every 15 frames
// seeks in ~17 ms. The copy is a cache: made one at a time, kept under a budget (least recently used go first), never
// made when the disk is short, and the final video always uses the original.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, runBinary, locateFfmpeg } from '../src/media/ffmpeg.js';
import { PROXY, proxyArgs, proxyFile, proxyRoot, requestProxy, proxyReady, removeProxy, pruneProxies, resetProxyQueue } from '../src/media/take-proxy.js';

const take = (id, src) => ({ id, path: src, seconds: 3 });
const GB = 1e9;

function fakeSource(name = 'src.mp4', bytes = 1000) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, name);
  fs.writeFileSync(file, Buffer.alloc(bytes));
  return file;
}

/** A make() that writes its output file when released, so a test can look at the state while it runs. */
function heldMake() {
  const calls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const make = async (args) => {
    calls.push(args);
    await gate;
    fs.writeFileSync(args.at(-1), 'proxy');
  };
  return { make, calls, release: () => release() };
}

test('proxyArgs: short side 540 (never larger than the take), 30 pictures a second, a key frame every 15, 48 kHz stereo, BT.709, fast start', () => {
  const args = proxyArgs('in.mp4', 'out.part.mp4');
  const at = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(at('-i'), 'in.mp4');
  assert.equal(args.at(-1), 'out.part.mp4');
  assert.match(at('-vf'), /540/);
  assert.match(at('-vf'), /gte\(iw,ih\)/, 'landscape and square keep their short side at 540 too');
  assert.match(at('-vf'), /min\(540,i[wh]\)/, 'a small take is never scaled up');
  assert.equal(at('-g'), String(PROXY.gop));
  assert.equal(at('-keyint_min'), String(PROXY.gop));
  assert.equal(at('-sc_threshold'), '0');
  assert.match(at('-vf'), /^fps=30:start_time=0,/, 'one picture rate, from time 0');
  assert.match(at('-vf'), /colorspace=all=bt709/, 'converted, whatever the take says');
  assert.deepEqual([at('-ar'), at('-ac'), at('-colorspace'), at('-bf')], ['48000', '2', 'bt709', '0']);
  const silent = proxyArgs('in.mp4', 'out.part.mp4', { audio: false });
  assert.ok(silent.includes('anullsrc=r=48000:cl=stereo') && silent.includes('1:a:0'), 'a take without sound gets a silent track');
  const hdr = proxyArgs('in.mp4', 'out.part.mp4', { video: { color_transfer: 'arib-std-b67' } });
  assert.match(hdr[hdr.indexOf('-vf') + 1], /tonemap/);
  assert.doesNotMatch(hdr[hdr.indexOf('-vf') + 1], /colorspace=all=/, 'the tone map has converted it: never a second time');
  assert.equal(at('-pix_fmt'), 'yuv420p');
  assert.equal(at('-c:a'), 'aac');
  assert.ok(args.includes('0:a:0?'), 'a take without sound still gets a copy');
  assert.equal(at('-movflags'), '+faststart');
});

test('proxyFile: only an id the app makes, always inside the cache folder', () => {
  assert.equal(proxyFile('ast_abc123'), path.join(proxyRoot(), `ast_abc123.${PROXY.version}.mp4`));
  for (const bad of ['', '../x', 'ast_../../x', 'AST_abc123', 'ast_abc123/..', null, undefined, 42]) assert.equal(proxyFile(bad), null, String(bad));
});

test('requestProxy: the first ask starts one copy; asks while it runs do not start another; then it is ready', async () => {
  resetProxyQueue();
  const src = fakeSource('one.mp4');
  const t = take('ast_proxyone1', src);
  const held = heldMake();
  const opts = { make: held.make, look: async () => null, free: () => 50 * GB };
  assert.deepEqual(requestProxy(t, opts), { state: 'making' });
  assert.deepEqual(requestProxy(t, opts), { state: 'making' });
  assert.equal(proxyReady(t.id), false);
  await new Promise((r) => setImmediate(r));
  assert.equal(held.calls.length, 1);
  held.release();
  await requestProxy.idle();
  assert.equal(proxyReady(t.id), true);
  assert.equal(fs.readFileSync(proxyFile(t.id), 'utf8'), 'proxy');
  assert.deepEqual(fs.readdirSync(proxyRoot()).filter((n) => n.includes('.part')), [], 'the half-made file is renamed, never left');
  assert.deepEqual(requestProxy(t, opts), { state: 'ready', file: proxyFile(t.id) });
  assert.equal(held.calls.length, 1, 'a ready copy is not made again');
  removeProxy(t.id);
});

test('requestProxy: two takes are made one after the other, never at once', async () => {
  resetProxyQueue();
  const a = take('ast_proxyaaa1', fakeSource('a.mp4'));
  const b = take('ast_proxybbb1', fakeSource('b.mp4'));
  let running = 0;
  let most = 0;
  const make = async (args) => {
    running += 1; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(args.at(-1), 'x');
    running -= 1;
  };
  requestProxy(a, { make, free: () => 50 * GB });
  requestProxy(b, { make, free: () => 50 * GB });
  await requestProxy.idle();
  assert.equal(most, 1);
  assert.equal(proxyReady(a.id) && proxyReady(b.id), true);
  removeProxy(a.id);
  removeProxy(b.id);
});

test('requestProxy: a short disk makes nothing and says so; the editor keeps the original', async () => {
  resetProxyQueue();
  const t = take('ast_proxydisk1', fakeSource('disk.mp4'));
  let made = 0;
  const got = requestProxy(t, { make: async () => { made += 1; }, free: () => 0.5 * GB });
  assert.deepEqual(got, { state: 'skipped', reason: 'disk' });
  const unknown = requestProxy(t, { make: async () => { made += 1; }, free: () => Number.NaN });
  assert.deepEqual(unknown, { state: 'skipped', reason: 'disk' }, 'a disk that cannot say how much is free counts as short');
  await requestProxy.idle();
  assert.equal(made, 0);
  assert.equal(proxyReady(t.id), false);
});

test('requestProxy: a take whose file is gone, or an id the app would not make, is refused before any FFmpeg', () => {
  resetProxyQueue();
  assert.deepEqual(requestProxy(take('ast_proxygone1', path.join(paths.uploads, 'nope.mp4')), { make: async () => assert.fail('made'), free: () => 50 * GB }), { state: 'skipped', reason: 'missing' });
  assert.deepEqual(requestProxy(take('../evil', fakeSource('evil.mp4')), { make: async () => assert.fail('made'), free: () => 50 * GB }), { state: 'skipped', reason: 'missing' });
});

test('requestProxy: a failed copy leaves nothing behind and is not tried again at once', async () => {
  resetProxyQueue();
  const t = take('ast_proxyfail1', fakeSource('fail.mp4'));
  let tries = 0;
  const make = async (args) => { tries += 1; fs.writeFileSync(args.at(-1), 'half'); throw new Error('ffmpeg exited with code 1'); };
  let now = 1_000_000;
  const opts = { make, free: () => 50 * GB, now: () => now };
  assert.deepEqual(requestProxy(t, opts), { state: 'making' });
  await requestProxy.idle();
  assert.equal(proxyReady(t.id), false);
  assert.deepEqual(fs.readdirSync(proxyRoot()).filter((n) => n.startsWith(t.id)), []);
  assert.deepEqual(requestProxy(t, opts), { state: 'failed' });
  now += 11 * 60_000;
  assert.deepEqual(requestProxy(t, opts), { state: 'making' }, 'after ten minutes it may be tried again');
  await requestProxy.idle();
  assert.equal(tries, 2);
});

test('review fixes: a copy that throws, or whose take is removed while it waits or is made, never stops the next one', async () => {
  resetProxyQueue();
  const throws = take('ast_proxythrow1', fakeSource('throw.mp4'));
  const goneEarly = take('ast_proxyearly1', fakeSource('early.mp4'));
  const goneDuring = take('ast_proxyduring1', fakeSource('during.mp4'));
  const after = take('ast_proxyafter1', fakeSource('after.mp4'));
  const opts = { free: () => 50 * GB };
  requestProxy(throws, { ...opts, make: () => { throw new TypeError('not even a promise'); } });
  requestProxy(goneEarly, { ...opts, make: async () => assert.fail('made a removed take') });
  fs.rmSync(goneEarly.path);
  requestProxy(goneDuring, { ...opts, make: async (args) => { fs.rmSync(goneDuring.path); fs.writeFileSync(args.at(-1), 'x'); } });
  requestProxy(after, { ...opts, make: async (args) => fs.writeFileSync(args.at(-1), 'x') });
  await requestProxy.idle();
  assert.deepEqual([throws, goneEarly, goneDuring, after].map((t) => proxyReady(t.id)), [false, false, false, true]);
  assert.deepEqual(fs.readdirSync(proxyRoot()).filter((n) => n.includes('.part')), []);
  assert.deepEqual(requestProxy(throws, opts), { state: 'failed' }, 'not left "making" for good');
  removeProxy(after.id);
});

test('review fixes: the disk is checked again when a waiting copy starts; a take outside the data folder is refused', async () => {
  resetProxyQueue();
  const a = take('ast_proxyroom1', fakeSource('room1.mp4'));
  const b = take('ast_proxyroom2', fakeSource('room2.mp4'));
  let free = 50 * GB;
  requestProxy(a, { make: async (args) => { free = 0.5 * GB; fs.writeFileSync(args.at(-1), 'x'); }, free: () => free });
  requestProxy(b, { make: async () => assert.fail('made past the floor'), free: () => free });
  await requestProxy.idle();
  assert.deepEqual([proxyReady(a.id), proxyReady(b.id)], [true, false]);
  assert.deepEqual(requestProxy(b, { free: () => free }), { state: 'skipped', reason: 'disk' });
  removeProxy(a.id);
  const outside = path.join(path.dirname(paths.data), `outside-${process.pid}.mp4`);
  fs.writeFileSync(outside, 'x');
  try {
    assert.deepEqual(requestProxy(take('ast_proxyout1', outside), { make: async () => assert.fail('made'), free: () => 50 * GB }), { state: 'skipped', reason: 'missing' });
  } finally { fs.rmSync(outside, { force: true }); }
});

test('pruneProxies: a half-made file left by a stopped app goes', () => {
  fs.mkdirSync(proxyRoot(), { recursive: true });
  const left = path.join(proxyRoot(), 'ast_leftover1.part.mp4');
  fs.writeFileSync(left, 'half');
  pruneProxies();
  assert.equal(fs.existsSync(left), false);
});

test('pruneProxies: past the budget the least recently used copies go; the one just made stays', () => {
  fs.mkdirSync(proxyRoot(), { recursive: true });
  const ids = ['ast_pruneold1', 'ast_prunemid1', 'ast_prunenew1'];
  ids.forEach((id, i) => {
    fs.writeFileSync(proxyFile(id), Buffer.alloc(100));
    const at = new Date(Date.UTC(2026, 11, 1 + i));
    fs.utimesSync(proxyFile(id), at, at);
  });
  pruneProxies({ maxBytes: 150, keep: 'ast_pruneold1' });
  assert.deepEqual(ids.map((id) => fs.existsSync(proxyFile(id))), [true, false, false], 'oldest kept because asked; then newest-first fill');
  pruneProxies({ maxBytes: 0 });
  assert.deepEqual(ids.map((id) => fs.existsSync(proxyFile(id))), [false, false, false]);
});

test('a ready copy asked for again counts as used now (it is the last to go)', async () => {
  resetProxyQueue();
  const t = take('ast_proxytouch1', fakeSource('touch.mp4'));
  fs.mkdirSync(proxyRoot(), { recursive: true });
  fs.writeFileSync(proxyFile(t.id), 'x');
  const old = new Date(Date.UTC(2026, 0, 1));
  fs.utimesSync(proxyFile(t.id), old, old);
  requestProxy(t, { make: async () => assert.fail('made'), free: () => 50 * GB });
  assert.ok(fs.statSync(proxyFile(t.id)).mtimeMs > old.getTime() + 1000);
  removeProxy(t.id);
  assert.equal(fs.existsSync(proxyFile(t.id)), false);
  removeProxy('../nope');
});

test('real FFmpeg: a 1080x1920 take becomes a 540x960 copy keyed every half second, same length, with sound', async () => {
  resetProxyQueue();
  fs.mkdirSync(paths.uploads, { recursive: true });
  const src = path.join(paths.uploads, 'real-take.mp4');
  // Like his phone: one key frame for the whole clip.
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '300', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src], { timeoutMs: 120_000 });
  const t = take('ast_proxyreal1', src);
  assert.deepEqual(requestProxy(t, { free: () => 50 * GB }), { state: 'making' });
  await requestProxy.idle();
  assert.equal(proxyReady(t.id), true);
  const { ffprobe } = locateFfmpeg();
  const { stdout } = await runBinary(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', proxyFile(t.id)]);
  const streams = JSON.parse(stdout).streams;
  const v = streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height], [540, 960]);
  assert.ok(Math.abs(Number(v.duration) - 3) < 0.04, `length ${v.duration}`);
  assert.ok(streams.some((s) => s.codec_type === 'audio'), 'sound kept');
  const keys = await runBinary(ffprobe, ['-v', 'error', '-skip_frame', 'nokey', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', proxyFile(t.id)]);
  const times = keys.stdout.split(/\r?\n/).filter(Boolean).map((line) => Number.parseFloat(line)); // the first line may end in ','
  assert.ok(times.length >= 6, `key frames at ${times.join(', ')}`);
  const gaps = times.slice(1).map((x, i) => x - times[i]);
  assert.ok(Math.max(...gaps) <= 0.51, `largest gap between key frames ${Math.max(...gaps)}`);
  removeProxy(t.id);
});
