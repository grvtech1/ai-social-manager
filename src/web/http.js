// Minimal HTTP framework: routing, JSON envelopes, localhost security, static + media files.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib'; // R4-V2 F1
import { AppError, toErrorPayload } from '../core/errors.js';
import { SESSION_COOKIE, isPublicPath, readCookie, safeEqual } from './session.js';
import { PHONE_COOKIE, isPhonePublicPath, phoneBlocked } from './phone.js';
import { CLOUD_COOKIE } from './cloud-auth.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.srt': 'text/plain; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.mjs': 'text/javascript; charset=utf-8', '.map': 'application/json; charset=utf-8', // R4-V2 F1: with nosniff a module script served as octet-stream is refused
};

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https://images.pexels.com; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export function createRouter() {
  const routes = [];
  const add = (method, pattern, handler, opts = {}) => {
    const names = [];
    const re = new RegExp(`^${pattern.replace(/:[a-zA-Z_]+/g, (m) => {
      names.push(m.slice(1));
      return '([^/]+)';
    })}$`);
    routes.push({ method, re, names, handler, opts });
  };
  return {
    get: (p, h, o) => add('GET', p, h, o),
    post: (p, h, o) => add('POST', p, h, o),
    put: (p, h, o) => add('PUT', p, h, o),
    del: (p, h, o) => add('DELETE', p, h, o),
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = pathname.match(r.re);
        if (m) return { handler: r.handler, opts: r.opts, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
      }
      return null;
    },
  };
}

export function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

export const ok = (res, data, status = 200) => send(res, status, { ok: true, data, error: null });

export function fail(res, err) {
  const status = err instanceof AppError ? err.status : 500;
  send(res, status, { ok: false, data: null, error: toErrorPayload(err) });
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new AppError('payload_too_large', `Request body larger than ${Math.round(limit / 1e6)} MB`, { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, limit = 2_000_000) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new AppError('bad_json', 'Request body is not valid JSON', { status: 400 });
  }
}

/** What a file really is, from its first bytes (png, jpeg, mp4, webm, ogg, wav, mp3), or null. */
export function sniffMedia(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(16);
  fs.readSync(fd, b, 0, 16, 0);
  fs.closeSync(fd);
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (['ftyp', 'moov', 'wide', 'mdat', 'free', 'skip'].includes(b.toString('latin1', 4, 8))) return 'mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

/** Stream a request body straight to disk (uploads), enforcing a size limit. */
export function streamToFile(req, file, limit) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file, { flags: 'wx' });
    let size = 0;
    let settled = false;
    const abort = (err) => {
      if (settled) return;
      settled = true;
      req.unpipe(out);
      out.destroy();
      fs.rmSync(file, { force: true });
      reject(err);
    };
    req.on('error', (e) => abort(new AppError('upload_aborted', `Upload interrupted: ${e.message}`, { status: 400 })));
    out.on('error', (e) => abort(e));
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        abort(new AppError('payload_too_large', `File larger than ${Math.round(limit / 1e6)} MB`, { status: 413 }));
        req.resume();
      }
    });
    req.pipe(out);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve(size);
    });
  });
}

// R4-V2 F1: gzip + weak ETag for the static code under public/. The caller opts in with { compress: true }; data/, media,
// the HTML shell and API answers never do. Text types get gzip + ETag; fonts and images that are already compressed get the
// ETag (and 304) only, so a page load does not download them again; audio, video and everything else are not touched.
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.txt', '.map']);
const TAG_ONLY = new Set(['.woff2', '.woff', '.png', '.jpg', '.jpeg', '.webp', '.ico']);
const GZIP_LEVEL = 6;

const MAX_ACCEPT_ENCODING = 1024; // a real browser sends about 30 characters; a longer value is not worth parsing

/** Does this Accept-Encoding value allow gzip? Reads q-values; gzip;q=0 is no; a malformed q is no; over 1024 characters is no. */
export function acceptsGzip(header) {
  if (typeof header !== 'string' || header.length > MAX_ACCEPT_ENCODING) return false;
  let wildcard = false;
  for (const part of header.split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim().toLowerCase());
    const qParam = params.find((p) => p.startsWith('q='));
    const allowed = qParam === undefined ? true : /^q=(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(qParam) && Number(qParam.slice(2)) > 0;
    if (name === 'gzip') return allowed; // an explicit entry beats the wildcard
    if (name === '*') wildcard = allowed;
  }
  return wildcard;
}

/** Weak validator from size and mtime only (no path, no inode); the compressed variant has its own tag. */
export const weakEtag = (stat, gzip = false) => `W/"${stat.size}-${stat.mtimeMs}${gzip ? '-gz' : ''}"`;

/** 304 only for the exact tag or `*` in If-None-Match. */
const etagMatches = (header, etag) => typeof header === 'string' && header.split(',').some((t) => t.trim() === '*' || t.trim() === etag);

/**
 * Compressed copies of files, kept in memory so each file is compressed once: one entry per real path, valid for the
 * size and mtime it was made from, files up to maxFileBytes only, oldest entries dropped past maxTotalBytes.
 */
export function createGzipCache({ maxFileBytes = 1024 * 1024, maxTotalBytes = 16 * 1024 * 1024 } = {}) {
  const entries = new Map(); // real path -> { size, mtimeMs, gz }
  let bytes = 0;
  const drop = (key) => {
    bytes -= entries.get(key)?.gz.length ?? 0;
    entries.delete(key);
  };
  return {
    fits: (stat) => stat.size <= maxFileBytes,
    /** The gzip of the file at `key`: the kept copy when size and mtime are unchanged, else `compress()`'s result. */
    get(key, stat, compress) {
      if (stat.size > maxFileBytes) return null;
      const kept = entries.get(key);
      if (kept && kept.size === stat.size && kept.mtimeMs === stat.mtimeMs) return kept.gz;
      const gz = compress();
      if (kept) drop(key);
      if (gz.length > maxTotalBytes) return gz;
      while (entries.size && bytes + gz.length > maxTotalBytes) drop(entries.keys().next().value);
      entries.set(key, { size: stat.size, mtimeMs: stat.mtimeMs, gz });
      bytes += gz.length;
      return gz;
    },
    stats: () => ({ entries: entries.size, bytes }),
  };
}
const gzipCache = createGzipCache();

/**
 * Answer a public/ text file that revalidates: 304 on a matching tag, else the gzip copy when the browser takes it.
 * Returns true when it answered; otherwise the extra headers (ETag, Vary) for the ordinary plain 200.
 */
function revalidate(req, res, { real, stat, type, log, name, gzippable }) {
  const wantGzip = gzippable && acceptsGzip(req.headers['accept-encoding']) && gzipCache.fits(stat);
  const vary = gzippable ? { Vary: 'Accept-Encoding' } : {}; // only an answer that can differ by encoding varies
  const tag = weakEtag(stat, wantGzip);
  if (etagMatches(req.headers['if-none-match'], tag)) {
    res.writeHead(304, { ...SECURITY_HEADERS, 'Cache-Control': 'no-cache', ETag: tag, ...vary });
    res.end();
    return true;
  }
  if (wantGzip) {
    let gz = null;
    try {
      gz = gzipCache.get(real, stat, () => zlib.gzipSync(fs.readFileSync(real), { level: GZIP_LEVEL }));
    } catch (err) {
      log?.warn('gzip failed; serving the file uncompressed', { file: name, error: err.message });
    }
    if (gz) {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: tag, ...vary, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
      if (req.method === 'HEAD') res.end();
      else res.end(gz);
      return true;
    }
  }
  return { ETag: weakEtag(stat), ...vary };
}

/**
 * Serve a file with Range support (video seeking). `root` confines access.
 * { compress: true } (public/ only): ETag + 304 and gzip for the text types above; never for a Range request.
 * { log } receives a warning if compressing fails.
 */
export function serveFile(req, res, file, root, { compress = false, log = null } = {}) {
  const resolved = path.resolve(file);
  const base = path.resolve(root) + path.sep;
  // The real path too: a symlink or junction inside a served folder must not reach files outside it.
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const realRoot = real(root);
  const inside = Boolean(realRoot) && resolved.startsWith(base) && Boolean(real(resolved)?.startsWith(realRoot + path.sep));
  if (!inside || !fs.statSync(resolved).isFile()) {
    send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'File not found' } });
    return;
  }
  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const type = MIME[ext] ?? 'application/octet-stream';
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  // R4-V2 F1: after the containment check above. Any Range header (even one this server cannot read) keeps today's answer.
  let tagHeaders = {};
  if (compress && (COMPRESSIBLE.has(ext) || TAG_ONLY.has(ext)) && req.headers.range === undefined) {
    const revalidated = revalidate(req, res, { real: real(resolved), stat, type, log, name: path.relative(root, resolved), gzippable: COMPRESSIBLE.has(ext) });
    if (revalidated === true) return;
    tagHeaders = revalidated;
  }
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', ...tagHeaders };
  if (range) {
    const start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start < 0 || start >= stat.size) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    streamFile(fs.createReadStream(resolved, { start, end }), res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') res.end();
  else streamFile(fs.createReadStream(resolved), res);
}

/**
 * A file streamed to a response: a read error ends the response instead of the app, and a request the browser
 * dropped (every seek in a video) closes the file at once.
 */
function streamFile(source, res) {
  pipeline(source, res, (err) => { if (err && !res.headersSent) res.statusCode = 500; });
}

/**
 * Localhost hardening: Host allow-list (DNS rebinding), session cookie (other local users),
 * CSRF token + Origin for writes, rate limit.
 * Phone access (src/web/phone.js): requests for the phone's HTTPS name (Tailscale, forwarded to
 * 127.0.0.1) need a paired device key instead of the laptop session, and never reach the
 * laptop-only paths. A forwarded request is never the laptop, whatever Host it names. Returns
 * { viaPhone }.
 */
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host', 'tailscale-user-login', 'tailscale-funnel-request'];
const PAIR_PER_MINUTE = 10;
const LOGIN_PER_15MIN = 12;

function overLimit(hits, max, now = Date.now(), windowMs = 60_000) {
  while (hits.length && hits[0] < now - windowMs) hits.shift();
  hits.push(now);
  return hits.length > max;
}

export function createGuard({ port, csrfToken, sessionKey, phone = null, cloud = null }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]);
  const hits = [];
  const pairHits = [];
  const loginHits = [];
  const cloudHostMatch = (h) => Boolean(cloud?.host) && (h === cloud.host || h === `${cloud.host}:443`);
  return function guard(req, rawPathname) {
    // Decode once: the router acts on decoded params; the guards must see the same path.
    // A malformed %-sequence (e.g. %zz) is not a valid URL — refuse with 400 immediately.
    // An encoded slash or backslash would let one id hide a path segment from the per-segment phone rules
    // (`/api/assets/ast_1%2fx`): no route of this app needs one, so it is refused like a malformed sequence.
    if (/%2f|%5c/i.test(rawPathname)) throw new AppError('bad_path', 'Path contains an encoded slash', { status: 400 });
    let pathname;
    try {
      pathname = decodeURIComponent(rawPathname);
    } catch {
      throw new AppError('bad_path', 'Path contains invalid percent-encoding', { status: 400 });
    }
    const host = String(req.headers.host ?? '').toLowerCase();
    const phoneHost = phone?.host() ?? null;
    const viaPhone = Boolean(phoneHost) && (host === phoneHost || host === `${phoneHost}:443`);
    // Tailscale Funnel exposes the service to the public internet. Even when the host matches
    // the Tailscale name (which would make viaPhone true), the request is from an unknown person,
    // not the owner's personal phone. Always refuse.
    if (req.headers['tailscale-funnel-request'] !== undefined) {
      throw new AppError('bad_host', 'Requests must use http://127.0.0.1 or http://localhost', { status: 403 });
    }
    const hasForwarded = FORWARDED.some((h) => req.headers[h] !== undefined);
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim().toLowerCase();
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
    const viaCloud = Boolean(cloud) && !viaPhone && (cloudHostMatch(host) || (Boolean(cloud.trustProxy) && cloudHostMatch(forwardedHost)));
    if (!viaPhone && !viaCloud && (!hosts.has(host) || hasForwarded)) {
      throw new AppError('bad_host', 'Requests must use http://127.0.0.1 or http://localhost', { status: 403 });
    }
    if (viaCloud) {
      if (!cloud.trustProxy && hasForwarded) {
        throw new AppError('bad_host', 'Forwarded headers are disabled without proxy trust', { status: 403 });
      }
      if (cloud.trustProxy && hasForwarded && !cloud.allowHttpLocalhost && forwardedProto && forwardedProto !== 'https') {
        throw new AppError('bad_host', 'HTTPS is required through the reverse proxy', { status: 403 });
      }
    }
    if (viaPhone) {
      if (phoneBlocked(req.method, pathname)) throw new AppError('laptop_only', 'Do this on the laptop: a phone cannot change secrets, settings, accounts, Telegram, sources, backups or pairing', { status: 403 });
      if (!isPhonePublicPath(pathname) && !phone.check(readCookie(req, PHONE_COOKIE), req.headers['tailscale-user-login'])) {
        throw new AppError('phone_unpaired', 'Pair this phone first: on the laptop open Setup → Phone and type the code here', { status: 401 });
      }
    } else if (viaCloud) {
      if (!isPublicPath(pathname, { viaCloud: true }) && !cloud.verifySession(readCookie(req, CLOUD_COOKIE))) {
        throw new AppError('unauthenticated', 'Sign in at /login to open the dashboard.', { status: 401 });
      }
    } else if (!isPublicPath(pathname) && !safeEqual(readCookie(req, SESSION_COOKIE), sessionKey)) {
      throw new AppError('unauthenticated', 'Open the dashboard with scripts\\start.ps1 (it signs this browser in)', { status: 401 });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return { viaPhone, viaCloud };
    const origin = req.headers.origin;
    // Phone writes always name the phone address; cloud writes must match publicOrigin.
    if (viaPhone) {
      if (origin !== `https://${phoneHost}`) throw new AppError('bad_origin', 'Cross-site request blocked', { status: 403 });
    } else if (viaCloud) {
      if (req.headers['sec-fetch-site'] === 'cross-site' || (origin !== undefined && origin !== cloud.publicOrigin)) {
        throw new AppError('bad_origin', 'Cross-site request blocked', { status: 403 });
      }
    } else if (origin && !origins.has(origin)) {
      throw new AppError('bad_origin', 'Cross-site request blocked', { status: 403 });
    }
    // The pairing and cloud login forms are the only unauthenticated writes (no CSRF token yet), rate-limited separately.
    if (viaPhone && pathname === '/pair') {
      if (overLimit(pairHits, PAIR_PER_MINUTE)) throw new AppError('rate_limited', 'Too many tries; wait a minute', { status: 429 });
      return { viaPhone, viaCloud };
    }
    if (viaCloud && pathname === '/login') {
      if (overLimit(loginHits, LOGIN_PER_15MIN, Date.now(), 15 * 60_000)) {
        throw new AppError('rate_limited', 'Too many sign-in attempts; wait 15 minutes', { status: 429 });
      }
      return { viaPhone, viaCloud };
    }
    if (req.headers['x-csrf-token'] !== csrfToken) throw new AppError('csrf', 'Missing or invalid CSRF token — reload the page', { status: 403 });
    if (pathname !== '/api/ops/emergency-stop' && overLimit(hits, 300)) throw new AppError('rate_limited', 'Too many changes per minute; slow down', { status: 429 });
    return { viaPhone, viaCloud };
  };
}

export function mediaUrl(dataDir, file) {
  if (!file) return null;
  const rel = path.relative(dataDir, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return `/files/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
}
