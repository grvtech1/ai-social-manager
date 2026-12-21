// Phone access: the dashboard on his own phone through Tailscale (a private HTTPS name that
// forwards to this app on 127.0.0.1). Pairing by a short one-time code shown on the laptop;
// the phone then holds a device key (only its hash is stored); the laptop can remove it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPhoneAccess, phoneBlocked, phoneBlockEntry, isPhonePublicPath, normalizeCode, PHONE_COOKIE } from '../src/web/phone.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asm-phone-'));

test('pairing: a short one-time code, single use, expires, stops after 5 wrong tries', () => {
  let t = Date.parse('2026-10-10T10:00:00Z');
  const dir = tmp();
  try {
    const phone = createPhoneAccess({ dataDir: dir, now: () => t });
    const p = phone.newPairing();
    assert.match(p.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, 'no 0/O/1/I/L: easy to type on a phone');
    assert.equal(normalizeCode(` ${p.code.toLowerCase().replace('-', ' ')} `), p.code.replace('-', ''), 'case, spaces and dash do not matter');
    const ok = phone.redeem(p.code, { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/141.0 Mobile' });
    assert.ok(ok.token && ok.token.length >= 40);
    assert.match(ok.device.name, /Android/);
    assert.equal(phone.redeem(p.code, {}).error, 'invalid', 'a code works once');

    const late = phone.newPairing();
    t += 10 * 60_000 + 1;
    assert.equal(phone.redeem(late.code, {}).error, 'invalid', 'a code lasts 10 minutes');

    const guessed = phone.newPairing();
    for (let i = 0; i < 5; i += 1) assert.equal(phone.redeem('AAAA-AAAA', {}).error, 'invalid');
    assert.equal(phone.redeem(guessed.code, {}).error, 'invalid', 'five wrong tries end the code, even the right one after it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('device keys: only a hash is stored, a removed phone is out, the Tailscale user must match', () => {
  const dir = tmp();
  try {
    const phone = createPhoneAccess({ dataDir: dir });
    const a = phone.redeem(phone.newPairing().code, { tsUser: 'him@gmail.com' });
    const file = fs.readFileSync(path.join(dir, 'phone-devices.json'), 'utf8');
    assert.ok(!file.includes(a.token), 'the device key itself is never written');
    assert.equal(phone.check(a.token, 'him@gmail.com')?.id, a.device.id);
    assert.equal(phone.check(a.token, 'someone@else.com'), null, 'a key copied to another Tailscale user is refused');
    assert.equal(phone.check('x'.repeat(43), 'him@gmail.com'), null);
    const unbound = phone.redeem(phone.newPairing().code, {});
    assert.equal(phone.check(unbound.token, 'anyone@x.com')?.id, unbound.device.id, 'paired without a Tailscale user: bound to its key alone (documented)');
    assert.equal(phone.revoke(unbound.device.id), true);
    assert.equal(phone.check(null), null);
    const reread = createPhoneAccess({ dataDir: dir });
    assert.equal(reread.check(a.token, 'him@gmail.com')?.id, a.device.id, 'pairing survives a restart');
    assert.equal(reread.list().length, 1);
    assert.ok(!('tokenHash' in reread.list()[0]), 'the list never shows the hash');
    assert.equal(reread.revoke(a.device.id), true);
    assert.equal(reread.check(a.token, 'him@gmail.com'), null);
    assert.equal(reread.revoke(a.device.id), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('at most 5 phones; the 6th is refused until one is removed', () => {
  const dir = tmp();
  try {
    const phone = createPhoneAccess({ dataDir: dir });
    for (let i = 0; i < 5; i += 1) assert.ok(phone.redeem(phone.newPairing().code, {}).token);
    assert.equal(phone.redeem(phone.newPairing().code, {}).error, 'too_many');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a phone cannot manage secrets, settings, Telegram, sources, backups, accounts, pairing, delete recordings or stop the app', () => {
  for (const [m, p] of [['PUT', '/api/secrets/youtube_client'], ['DELETE', '/api/secrets/x'], ['PUT', '/api/settings'], ['PUT', '/api/brand-memory'], ['POST', '/api/ops/restore'],
    ['POST', '/api/ops/shutdown'], ['POST', '/api/accounts/youtube/connect'], ['POST', '/api/phone/pairing'], ['GET', '/api/phone'], ['GET', '/launch'], ['GET', '/oauth/youtube/callback'],
    ['POST', '/api/telegram/pair'], ['GET', '/api/telegram'], ['POST', '/api/telegram/unpair'], ['POST', '/api/jobs/run/ops.backup'], ['POST', '/api/jobs/run/ops.prune'],
    ['DELETE', '/api/assets/ast_1'], ['DELETE', '/api/sources/src_1'], ['POST', '/api/sources'], ['POST', '/api/ops/backup/verify'], ['POST', '/api/content/cnt_1/pages/capture'], ['POST', '/api/content/cnt_1/storyboard']]) {
    assert.ok(phoneBlocked(m, p), `${m} ${p}`);
  }
  for (const [m, p] of [['GET', '/api/overview'], ['POST', '/api/assets'], ['POST', '/api/ops/emergency-stop'], ['GET', '/api/secrets'], ['GET', '/api/settings'], ['POST', '/api/content/x/approve'],
    ['POST', '/api/assets/ast_1/privacy-checked'], ['POST', '/api/jobs/run/research.run'], ['GET', '/api/sources'], ['POST', '/api/content/cnt_1/clips/page'], ['POST', '/api/content/cnt_1/clips/page/preview'], ['GET', '/api/content/cnt_1/storyboard'], ['POST', '/api/content/cnt_1/storyboard/approve'], ['GET', '/api/content/cnt_1/recording-card']]) {
    assert.ok(!phoneBlocked(m, p), `${m} ${p}`);
  }
  assert.ok(isPhonePublicPath('/pair') && isPhonePublicPath('/css/app.css'));
  assert.ok(!isPhonePublicPath('/') && !isPhonePublicPath('/api/overview') && !isPhonePublicPath('/launch') && !isPhonePublicPath('/api/health'), 'health shows job details: paired phones only');
});

// P1B: a look or an Undo changes what the next render makes (the Undo of a hook also makes a new version): the laptop's job.
// Reading the looks and the AI picks is fine from the phone.
test('a phone cannot change a look, plan looks or undo an AI pick; it can read them', () => {
  for (const [m, p] of [['PUT', '/api/content/cnt_1/looks/s1'], ['POST', '/api/content/cnt_1/looks/plan'], ['DELETE', '/api/content/cnt_1/looks/s1'], ['POST', '/api/ai-picks/pck_abcdefghij12/undo']]) {
    assert.ok(phoneBlocked(m, p), `${m} ${p}`);
  }
  // `.` does not match a line break: a line id ending in one (the guard sees the decoded path) must not slip past the rule.
  for (const end of ['%0A', '%0D', '%E2%80%A8', '%E2%80%A9', '%0A%0Dx']) {
    for (const [m, p] of [['PUT', `/api/content/cnt_1/looks/s1${end}`], ['POST', `/api/content/cnt_1/looks/plan${end}`], ['PUT', `/api/content/cnt_1${end}/looks/s1`], ['POST', `/api/ai-picks/pck_abcdefghij12${end}/undo`]]) {
      assert.ok(phoneBlocked(m, decodeURIComponent(p)), `${m} ${p}`);
    }
  }
  for (const [m, p] of [['GET', '/api/content/cnt_1/looks'], ['GET', '/api/content/cnt_1/ai-picks'], ['GET', '/api/content/cnt_1/ai-picks?kind=look&open=true']]) {
    assert.ok(!phoneBlocked(m, p.split('?')[0]), `${m} ${p}`);
  }
});

test('PS0: phoneBlockEntry gives the refusing entry (with its own sentence when it has one); phoneBlocked stays a strict boolean', () => {
  const remake = phoneBlockEntry('POST', '/api/content/c1/shots/s1/remake');
  assert.equal(remake[2], 'Shots are made at the laptop: the next render needs your attention there.');
  const undo = phoneBlockEntry('POST', '/api/ai-picks/p1/undo');
  assert.equal(undo[2], 'Undo is done at the laptop: it can change the script or the cover, and the next render needs your attention there.');
  for (const entry of [remake, undo]) assert.match(entry[2], /\.$/, 'every route sentence ends with a full stop');
  assert.equal(phoneBlockEntry('PUT', '/api/settings')[2], undefined, 'settings keeps the generic answer');
  assert.equal(phoneBlockEntry('GET', '/api/content/c1/shots/s1/remake'), null, 'reading is fine');
  assert.equal(phoneBlockEntry('GET', '/api/overview'), null);
  assert.equal(phoneBlocked('POST', '/api/content/c1/shots/s1/remake'), true);
  assert.equal(phoneBlocked('PUT', '/api/settings'), true);
  assert.equal(phoneBlocked('GET', '/api/overview'), false);
});

// Phase 09 D1 test 11: the three image-post routes that cancel an approval or start work on the laptop.
const IMAGE_POST_LAPTOP_ONLY = [
  ['/api/image-posts/ip_abc123/undo', 'Undo this at the laptop.'],
  ['/api/image-posts/ip_abc123/single', 'Make the picture at the laptop.'],
  ['/api/image-posts/ip_abc123/export-single', 'Export the picture at the laptop.'],
];

test('RED P09 test 11: undo, make-a-single and export-a-single are laptop-only writes, each with its own sentence; reading them stays allowed', () => {
  for (const [route, sentence] of IMAGE_POST_LAPTOP_ONLY) {
    assert.equal(phoneBlocked('POST', route), true, `POST ${route}`);
    assert.equal(phoneBlockEntry('POST', route)[2], sentence, route);
    assert.match(sentence, /\.$/, 'ends with a full stop');
    assert.equal(phoneBlocked('GET', route), false, `GET ${route}`);
  }
  for (const route of ['/api/image-posts/ip_abc123/undo/more', '/api/image-posts/undo', '/api/image-posts/ip_abc123/single/x', '/api/image-posts/a/b/export-single']) {
    assert.equal(phoneBlocked('POST', route), false, `${route} is not one of the three routes`);
  }
});

test('guard (green before and after) P09 test 11: the other image-post routes stay allowed from the phone', () => {
  for (const [method, route] of [
    ['POST', '/api/image-posts'], ['GET', '/api/image-posts'], ['GET', '/api/image-posts/ip_abc123'], ['POST', '/api/image-posts/ip_abc123/approve'],
    ['POST', '/api/image-posts/ip_abc123/hook'], ['PUT', '/api/image-posts/ip_abc123/slides'], ['POST', '/api/image-posts/ip_abc123/slides/move'],
    ['POST', '/api/image-posts/ip_abc123/slides/duplicate'], ['PUT', '/api/image-posts/ip_abc123/caption'], ['POST', '/api/image-posts/ip_abc123/rewrite'],
  ]) {
    assert.equal(phoneBlocked(method, route), false, `${method} ${route}`);
  }
});

// ---- the real server, with a phone name set (as Tailscale would give it) ----
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19000 + Math.floor(Math.random() * 400) * 2;
const PHONE_HOST = 'laptop.tail0test.ts.net';
// The generic laptop-only answer as it was before PS0 (a route without its own sentence keeps it exactly).
const GENERIC_LAPTOP_ONLY = { code: 'laptop_only', message: 'Do this on the laptop: a phone cannot change secrets, settings, accounts, Telegram, sources, backups or pairing', hint: null, details: null };
const dataDir = tmp();
let child;
let laptopCookie;
let csrf;

function call({ method = 'GET', path: p, host = `127.0.0.1:${port}`, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: host, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const laptop = (method, p, body) => call({ method, path: p, headers: { Cookie: laptopCookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_PHONE_HOST: PHONE_HOST, ASM_TAILSCALE_EXE: path.join(dataDir, 'no-tailscale.exe') },
    stdio: 'ignore',
  });
  const end = Date.now() + 20000;
  for (;;) {
    try {
      if ((await call({ path: '/api/health' })).status === 200) break;
    } catch {
      // not up yet
    }
    if (Date.now() > end) throw new Error('server did not start');
    await new Promise((r) => setTimeout(r, 300));
  }
  laptopCookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  csrf = (await call({ path: '/', headers: { Cookie: laptopCookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    await laptop('POST', '/api/ops/shutdown', {});
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows may hold the database briefly
    }
  }
});

test('server: an unpaired phone only sees the pairing page; a code from the laptop pairs it', async () => {
  const home = await call({ path: '/', host: PHONE_HOST });
  assert.equal(home.status, 302);
  assert.equal(home.headers.location, '/pair');
  const form = await call({ path: '/pair', host: PHONE_HOST });
  assert.equal(form.status, 200);
  assert.match(form.text, /<form method="post" action="\/pair"/);
  assert.ok(!form.text.includes('csrf-token'), 'no CSRF token before pairing');
  // A real browser sends the page's own origin on the form POST only if the page's referrer policy
  // allows it; under no-referrer it sends "Origin: null" (which the guard refuses).
  assert.equal(form.headers['referrer-policy'], 'same-origin');
  assert.equal((await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'null' }, body: 'code=AAAAAAAA' })).status, 403, 'Origin: null is refused');
  assert.equal((await call({ path: '/api/overview', host: PHONE_HOST })).status, 401);
  assert.equal((await call({ path: '/api/health', host: PHONE_HOST })).status, 401, 'health is not public on the phone name');
  assert.equal((await call({ path: '/api/overview', host: PHONE_HOST, headers: { Cookie: laptopCookie } })).status, 401, 'the laptop key does not open the phone name');

  const status = JSON.parse((await laptop('GET', '/api/phone')).text).data;
  assert.equal(status.host, PHONE_HOST);
  assert.equal(status.url, `https://${PHONE_HOST}`);
  const pairing = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data;
  assert.match(pairing.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

  const form2 = { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` };
  assert.equal((await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { ...form2, Origin: 'https://evil.example' }, body: `code=${pairing.code}` })).status, 403, 'pairing from another site is refused');
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: form2, body: `code=${encodeURIComponent(pairing.code.toLowerCase())}` });
  assert.equal(paired.status, 303);
  const setCookie = String(paired.headers['set-cookie']);
  assert.match(setCookie, new RegExp(`^${PHONE_COOKIE}=`));
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/);
  const phoneCookie = setCookie.split(';')[0];
  assert.equal((await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: form2, body: `code=${pairing.code}` })).status, 403, 'the code worked once');

  const page = await call({ path: '/', host: PHONE_HOST, headers: { Cookie: phoneCookie } });
  assert.equal(page.status, 200);
  const phoneCsrf = page.text.match(/name="csrf-token" content="([^"]+)"/)[1];
  assert.equal((await call({ path: '/api/overview', host: PHONE_HOST, headers: { Cookie: phoneCookie } })).status, 200);
  const phoneWrite = (method, p, origin = `https://${PHONE_HOST}`) => call({ method, path: p, host: PHONE_HOST, headers: { Cookie: phoneCookie, 'X-CSRF-Token': phoneCsrf, Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await phoneWrite('POST', '/api/phone/pairing')).status, 403, 'a phone cannot pair more phones');
  assert.equal((await phoneWrite('PUT', '/api/secrets/youtube_client')).status, 403, 'a phone cannot change secrets');
  assert.equal((await phoneWrite('POST', '/api/research/run', `http://127.0.0.1:${port}`)).status, 403, 'phone writes must come from the phone name');
  assert.equal((await call({ method: 'POST', path: '/api/research/run', host: PHONE_HOST, headers: { Cookie: phoneCookie, 'X-CSRF-Token': phoneCsrf, 'Content-Type': 'application/json' }, body: '{}' })).status, 403, 'a phone write with no Origin is refused');
  assert.equal((await phoneWrite('POST', '/api/telegram/pair')).status, 403, 'a phone cannot pair Telegram (a new chat would get every review video)');
  assert.equal((await call({ path: '/api/overview', headers: { Cookie: phoneCookie } })).status, 401, 'the phone key does not open 127.0.0.1');

  const devices = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices;
  assert.equal(devices.length, 1);
  assert.equal((await laptop('DELETE', `/api/phone/devices/${devices[0].id}`)).status, 200);
  assert.equal((await call({ path: '/api/overview', host: PHONE_HOST, headers: { Cookie: phoneCookie } })).status, 401, 'a removed phone is out at once');
});

test('server: a paired phone may stop and pause; releasing the stop and resuming a pause are refused (403) and only the laptop can do them', async () => {
  const code = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data.code;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${code}` });
  assert.equal(paired.status, 303);
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  const page = await call({ path: '/', host: PHONE_HOST, headers: { Cookie: cookie } });
  const phoneCsrf = page.text.match(/name="csrf-token" content="([^"]+)"/)[1];
  const phoneOps = async (p, body) => {
    const r = await call({ method: 'POST', path: p, host: PHONE_HOST, headers: { Cookie: cookie, 'X-CSRF-Token': phoneCsrf, Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: JSON.parse(r.text) };
  };
  const opsNow = async () => JSON.parse((await laptop('GET', '/api/ops')).text).data.ops;

  assert.equal((await phoneOps('/api/ops/emergency-stop', { on: true })).status, 200, 'a phone can stop all publishing');
  assert.equal((await opsNow()).emergencyStop, true);
  const release = await phoneOps('/api/ops/emergency-stop', { on: false });
  assert.equal(release.status, 403);
  assert.equal(release.json.error.code, 'laptop_only');
  assert.equal(release.json.error.message, 'Releasing the stop is only possible on the laptop.');
  assert.equal((await phoneOps('/api/ops/emergency-stop', { on: 'false' })).status, 403, 'a string is not a stop');
  assert.equal((await phoneOps('/api/ops/emergency-stop', {})).status, 403, 'an empty body is not a stop');
  assert.equal((await opsNow()).emergencyStop, true, 'still stopped');

  assert.equal((await phoneOps('/api/ops/pause', { component: 'scheduler', paused: true })).status, 200, 'a phone can pause a part');
  assert.equal((await opsNow()).paused.scheduler, true);
  const resume = await phoneOps('/api/ops/pause', { component: 'scheduler', paused: false });
  assert.equal(resume.status, 403);
  assert.equal(resume.json.error.message, 'Resuming is only possible on the laptop.');
  assert.equal((await phoneOps('/api/ops/pause', { component: 'scheduler', paused: 0 })).status, 403);
  assert.equal((await opsNow()).paused.scheduler, true, 'still paused');

  assert.equal((await laptop('POST', '/api/ops/emergency-stop', { on: false })).status, 200, 'the laptop releases the stop');
  assert.equal((await laptop('POST', '/api/ops/pause', { component: 'scheduler', paused: false })).status, 200, 'the laptop resumes');
  const state = await opsNow();
  assert.equal(state.emergencyStop, false);
  assert.equal(state.paused.scheduler, false);
  const id = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices.at(-1).id;
  assert.equal((await laptop('DELETE', `/api/phone/devices/${id}`)).status, 200);
});

test('server (PS0): an unpaired phone gets the same laptop-only answer first (the phone block comes before the pairing check)', async () => {
  const r = await call({ method: 'POST', path: '/api/content/c1/shots/s1/remake', host: PHONE_HOST, headers: { Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
  const { error } = JSON.parse(r.text);
  assert.equal(error.code, 'laptop_only');
  assert.equal(error.message, 'Shots are made at the laptop: the next render needs your attention there.');
  assert.equal(error.hint, 'Open the app on the laptop.');
});

test('server (PS0): a laptop-only route with its own sentence answers it with the hint "Open the app on the laptop."; the generic answer is unchanged', async () => {
  const code = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data.code;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${code}` });
  assert.equal(paired.status, 303);
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  try {
    const phoneCsrf = (await call({ path: '/', host: PHONE_HOST, headers: { Cookie: cookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
    const phoneSend = async (method, p) => {
      const r = await call({ method, path: p, host: PHONE_HOST, headers: { Cookie: cookie, 'X-CSRF-Token': phoneCsrf, Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: '{}' });
      return { status: r.status, error: JSON.parse(r.text).error };
    };

    const remake = await phoneSend('POST', '/api/content/c1/shots/s1/remake');
    assert.equal(remake.status, 403);
    assert.equal(remake.error.code, 'laptop_only');
    assert.equal(remake.error.message, 'Shots are made at the laptop: the next render needs your attention there.');
    assert.equal(remake.error.hint, 'Open the app on the laptop.');

    const undo = await phoneSend('POST', '/api/ai-picks/p1/undo');
    assert.equal(undo.status, 403);
    assert.equal(undo.error.code, 'laptop_only');
    assert.equal(undo.error.message, 'Undo is done at the laptop: it can change the script or the cover, and the next render needs your attention there.');
    assert.equal(undo.error.hint, 'Open the app on the laptop.');

    const settings = await phoneSend('PUT', '/api/settings');
    assert.equal(settings.status, 403);
    assert.deepEqual(settings.error, GENERIC_LAPTOP_ONLY, 'the generic answer has no hint, byte for byte as before PS0');

    const memory = await phoneSend('PUT', '/api/brand-memory'); // the same gate over HTTP: the page hiding the controls is not the protection
    assert.equal(memory.status, 403);
    assert.equal(memory.error.code, 'laptop_only');
  } finally {
    const id = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices.at(-1).id;
    assert.equal((await laptop('DELETE', `/api/phone/devices/${id}`)).status, 200);
  }
});

// P06 S4a (C1): the two routes that make and save a full-size 3D shot are laptop-only, each with its own sentence. The server test sits before the
// test that spams the pairing form (that limit is per minute, and a paired phone is needed here).
const MASTER_SENTENCE = 'Make and save shots at the laptop.';
const LAPTOP_HINT = 'Open the app on the laptop.';

test('server (S4a): a paired phone that asks for a master or a save gets 403 laptop_only with exactly the sentence and the hint "Open the app on the laptop."; settings keep the generic answer', async () => {
  const code = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data.code;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${code}` });
  assert.equal(paired.status, 303);
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  try {
    const phoneCsrf = (await call({ path: '/', host: PHONE_HOST, headers: { Cookie: cookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
    const phoneSend = async (method, p, body = '{}') => {
      const r = await call({ method, path: p, host: PHONE_HOST, headers: { Cookie: cookie, 'X-CSRF-Token': phoneCsrf, Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body });
      return { status: r.status, error: JSON.parse(r.text).error };
    };
    for (const route of ['master', 'promote']) {
      const answer = await phoneSend('POST', `/api/content/c1/shots/s1/${route}`, JSON.stringify({ versionId: 'ver_x', jobId: 'job_x' }));
      assert.equal(answer.status, 403, route);
      assert.deepEqual([answer.error.code, answer.error.message, answer.error.hint], ['laptop_only', MASTER_SENTENCE, LAPTOP_HINT], route);
    }
    const settings = await phoneSend('PUT', '/api/settings');
    assert.equal(settings.status, 403);
    assert.deepEqual(settings.error, GENERIC_LAPTOP_ONLY, 'the generic answer has no hint, byte for byte as before');
  } finally {
    const id = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices.at(-1).id;
    assert.equal((await laptop('DELETE', `/api/phone/devices/${id}`)).status, 200);
  }
});

// P08 C5: choosing a clip from his reels, or his own Paper drawing, for a line is laptop-only too (the same sentence as the master and the save).
test('RED (P08 C5): the pick route is laptop-only with the sentence of the master and the save; reading a shot stays allowed', () => {
  const entry = phoneBlockEntry('POST', '/api/content/c1/shots/s1/pick');
  assert.equal(entry?.[2], MASTER_SENTENCE);
  assert.equal(phoneBlocked('POST', '/api/content/cnt_abc12345/shots/l4/pick'), true);
  for (const other of ['/api/content/c1/shots/s1/picked', '/api/content/c1/shots/s1/pick/x', '/api/content/c1/shots/pick']) assert.ok(!phoneBlocked('POST', other), other);
  assert.equal(phoneBlockEntry('GET', '/api/content/c1/shots/s1/preview'), null);
});

test('RED server (P08 C5): a paired phone that sends a clip or a drawing gets 403 laptop_only with the sentence and the hint, before any byte is read; an unpaired phone gets the same; settings keep the generic answer', async () => {
  const send = (headers, p, body) => call({ method: 'POST', path: p, host: PHONE_HOST, headers: { Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/octet-stream', ...headers }, body });
  const unpaired = await send({}, '/api/content/c1/shots/s1/pick?kind=clip&versionId=ver_x&timelineBytes=2', '{}x');
  assert.equal(unpaired.status, 403);
  assert.deepEqual([JSON.parse(unpaired.text).error.code, JSON.parse(unpaired.text).error.message, JSON.parse(unpaired.text).error.hint], ['laptop_only', MASTER_SENTENCE, LAPTOP_HINT]);
  const code = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data.code;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${code}` });
  assert.equal(paired.status, 303);
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  try {
    const phoneCsrf = (await call({ path: '/', host: PHONE_HOST, headers: { Cookie: cookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
    const phone = { Cookie: cookie, 'X-CSRF-Token': phoneCsrf };
    for (const p of ['/api/content/c1/shots/s1/pick?kind=clip&versionId=ver_x&timelineBytes=2&from=3', '/api/content/c1/shots/s1/pick?kind=drawing&versionId=ver_x']) {
      const answer = await send(phone, p, '{}clip-bytes');
      assert.equal(answer.status, 403, p);
      const { error } = JSON.parse(answer.text);
      assert.deepEqual([error.code, error.message, error.hint], ['laptop_only', MASTER_SENTENCE, LAPTOP_HINT], p);
    }
    const settings = await call({ method: 'PUT', path: '/api/settings', host: PHONE_HOST, headers: { ...phone, Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(settings.status, 403);
    assert.deepEqual(JSON.parse(settings.text).error, GENERIC_LAPTOP_ONLY, 'the generic answer has no hint, byte for byte as before');
  } finally {
    const id = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices.at(-1).id;
    assert.equal((await laptop('DELETE', `/api/phone/devices/${id}`)).status, 200);
  }
});

test('RED server (P09 test 11): a paired phone gets each image-post laptop-only route\'s own sentence with the hint; reading stays allowed; /api/settings keeps the generic answer', async () => {
  const code = JSON.parse((await laptop('POST', '/api/phone/pairing', {})).text).data.code;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${code}` });
  assert.equal(paired.status, 303);
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  try {
    const phoneCsrf = (await call({ path: '/', host: PHONE_HOST, headers: { Cookie: cookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
    const phoneSend = async (method, p) => {
      const r = await call({ method, path: p, host: PHONE_HOST, headers: { Cookie: cookie, 'X-CSRF-Token': phoneCsrf, Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
      return { status: r.status, error: JSON.parse(r.text).error };
    };
    for (const [route, sentence] of [
      ['/api/image-posts/ip_abc123/undo', 'Undo this at the laptop.'],
      ['/api/image-posts/ip_abc123/single', 'Make the picture at the laptop.'],
      ['/api/image-posts/ip_abc123/export-single', 'Export the picture at the laptop.'],
    ]) {
      const refused = await phoneSend('POST', route);
      assert.equal(refused.status, 403, route);
      assert.equal(refused.error.code, 'laptop_only');
      assert.equal(refused.error.message, sentence);
      assert.equal(refused.error.hint, 'Open the app on the laptop.');
      assert.notEqual((await phoneSend('GET', route)).status, 403, `reading ${route} is not a laptop-only refusal`);
    }
    const settings = await phoneSend('PUT', '/api/settings');
    assert.equal(settings.status, 403);
    assert.deepEqual(settings.error, GENERIC_LAPTOP_ONLY, 'an existing entry keeps the generic answer, byte for byte, hint null');
  } finally {
    const id = JSON.parse((await laptop('GET', '/api/phone')).text).data.devices.at(-1).id;
    assert.equal((await laptop('DELETE', `/api/phone/devices/${id}`)).status, 200);
  }
});


test('server: any other name is refused, and pairing exists on the phone name only', async () => {
  assert.equal((await call({ path: '/api/health', host: 'other.tail0test.ts.net' })).status, 403);
  // Through the forwarding, a tailnet device could name 127.0.0.1 as Host: a forwarded request is never the laptop.
  assert.equal((await call({ path: '/launch?k=x', headers: { 'X-Forwarded-For': '100.64.0.7' } })).status, 403);
  assert.equal((await call({ path: '/api/overview', headers: { Cookie: laptopCookie, 'X-Forwarded-Host': PHONE_HOST } })).status, 403);
  assert.equal((await call({ path: '/pair', host: `127.0.0.1:${port}`, headers: { Cookie: laptopCookie } })).status, 404, 'pairing exists on the phone name only');
});

test('server: spamming the pairing form has its own limit and never blocks the laptop', async () => {
  const form = { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` };
  const codes = [];
  for (let i = 0; i < 11; i += 1) codes.push((await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: form, body: 'code=AAAAAAAA' })).status);
  assert.equal(codes.at(-1), 429, '10 tries a minute on the pairing form');
  assert.equal((await laptop('POST', '/api/phone/pairing', {})).status, 200, 'the laptop is not rate-limited by it');
});

// ---- Fix 5: Tailscale-Funnel-Request (public internet) is always refused ----
test('server: a request carrying Tailscale-Funnel-Request is refused even on the phone name (Funnel = public internet)', async () => {
  // Without the fix, a Funnel request to the phone name would be treated as viaPhone=true and
  // would pass the guard (reaching paired-device logic). With the fix it must be 403.
  const r1 = await call({ path: '/api/health', host: PHONE_HOST, headers: { 'Tailscale-Funnel-Request': 'yes' } });
  assert.equal(r1.status, 403, 'Funnel request on phone name must be refused (public internet, not a phone)');
  // Localhost with Funnel header must also be refused (FORWARDED already covered this path, but verify)
  const r2 = await call({ path: '/api/health', headers: { 'Tailscale-Funnel-Request': 'yes' } });
  assert.equal(r2.status, 403, 'Funnel request on localhost must also be refused');
});


// ---- P06 S4a (C1): the two routes that make and save a full-size 3D shot are laptop-only, each with its own sentence ----

test('S4a: phoneBlockEntry names the master route and the promote route, with the sentence "Make and save shots at the laptop."; reading them stays open', () => {
  for (const [route, name] of [['master', 'master'], ['promote', 'promote']]) {
    const entry = phoneBlockEntry('POST', `/api/content/c1/shots/s1/${route}`);
    assert.ok(entry, `POST .../${name} is laptop-only`);
    assert.equal(entry[2], MASTER_SENTENCE, name);
    assert.match(entry[2], /\.$/, 'every route sentence ends with a full stop');
    assert.equal(phoneBlocked('POST', `/api/content/c1/shots/s1/${route}`), true, name);
    assert.equal(phoneBlockEntry('GET', `/api/content/c1/shots/s1/${route}`), null, `reading ${name} is fine`);
  }
  assert.equal(phoneBlockEntry('POST', '/api/content/c1/shots/s1/remake')[2], 'Shots are made at the laptop: the next render needs your attention there.', 'the remake sentence is unchanged');
  assert.equal(phoneBlockEntry('PUT', '/api/settings')[2], undefined, 'settings keeps the generic answer');
  assert.equal(phoneBlockEntry('POST', '/api/content/c1/shots/s1/other'), null, 'only these two routes are named');
});

test('a phone cannot write to a sub-path of the brand memory either (the row blocks the path and everything under it); reading stays open', () => {
  for (const [m, p] of [['PUT', '/api/brand-memory'], ['PUT', '/api/brand-memory/'], ['PUT', '/api/brand-memory/notes'], ['POST', '/api/brand-memory/import'], ['DELETE', '/api/brand-memory/x']]) {
    assert.ok(phoneBlocked(m, p), `${m} ${p}`);
  }
  for (const [m, p] of [['GET', '/api/brand-memory'], ['GET', '/api/brand-memory/notes'], ['HEAD', '/api/brand-memory/notes']]) {
    assert.ok(!phoneBlocked(m, p), `${m} ${p}`);
  }
  assert.ok(!phoneBlocked('PUT', '/api/brand-memory-other'), 'a different name that only starts the same is not this row');
});
