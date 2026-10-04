// Dashboard authentication: a per-install launch key (data/session.key, readable only by this
// Windows user) exchanged once for an HttpOnly, SameSite=Strict cookie. Loopback binding alone
// does not stop other local users, WSL or containers from reaching 127.0.0.1.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SESSION_COOKIE = 'asm_session';

export function loadSessionKey(dataDir) {
  const file = path.join(dataDir, 'session.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64url'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

export function readCookie(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function safeEqual(a, b) {
  const A = Buffer.from(String(a ?? ''));
  const B = Buffer.from(String(b ?? ''));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

export function sessionCookie(key) {
  return `${SESSION_COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
}

// Paths reachable without the session: health probe, the launch exchange, OAuth callbacks
// (protected by their single-use state) and static code (no data, no CSRF token).
export function isPublicPath(pathname) {
  return pathname === '/api/health' || pathname === '/launch' || /^\/oauth\/(youtube|instagram)\/callback$/.test(pathname) || /^\/(css|js)\/[\w./-]+$/.test(pathname);
}
