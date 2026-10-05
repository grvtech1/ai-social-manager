// Dashboard authentication: a launch key made fresh on every start (data/session.key, readable
// only by this Windows user) exchanged once for an HttpOnly, SameSite=Strict cookie. A key or
// cookie copied earlier stops working when the app restarts. Loopback binding alone
// does not stop other local users, WSL or containers from reaching 127.0.0.1.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SESSION_COOKIE = 'asm_session';

/** A new launch key for this run, written whole (scripts\\start.ps1 reads it once the app answers). */
export function newSessionKey(dataDir) {
  const file = path.join(dataDir, 'session.key');
  const key = crypto.randomBytes(32).toString('base64url');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, key, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return key;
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
  return `${SESSION_COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`;
}

// Paths reachable without the session: health probe, the launch exchange, OAuth callbacks
// (protected by their single-use state) and static code (no data, no CSRF token).
export function isPublicPath(pathname) {
  return pathname === '/api/health' || pathname === '/launch' || /^\/oauth\/(youtube|instagram)\/callback$/.test(pathname) || /^\/(css|js)\/[\w./-]+$/.test(pathname);
}
