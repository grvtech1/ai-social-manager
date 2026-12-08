import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { assertLoopbackHost } from '../src/config.js';
import { publicBaseOrigin } from '../src/core/local-tools.js';
import { parseCfAccessConfig, parsePublicOrigin, readCloudConfig } from '../src/web/cloud-config.js';
import {
  clearCloudSessionCookie,
  CLOUD_COOKIE,
  cloudSessionCookie,
  createCfAccessVerifier,
  createCloudSessions,
  hashPassword,
  verifyPassword,
} from '../src/web/cloud-auth.js';
import { createGuard } from '../src/web/http.js';
import { AppError } from '../src/core/errors.js';

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('cloud-config validates HTTPS public origin and fails closed on incomplete setup', (t) => {
  assert.equal(readCloudConfig({}), null);
  assert.throws(() => assertLoopbackHost('0.0.0.0'), /Refusing to bind/);
  assert.doesNotThrow(() => assertLoopbackHost('0.0.0.0', { allowNonLoopback: true }));

  assert.throws(() => parsePublicOrigin('http://studio.example.com'), /plain https/);
  assert.throws(() => parsePublicOrigin('https://studio.example.com/sub'), /plain https/);
  assert.throws(() => parsePublicOrigin('https://user:pass@studio.example.com'), /plain https/);

  assert.throws(() => readCloudConfig({ ASM_TRUST_PROXY: '1' }), /requires ASM_PUBLIC_ORIGIN/);
  assert.throws(() => readCloudConfig({ ASM_PUBLIC_ORIGIN: 'https://studio.example.com' }), /requires ASM_PASSWORD_HASH/);
  assert.throws(() => parseCfAccessConfig({ ASM_CF_ACCESS_TEAM: 'myteam' }), /must both be set/);

  const dir = tmpDir('asm-cloud-cfg-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const hash = hashPassword('super-strong-passphrase');
  const cfg = readCloudConfig({
    ASM_PUBLIC_ORIGIN: 'https://studio.example.com',
    ASM_SHARE_PUBLIC_ORIGIN: 'https://media.example.com',
    ASM_TRUST_PROXY: '1',
    ASM_PASSWORD_HASH: hash,
    ASM_CF_ACCESS_TEAM: 'myteam',
    ASM_CF_ACCESS_AUD: 'aud-123',
  }, { dataDir: dir });

  assert.equal(cfg.publicOrigin, 'https://studio.example.com');
  assert.equal(cfg.shareOrigin, 'https://media.example.com');
  assert.equal(cfg.host, 'studio.example.com');
  assert.equal(cfg.trustProxy, true);
  assert.equal(cfg.cfAccess.issuer, 'https://myteam.cloudflareaccess.com');
  assert.equal(cfg.cfAccess.aud, 'aud-123');

  // Quoted hash from copy-paste into Docker env_file still verifies identically.
  const quotedCfg = readCloudConfig({ ASM_PUBLIC_ORIGIN: 'https://studio.example.com', ASM_PASSWORD_HASH: `'${hash}'` });
  assert.equal(verifyPassword('super-strong-passphrase', quotedCfg.passwordHash), true);
});

test('publicBaseOrigin honours valid ASM_SHARE_PUBLIC_ORIGIN and rejects invalid values', () => {
  assert.equal(publicBaseOrigin({ env: { ASM_SHARE_PUBLIC_ORIGIN: 'https://media.example.com' } }), 'https://media.example.com');
  assert.throws(() => publicBaseOrigin({ env: { ASM_SHARE_PUBLIC_ORIGIN: 'http://media.example.com' } }), /not a plain https address/);
});

test('cloud-auth scrypt hashing, session persistence across restarts, and generation revocation', (t) => {
  assert.throws(() => hashPassword('short'), /at least 8/);
  const h = hashPassword('correct horse battery staple');
  assert.equal(verifyPassword('correct horse battery staple', h), true);
  assert.equal(verifyPassword('wrong-password', h), false);
  assert.equal(verifyPassword('', h), false);
  assert.equal(verifyPassword('correct horse battery staple', 'scrypt$bad'), false);

  const dir = tmpDir('asm-cloud-sess-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let clock = 1_700_000_000_000;
  const s1 = createCloudSessions({ dataDir: dir, ttlMs: 60_000, now: () => clock });
  const tok = s1.issue();
  assert.equal(s1.verify(tok), true);
  assert.equal(s1.verify(`${tok}tamper`), false);

  // New session manager reading persisted key and generation survives container restart.
  const s2 = createCloudSessions({ dataDir: dir, ttlMs: 60_000, now: () => clock });
  assert.equal(s2.verify(tok), true);

  // Logout revokes every issued token immediately via persisted generation bump.
  s2.revokeAll();
  assert.equal(s2.verify(tok), false);
  const tok2 = s2.issue();
  assert.equal(s2.verify(tok2), true);

  clock += 61_000;
  assert.equal(s2.verify(tok2), false, 'expired token must be rejected');

  assert.match(cloudSessionCookie('abc', { secure: true }), /^asm_cloud=abc; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure$/);
  assert.match(clearCloudSessionCookie({ secure: true }), /^asm_cloud=; HttpOnly; SameSite=Lax; Path=\/; Max-Age=0; Secure$/);
});

test('createCfAccessVerifier validates RS256 JWT signature, audience, issuer, and expiry via JWKS', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'k-test-1';
  const signJwt = (claims, kid = 'k-test-1') => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
    const b = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${b}`), privateKey).toString('base64url');
    return `${h}.${b}.${sig}`;
  };
  let clock = 1_700_000_000_000;
  const sec = Math.floor(clock / 1000);
  const verifier = createCfAccessVerifier({
    issuer: 'https://demo.cloudflareaccess.com',
    certsUrl: 'https://demo.cloudflareaccess.com/cdn-cgi/access/certs',
    aud: 'aud-tag-xyz',
    now: () => clock,
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }),
  });

  const valid = signJwt({ iss: 'https://demo.cloudflareaccess.com', aud: ['aud-tag-xyz'], email: 'owner@example.com', exp: sec + 300 });
  assert.deepEqual(await verifier(valid), { ok: true, email: 'owner@example.com' });
  assert.deepEqual(await verifier(''), { ok: false, reason: 'missing_token' });
  assert.deepEqual(await verifier(`${valid}x`), { ok: false, reason: 'bad_signature' });
  assert.deepEqual(await verifier(signJwt({ iss: 'https://evil.cloudflareaccess.com', aud: ['aud-tag-xyz'], exp: sec + 300 })), { ok: false, reason: 'bad_issuer' });
  assert.deepEqual(await verifier(signJwt({ iss: 'https://demo.cloudflareaccess.com', aud: ['other'], exp: sec + 300 })), { ok: false, reason: 'bad_aud' });
  assert.deepEqual(await verifier(signJwt({ iss: 'https://demo.cloudflareaccess.com', aud: ['aud-tag-xyz'], exp: sec - 120 })), { ok: false, reason: 'expired' });
});

test('createGuard protects cloud mode (Host, HTTPS proxy, CSRF, Origin, Funnel, login throttling) without relaxing loopback', () => {
  const guard = createGuard({
    port: 8787,
    csrfToken: 'csrf-tok',
    sessionKey: 'local-sk',
    cloud: {
      publicOrigin: 'https://studio.example.com',
      host: 'studio.example.com',
      trustProxy: true,
      allowHttpLocalhost: false,
      verifySession: (tok) => tok === 'good-cloud-tok',
    },
  });

  // Loopback /api/health works for container HEALTHCHECK without proxy headers.
  assert.deepEqual(guard({ method: 'GET', headers: { host: '127.0.0.1:8787' } }, '/api/health'), { viaPhone: false, viaCloud: false });

  // Funnel and plaintext proxy requests are always blocked.
  assert.throws(
    () => guard({ method: 'GET', headers: { host: 'studio.example.com', 'tailscale-funnel-request': '1', 'x-forwarded-proto': 'https' } }, '/login'),
    (e) => e instanceof AppError && e.code === 'bad_host' && e.status === 403,
  );
  assert.throws(
    () => guard({ method: 'GET', headers: { host: 'studio.example.com', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-proto': 'http' } }, '/login'),
    (e) => e instanceof AppError && e.code === 'bad_host' && e.status === 403,
  );
  assert.throws(
    () => guard({ method: 'GET', headers: { host: 'evil.example', 'x-forwarded-proto': 'https' } }, '/'),
    (e) => e instanceof AppError && e.code === 'bad_host' && e.status === 403,
  );

  // Cloud requests require valid asm_cloud cookie outside public paths (/launch is blocked over cloud).
  assert.throws(
    () => guard({ method: 'GET', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https' } }, '/launch'),
    (e) => e instanceof AppError && e.code === 'unauthenticated' && e.status === 401,
  );
  assert.deepEqual(guard({ method: 'GET', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', cookie: `${CLOUD_COOKIE}=good-cloud-tok` } }, '/api/overview'), { viaPhone: false, viaCloud: true });

  // Cloud API writes still require exact public Origin + CSRF header.
  assert.throws(
    () => guard({ method: 'POST', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', origin: 'https://evil.example', 'x-csrf-token': 'csrf-tok', cookie: `${CLOUD_COOKIE}=good-cloud-tok` } }, '/api/settings'),
    (e) => e instanceof AppError && e.code === 'bad_origin' && e.status === 403,
  );
  assert.throws(
    () => guard({ method: 'POST', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', origin: 'https://studio.example.com', cookie: `${CLOUD_COOKIE}=good-cloud-tok` } }, '/api/settings'),
    (e) => e instanceof AppError && e.code === 'csrf' && e.status === 403,
  );
  assert.deepEqual(
    guard({ method: 'POST', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', origin: 'https://studio.example.com', 'x-csrf-token': 'csrf-tok', cookie: `${CLOUD_COOKIE}=good-cloud-tok` } }, '/api/settings'),
    { viaPhone: false, viaCloud: true },
  );

  // Brute-force /login throttling blocks excess tries (429).
  for (let i = 0; i < 12; i += 1) {
    guard({ method: 'POST', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', origin: 'https://studio.example.com' } }, '/login');
  }
  assert.throws(
    () => guard({ method: 'POST', headers: { host: 'studio.example.com', 'x-forwarded-proto': 'https', origin: 'https://studio.example.com' } }, '/login'),
    (e) => e instanceof AppError && e.status === 429,
  );
});

test('server.js cloud mode serves /login, sets Secure session, unlocks HTTPS Instagram OAuth, and revokes on /logout', { timeout: 30_000 }, async (t) => {
  const dataDir = tmpDir('asm-cloud-srv-');
  const port = 19870 + Math.floor(Math.random() * 500);
  const hash = hashPassword('cloud-e2e-passphrase-1');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      ASM_DATA_DIR: dataDir,
      ASM_HOST: '127.0.0.1',
      ASM_PORT: String(port),
      ASM_SHARE_PORT: String(port + 1),
      ASM_NO_WORKER: '1',
      ASM_PUBLIC_ORIGIN: 'https://studio.example.com',
      ASM_TRUST_PROXY: '1',
      ASM_ALLOW_HTTP_CLOUD_TEST: '1',
      ASM_PASSWORD_HASH: hash,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (!child.killed) child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let logs = '';
  child.stdout.on('data', (c) => { logs += c; });
  child.stderr.on('data', (c) => { logs += c; });

  const deadline = Date.now() + 15_000;
  let healthy = false;
  while (Date.now() < deadline && !healthy) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) healthy = true;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  assert.equal(healthy, true, `cloud server failed to become healthy:\n${logs}`);

  const cloudHeaders = (extra = {}) => ({
    Host: 'studio.example.com',
    'X-Forwarded-For': '203.0.113.10',
    'X-Forwarded-Proto': 'https',
    ...extra,
  });

  const call = (reqPath, { method = 'GET', headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers: cloudHeaders(headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body != null) req.end(body);
    else req.end();
  });

  // Unauthenticated browser GET redirects to /login instead of showing laptop scripts\start.ps1 message.
  const anon = await call('/');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.location, '/login');

  const loginPage = await call('/login');
  assert.equal(loginPage.status, 200);
  const loginHtml = loginPage.text;
  assert.match(loginHtml, /<form method="post" action="\/login">/);
  assert.doesNotMatch(loginHtml, /<script|<style/i);

  const badLogin = await call('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://studio.example.com' },
    body: 'password=wrong-pass',
  });
  assert.equal(badLogin.status, 403);

  const goodLogin = await call('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://studio.example.com' },
    body: 'password=cloud-e2e-passphrase-1',
  });
  assert.equal(goodLogin.status, 303);
  assert.equal(goodLogin.headers.location, '/');
  const setCookieHeader = Array.isArray(goodLogin.headers['set-cookie']) ? goodLogin.headers['set-cookie'][0] : String(goodLogin.headers['set-cookie'] ?? '');
  assert.match(setCookieHeader, /^asm_cloud=/);
  const cookiePair = setCookieHeader.split(';')[0];

  const dash = await call('/', { headers: { Cookie: cookiePair } });
  assert.equal(dash.status, 200);
  const csrf = dash.text.match(/name="csrf-token" content="([^"]+)"/)?.[1];
  assert.ok(csrf, 'authenticated dashboard includes CSRF meta tag');

  const accountsRes = await call('/api/accounts', { headers: { Cookie: cookiePair } });
  const accounts = JSON.parse(accountsRes.text);
  assert.equal(accounts.data.youtube.redirectUri, 'https://studio.example.com/oauth/youtube/callback');
  assert.equal(accounts.data.instagram.redirectUri, 'https://studio.example.com/oauth/instagram/callback');
  assert.equal(accounts.data.instagram.signInPossible, true, 'HTTPS origin unlocks Instagram OAuth connect');

  // Reverse-proxy X-Forwarded-Host without Host header also routes cleanly to cloud mode.
  const viaForwardedHost = await call('/api/accounts', {
    headers: { Host: `127.0.0.1:${port}`, 'X-Forwarded-Host': 'studio.example.com', Cookie: cookiePair },
  });
  assert.equal(viaForwardedHost.status, 200);

  const oauthCb = await call('/oauth/youtube/callback?error=access_denied');
  assert.match(oauthCb.text, /href="https:\/\/studio\.example\.com\/#\/publishing"/);

  const logout = await call('/logout', {
    method: 'POST',
    headers: { Cookie: cookiePair, Origin: 'https://studio.example.com', 'X-CSRF-Token': csrf },
  });
  assert.equal(logout.status, 200);
  const afterLogout = await call('/api/accounts', { headers: { Cookie: cookiePair } });
  assert.equal(afterLogout.status, 401, 'old session token must be revoked after logout');
});
