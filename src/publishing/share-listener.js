// The share listener: a port of its own that answers GET/HEAD /share/<token> and nothing else, so a tunnel pointed
// ONLY at it never exposes the dashboard or the API. Instagram fetches from it: carousel pictures, his chosen cover as
// cover_url, the video in the public_url upload method. It is open only while a tunnel is: one named on this PC
// (publicBaseUrl in data/local-tools.json, see publicBaseOrigin) or the temporary link a publish step opens
// (src/publishing/quick-tunnel.js, `keepOpen`). Without one nobody outside can reach it anyway.
// Settings saves, the temporary link and a timer re-check it, so a change takes effect within a minute.
import http from 'node:http';
import { resolveShare, SHARE_EXTENSIONS } from './shares.js';
import { serveFile } from '../web/http.js';
import { publicBaseOrigin } from '../core/local-tools.js';
import { sleep } from '../core/util.js';

// Refused requests per minute before the listener answers 429. Only refusals count, so a flood of made-up links can
// never block Instagram's fetches of real ones.
const PER_MINUTE = 120;
// /share/<token>, optionally with the file's extension (shareUrl): the extension is only part of the link.
const SHARE_PATH = new RegExp(`^/share/([A-Za-z0-9_-]{40,})(?:${SHARE_EXTENSIONS.map((e) => `\\${e}`).join('|')})?$`);

/** The tunnel origin named on this PC, or null when none (or not a plain https address) is named. */
export function tunnelOrigin() {
  try {
    return publicBaseOrigin();
  } catch {
    return null;
  }
}

/** `keepOpen`: true while a publish step's temporary link is opening or open. */
export function createShareListener({ db, port, host, mediaDir, log, keepOpen = () => false }) {
  let server = null; // the open listener
  // A closed listener keeps the port until its downloads finish (Instagram may still be fetching a video):
  // a reopen meanwhile waits for it, instead of failing with "address in use".
  let closing = null;
  let wanted = false;
  let bindError = null;  // why the last attempt could not take the port (another program holds it)
  let refused = { start: 0, count: 0 };
  // The temporary link's check: a one-off secret link with random bytes, answered from memory, proves that what
  // answers through the tunnel is this listener (src/publishing/quick-tunnel.js).
  let probe = null;

  const refuse = (res, status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff', ...(status === 429 ? { 'Retry-After': '60' } : {}) });
    res.end(text);
  };

  const handle = (req, res) => {
    const m = String(req.url ?? '').match(SHARE_PATH);
    const fetching = m && (req.method === 'GET' || req.method === 'HEAD');
    if (fetching && probe && m[1] === probe.token) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': probe.body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : probe.body);
    }
    const file = fetching ? resolveShare(db, m[1]) : null;
    if (file) return serveFile(req, res, file, mediaDir);
    const now = Date.now();
    refused = now - refused.start >= 60_000 ? { start: now, count: 1 } : { ...refused, count: refused.count + 1 };
    return refuse(res, refused.count > PER_MINUTE ? 429 : 404, refused.count > PER_MINUTE ? 'Too many requests' : 'Not found');
  };

  function start() {
    if (!wanted || server || closing) return;
    const s = http.createServer(handle);
    server = s;
    bindError = null;
    s.on('error', (err) => {
      bindError = err;
      log.warn(`share listener unavailable on port ${port}: ${err.message} (only needed for links Instagram fetches)`);
      if (server === s) server = null; // the next check tries again
    });
    s.listen(port, host, () => log.info(`share listener open on port ${port} (a tunnel is open)`));
  }

  function open() {
    wanted = true;
    if (closing && !server) log.info('share listener reopens when the download still running on it finishes');
    start();
  }

  function close() {
    wanted = false;
    if (!server) return;
    const s = server;
    server = null;
    closing = s;
    s.close(() => {
      if (closing === s) closing = null;
      start();
    });
    s.closeIdleConnections();
    log.info('share listener closed (no tunnel open)');
  }

  return {
    /** Open the listener while a tunnel is open (named on this PC, or a publish step's temporary link), close it otherwise. */
    sync(origin = tunnelOrigin()) {
      if (origin || keepOpen()) open();
      else close();
    },
    /**
     * Opens it now and resolves true once THIS app holds the port, false when another program holds it or it is
     * not open within `timeoutMs`. A temporary link is pointed at the port only after this (never at a stranger).
     */
    async ensureOpen(timeoutMs = 10_000) {
      open();
      const end = Date.now() + timeoutMs;
      while (!server?.listening) {
        if (!server && !closing && bindError) return false;
        if (Date.now() > end) return false;
        await sleep(25);
      }
      return true;
    },
    /** The temporary link's check: answer GET /share/<token> with `body` until clearProbe(). */
    setProbe(token, body) {
      probe = { token: String(token), body: Buffer.from(body) };
    },
    clearProbe() {
      probe = null;
    },
    /** True once the listener is accepting connections. */
    isOpen: () => Boolean(server?.listening),
    close,
  };
}
