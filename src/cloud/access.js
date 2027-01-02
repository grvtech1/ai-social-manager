import { createHash, randomBytes } from 'node:crypto';
import { readCookie, safeEqual } from '../web/session.js';
import { readBody, send } from '../web/http.js';

const COOKIE = '__Host-asm-trial';
const AGE = 7200;
const opaque = () => randomBytes(32).toString('base64url');
const cookie = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${token ? AGE : 0}`;
const redirect = (res, token) => send(res, 303, '', { Location: '/', 'Set-Cookie': cookie(token) });
const deny = (res) => send(res, 403, 'Request refused.');

export function trustedEdge(req, { domain, origin }) {
  const h = req.headers;
  const sameHost = (s) => s === domain || s === domain + ':443';
  if (req.headersDistinct.host?.length !== 1 || !sameHost(h.host) || h['x-forwarded-proto'] !== 'https') return false;
  if (h['x-forwarded-host'] !== undefined && !sameHost(h['x-forwarded-host'])) return false;
  const read = ['HEAD', 'GET'].includes(req.method);
  if (h.origin !== undefined ? h.origin !== origin : !read) return false;
  return read || !h['sec-fetch-site'] || h['sec-fetch-site'] === 'same-origin';
}

const formField = async (req, name) => {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return null;
  const fields = new URLSearchParams((await readBody(req, 256)).toString());
  return fields.size === 1 ? fields.get(name) : null;
};

export function loginPage(res, message = '', status = 200, hybrid = false) {
  send(res, status, `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>AI PopUp · Sign in</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/trial.css"></head>
<body class="access"><main><strong>AI PopUp</strong><h1>${hybrid ? 'Open the cloud workspace' : 'Try the script planner'}</h1>
<p>Sample projects only. Your recordings and accounts stay on your computer.</p>
<form action="/login" method="post">
<label for="key">Private trial code</label>
<input id="key" name="key" type="password" autocomplete="current-password" maxlength="43" required>
<p role="alert">${message}</p><button type="submit">Sign in</button></form></main></body></html>`,
  { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin' });
}

export function trialAccess({ hash, workerHash }, now) {
  const sessions = new Map();
  const attempts = []; // One small trial. Do not key a limit by an untrusted forwarding header.
  return {
    async login(req, res) {
      while (attempts.length && attempts[0] <= now() - 60_000) attempts.shift();
      if (attempts.length >= 8) {
        res.setHeader('Retry-After', '60');
        return loginPage(res, 'Please try again in a minute.', 429, Boolean(workerHash));
      }
      attempts.push(now());
      const key = await formField(req, 'key');
      if (!key || !/^[\w-]{43}$/.test(key) || !safeEqual(createHash('sha256').update(key).digest('hex'), hash)) {
        return loginPage(res, 'Check your code and try again.', 401, Boolean(workerHash));
      }
      if (sessions.size >= 8) sessions.delete(sessions.keys().next().value);
      const token = opaque();
      sessions.set(token, { expires: now() + AGE * 1000, csrf: opaque() });
      redirect(res, token);
    },
    current(req) {
      const token = readCookie(req, COOKIE);
      const session = sessions.get(token);
      if (session && session.expires <= now()) sessions.delete(token);
      return sessions.get(token);
    },
    async logout(req, res, session) {
      if (!safeEqual(await formField(req, 'csrf'), session.csrf)) return deny(res);
      sessions.delete(readCookie(req, COOKIE));
      redirect(res, '');
    },
  };
}
