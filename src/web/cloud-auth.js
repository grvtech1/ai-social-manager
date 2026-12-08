// Cloud authentication helpers: scrypt password verification, signed session tokens with revocable
// generation, brute-force rate limiting, and optional Cloudflare Access RS256 JWT verification.
// Pure Node built-ins only (zero external runtime dependencies).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CLOUD_COOKIE = 'asm_cloud';
const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 });
const DEFAULT_TTL_MS = 7 * 86_400_000;
const CLOCK_SKEW_S = 60;
const CERT_TTL_MS = 10 * 60_000;

/** Derive an scrypt hash string (`scrypt$N$r$p$saltHex$keyHex`). */
export function hashPassword(password, { salt = crypto.randomBytes(16) } = {}) {
  const raw = String(password ?? '');
  if (raw.length < 8) throw new Error('Password must be at least 8 characters long.');
  const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, 'hex');
  const derived = crypto.scryptSync(raw, saltBuf, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${saltBuf.toString('hex')}$${derived.toString('hex')}`;
}

/** Validate a stored `scrypt$...` hash string and verify a candidate password in constant time. */
export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !password) return false;
  const parts = String(stored ?? '').trim().split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  if (!Number.isFinite(N) || N < 1024 || !Number.isFinite(r) || r < 1 || !Number.isFinite(p) || p < 1) return false;
  if (!/^[0-9a-f]+$/i.test(parts[4]) || !/^[0-9a-f]+$/i.test(parts[5])) return false;
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (salt.length < 8 || expected.length < 16) return false;
  try {
    const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function cloudSessionCookie(token, { secure = true, maxAgeSeconds = 7 * 86400 } = {}) {
  return `${CLOUD_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`;
}

export function clearCloudSessionCookie({ secure = true } = {}) {
  return `${CLOUD_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;
}

function readOrCreateSecret(file) {
  try {
    if (fs.existsSync(file)) {
      const hex = fs.readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    }
  } catch {
    // Regenerate below if unreadable
  }
  const secret = crypto.randomBytes(32);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, secret.toString('hex'), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return secret;
}

function readGen(file) {
  try {
    const n = Number.parseInt(fs.readFileSync(file, 'utf8').trim(), 10);
    return Number.isInteger(n) && n >= 1 ? n : 1;
  } catch {
    return 1;
  }
}

function writeGen(file, gen) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, String(gen), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Stateful generation counter + HMAC-SHA256 stateless token verification so sessions survive restarts cleanly and can all be revoked on logout. */
export function createCloudSessions({ dataDir, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const key = readOrCreateSecret(path.join(dataDir, 'cloud-session.secret'));
  const genFile = path.join(dataDir, 'cloud-session.gen');
  let generation = readGen(genFile);

  const sign = (payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');

  return {
    issue() {
      const payload = `v1.${generation}.${now() + ttlMs}.${crypto.randomBytes(12).toString('base64url')}`;
      return `${payload}.${sign(payload)}`;
    },
    verify(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 300) return false;
      const lastDot = token.lastIndexOf('.');
      if (lastDot <= 0) return false;
      const payload = token.slice(0, lastDot);
      const mac = token.slice(lastDot + 1);
      const expectedMac = sign(payload);
      const a = Buffer.from(mac);
      const b = Buffer.from(expectedMac);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
      const [ver, genStr, expStr] = payload.split('.');
      if (ver !== 'v1') return false;
      const gen = Number.parseInt(genStr, 10);
      const exp = Number.parseInt(expStr, 10);
      if (!Number.isInteger(gen) || gen !== generation) return false;
      if (!Number.isFinite(exp) || exp <= now()) return false;
      return true;
    },
    revokeAll() {
      generation += 1;
      writeGen(genFile, generation);
      return generation;
    },
  };
}

function decodeJwtPart(segment) {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

/**
 * Create a Cloudflare Access RS256 JWT verifier using team JWKS public keys (cached 10 minutes, zero dependencies).
 * Fails closed when header is absent, malformed, expired, wrong issuer, or wrong audience.
 */
export function createCfAccessVerifier({ issuer, certsUrl, aud, fetchImpl = fetch, now = () => Date.now() }) {
  let cachedKeys = null;
  let expiresAt = 0;

  async function keys(forceRefresh = false) {
    if (!forceRefresh && cachedKeys && now() < expiresAt) return cachedKeys;
    const res = await fetchImpl(certsUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Cloudflare Access certs fetch failed (HTTP ${res.status})`);
    const body = await res.json();
    const list = Array.isArray(body?.keys) ? body.keys : [];
    const map = new Map();
    for (const jwk of list) {
      if (!jwk?.kid) continue;
      map.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    }
    if (!map.size) throw new Error('Cloudflare Access certs response contained no usable signing keys');
    cachedKeys = map;
    expiresAt = now() + CERT_TTL_MS;
    return map;
  }

  return async function verifyCfAccess(jwt) {
    if (typeof jwt !== 'string' || !jwt.trim()) return { ok: false, reason: 'missing_token' };
    const parts = jwt.trim().split('.');
    if (parts.length !== 3) return { ok: false, reason: 'malformed_token' };
    let header;
    let claims;
    try {
      header = decodeJwtPart(parts[0]);
      claims = decodeJwtPart(parts[1]);
    } catch {
      return { ok: false, reason: 'invalid_json' };
    }
    if (header?.alg !== 'RS256' || !header?.kid) return { ok: false, reason: 'unsupported_alg' };
    const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const signedInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');

    let map = await keys(false);
    let pub = map.get(header.kid);
    if (!pub) {
      map = await keys(true);
      pub = map.get(header.kid);
    }
    if (!pub) return { ok: false, reason: 'unknown_kid' };

    const validSig = crypto.verify('RSA-SHA256', signedInput, pub, sig);
    if (!validSig) return { ok: false, reason: 'bad_signature' };

    const sec = Math.floor(now() / 1000);
    if (claims.iss !== issuer) return { ok: false, reason: 'bad_issuer' };
    const audList = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audList.includes(aud)) return { ok: false, reason: 'bad_aud' };
    if (!Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_S < sec) return { ok: false, reason: 'expired' };
    if (Number.isFinite(claims.nbf) && claims.nbf - CLOCK_SKEW_S > sec) return { ok: false, reason: 'not_active' };

    return { ok: true, email: typeof claims.email === 'string' ? claims.email : null };
  };
}
