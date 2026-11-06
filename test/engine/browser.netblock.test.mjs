// browser.netblock.test.mjs - F4 (browser test: takes the render lock, one chrome at a time). The scene of fixtures/netblock tries every way out of the page (fetch to a public host,
// to localhost and to 127.0.0.1 on a decoy port, WebSocket, img, sendBeacon, EventSource, WebRTC with STUN at a UDP decoy). The decoys are real servers on this machine:
// after 3 s they must have seen NOTHING, and the render must fail with page_network_blocked. The demo fixture is the positive control: no CSP message at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { PROFILE_ROOT } from '../../src/reels/engine/lib/paths.mjs';
import { HERE, loadFixture } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EGRESS = path.join(HERE, 'fixtures', 'netblock', 'egress.spec.json');
const OWNER = 'reel engine runner (tests)';

async function decoys() {
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(`http ${req.method} ${req.url}`); res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }); res.end('x'); });
  srv.on('connection', () => hits.push('tcp connection'));
  srv.on('upgrade', (req, sock) => { hits.push(`websocket ${req.url}`); sock.destroy(); });
  const udp = dgram.createSocket('udp4');
  udp.on('message', (_m, r) => hits.push(`udp from ${r.port}`));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  return { hits, httpPort: srv.address().port, udpPort: udp.address().port, close: () => { srv.closeAllConnections(); srv.close(); udp.close(); } };
}
const myProfiles = () => (fs.existsSync(PROFILE_ROOT) ? fs.readdirSync(PROFILE_ROOT).filter((n) => n.startsWith(`${process.pid}-`)) : []);

test('scene code cannot reach the network: zero hits on the decoys after 3 s, and the render fails with page_network_blocked', async () => {
  const d = await decoys();
  try {
    const S0 = loadSpec(EGRESS, { paths: 'strict' });
    const S = { ...S0, raw: { ...S0.raw, beats: S0.raw.beats.map((b) => ({ ...b, params: { http: d.httpPort, udp: d.udpPort } })) } };
    let early = null, outcome = 'resolved';
    try {
      await withSession(S, { gpu: 'swiftshader', owner: OWNER }, async (s) => {
        const seek = async (t) => { try { await s.seek(t); } catch (e) { if (e.code !== 'page_network_blocked') throw e; early ??= e; } };
        await seek(1.0);                                              // builds the scene: every attempt starts (the CSP messages may arrive a moment after the seek returns)
        await sleep(3000);                                            // give every slow attempt (WebRTC, EventSource, retries) its time
        await seek(1.2);                                              // by now the messages have arrived: the seek fails the render at once
      });
    } catch (e) { outcome = e; }
    assert.deepEqual(d.hits, [], 'the decoys saw traffic from the page');
    assert.equal(early?.code, 'page_network_blocked', `seek did not fail the render: ${early}`);
    assert.equal(outcome?.code, 'page_network_blocked', `the render did not fail: ${outcome}`);
    assert.ok(outcome.details.urls.some((u) => /example\.com/.test(u)) && outcome.details.urls.some((u) => u.includes(String(d.httpPort))), `the error lists the URLs: ${outcome.details.urls}`);
    assert.deepEqual(myProfiles(), [], 'the throw-away Chrome profile folder is deleted when the session ends');
  } finally { d.close(); }
});

test('positive control: the demo fixture (3D insert, wipe, crossfade) boots and renders with zero CSP messages, sandboxed, with the network flags and a throw-away profile', async () => {
  const S = loadFixture(), T = [1.0, 3.2, 4.0, 6.1, 7.6, 10.2];
  let args = [], profile = null;
  await withSession(S, { gpu: 'swiftshader', mouthFile: path.join(HERE, 'fixtures', 'mouth.json'), owner: OWNER }, async (s) => {
    for (const t of T) { await s.seek(t); await s.shot(); }
    assert.deepEqual(s.blocked, []); assert.deepEqual(s.logs.filter((l) => /Refused to|Content Security Policy|PAGEERROR|HTTP 4/.test(l)), []);
    args = s.page.browser().process()?.spawnargs ?? [];
    profile = args.find((a) => a.startsWith('--user-data-dir='));
  });
  assert.ok(args.length > 5, 'could not read the Chrome launch arguments');
  assert.ok(!args.includes('--no-sandbox'), 'Chrome must run sandboxed');
  assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1') && args.includes('--disable-background-networking'));
  assert.ok(profile && path.resolve(profile.slice('--user-data-dir='.length)).startsWith(path.resolve(PROFILE_ROOT) + path.sep), `user data dir: ${profile}`);
  assert.deepEqual(myProfiles(), []);
});

// ---- round 2 (Opus M3): the channels the CSP does NOT govern. Top-level navigation, popups, meta refresh, resource hints and WebRTC over TCP (TURN) can reach 127.0.0.1 on any port and
// (IP literals are not touched by the host resolver rule) any LAN address. Same decoy idea: real servers on this machine, zero hits allowed.
const NAV = path.join(HERE, 'fixtures', 'netblock', 'egress-nav.spec.json');
const lanAddress = () => {
  for (const list of Object.values(os.networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) return i.address;
  return null;
};
/** http + raw TCP decoys on one address (`host`), every connection / request counted with the decoy's own name; plus a UDP decoy when asked */
async function navDecoys(host, name, { udp = false } = {}) {
  const hits = [];
  const web = http.createServer((req, res) => { hits.push(`${name} http ${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'text/plain' }); res.end('x'); });
  web.on('connection', () => hits.push(`${name} http connection`));
  const tcp = net.createServer((sock) => { hits.push(`${name} tcp connection (TURN port)`); sock.on('error', () => {}); sock.destroy(); });
  await new Promise((r, j) => { web.once('error', j); web.listen(0, host, r); });
  await new Promise((r, j) => { tcp.once('error', j); tcp.listen(0, host, r); });
  let sock = null;
  if (udp) { sock = dgram.createSocket('udp4'); sock.on('message', (_m, r) => hits.push(`${name} udp from ${r.port}`)); await new Promise((r) => sock.bind(0, host, r)); }
  return { hits, httpPort: web.address().port, tcpPort: tcp.address().port, udpPort: sock?.address().port,
    close: () => { web.closeAllConnections(); web.close(); tcp.close(); sock?.close(); } };
}
/** the positive control of the decoys themselves: node talks to each one and must be counted (so "zero hits" cannot come from a decoy that hears nothing) */
async function proveDecoys(d, host) {
  await new Promise((r) => http.get({ host, port: d.httpPort, path: '/self-test' }, (res) => { res.resume(); res.on('end', r); }).on('error', r));
  await new Promise((r) => { const c = net.connect(d.tcpPort, host, () => { c.destroy(); setTimeout(r, 100); }); c.on('error', r); });
  if (d.udpPort) { const u = dgram.createSocket('udp4'); await new Promise((r) => u.send('x', d.udpPort, host, r)); u.close(); await sleep(100); }
  assert.ok(d.hits.length >= 3 + (d.udpPort ? 1 : 0), `a decoy did not count its own self-test (${d.hits.join(' | ')})`);
  d.hits.length = 0;
}

async function runVector(t, vec, target) {
  const lan = lanAddress(), wantLan = target !== 'loopback';
  if (wantLan && !lan) { t.skip('no LAN IPv4 address on this machine: the LAN-address decoy cannot be bound'); return null; }
  const loop = await navDecoys('127.0.0.1', 'loopback', { udp: true });
  let lanD = null;
  try {
    lanD = wantLan ? await navDecoys(lan, 'lan') : null;
    await proveDecoys(loop, '127.0.0.1'); if (lanD) await proveDecoys(lanD, lan);
    const S0 = loadSpec(NAV, { paths: 'strict' });
    const params = { vec, target, http: loop.httpPort, tcp: loop.tcpPort, udp: loop.udpPort, ...(lanD ? { lan, lanHttp: lanD.httpPort, lanTcp: lanD.tcpPort } : {}) };
    const S = { ...S0, raw: { ...S0.raw, beats: S0.raw.beats.map((b) => ({ ...b, params })) } };
    let outcome = null, attempts = [];
    const readAttempts = (s) => { attempts = s.logs.filter((l) => l.startsWith('EGRESS-ATTEMPT ')).map((l) => l.slice('EGRESS-ATTEMPT '.length)); };       // console lines: they survive a navigation of the page
    try {
      await withSession(S, { gpu: 'swiftshader', owner: OWNER }, async (s) => {
        const seek = async (at) => { try { await s.seek(at); } catch (e) { if (e.code !== 'page_network_blocked') throw e; outcome ??= e; } };
        await seek(1.0); await readAttempts(s);
        await sleep(3000); await readAttempts(s);                      // every slow attempt (WebRTC gathering, navigation, popup load) has had its time
        await seek(1.2);
      });
    } catch (e) { outcome ??= e; }
    return { outcome, attempts, hits: [...loop.hits, ...(lanD?.hits ?? [])], lan };
  } finally { loop.close(); lanD?.close(); }
}

// every vector fails the render with page_network_blocked listing the URL ('hints' through the CSP only: <link rel=prefetch> is governed by it; preconnect, dns-prefetch and the TURN-over-TCP
// attempt are silent, which is why the decoys count them: the dead proxy, not the CSP, is what keeps them at zero)
for (const [vec, target] of [['hints', 'both'], ['open', 'both'], ['location', 'loopback'], ['location', 'lan'], ['meta', 'loopback'], ['meta', 'lan']]) {
  test(`round 2: ${vec} to ${target} decoys: zero hits, and the render fails with page_network_blocked`, { timeout: 180000 }, async (t) => {
    const r = await runVector(t, vec, target);
    if (!r) return;
    const tried = r.attempts.filter((a) => !a.includes(':ice-') && !a.includes(':offer-set'));
    assert.ok(tried.length >= (target === 'both' && r.lan ? 2 : 1), `the scene did not start its attempts (${r.attempts.join(', ')})`);          // positive control: it really tried
    assert.deepEqual(r.hits, [], `the page reached a decoy with "${vec}" (${r.attempts.join(', ')})`);
    assert.equal(r.outcome?.code, 'page_network_blocked', `the render did not fail with page_network_blocked: ${r.outcome?.code ?? 'it completed'} ${r.outcome?.message ?? ''}`);
    assert.ok(r.outcome.details.urls.some((u) => /prefetch|window-open|location|meta-refresh/.test(u)), `the error lists the URL: ${r.outcome.details.urls}`);
  });
}

test('round 2: a page that the RUNNER opens itself in the session (gpu-test reads the renderer in an about:blank page after its timing) is not a popup of the scene', { timeout: 120000 }, async () => {
  await withSession(loadFixture(), { gpu: 'swiftshader', mouthFile: path.join(HERE, 'fixtures', 'mouth.json'), owner: OWNER }, async (s) => {
    await s.seek(1.0);
    const own = await s.page.browser().newPage(); await own.close();
    await sleep(500);
    await s.seek(1.2);                                              // would throw page_network_blocked ("the page opened a popup window: about:blank")
    assert.deepEqual(s.blocked, []);
  });
});

test('round 2: the UDP/WebRTC leg of the first scene really ran (positive control): every attempt of egress.js was started and ICE gathering began', async () => {
  const d = await decoys();
  try {
    const S0 = loadSpec(EGRESS, { paths: 'strict' });
    const S = { ...S0, raw: { ...S0.raw, beats: S0.raw.beats.map((b) => ({ ...b, params: { http: d.httpPort, udp: d.udpPort } })) } };
    let attempts = [];
    await assert.rejects(withSession(S, { gpu: 'swiftshader', owner: OWNER }, async (s) => {
      try { await s.seek(1.0); } catch (e) { if (e.code !== 'page_network_blocked') throw e; }
      await sleep(3000);
      attempts = await s.page.evaluate('window.__egress || []');
    }), (e) => e.code === 'page_network_blocked');
    for (const name of ['fetch-public', 'fetch-localhost', 'fetch-ip', 'websocket', 'img', 'beacon', 'eventsource', 'stun-udp']) assert.ok(attempts.includes(name), `the scene never started ${name} (${attempts.join(', ')})`);
    assert.ok(attempts.some((a) => a.startsWith('stun-udp:ice-')) || attempts.includes('stun-udp:offer-set'), `WebRTC never started ICE gathering (${attempts.join(', ')}): the UDP leg was not exercised`);
    assert.deepEqual(d.hits, []);
  } finally { d.close(); }
});
