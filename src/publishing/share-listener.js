// The share listener: a port of its own that answers GET/HEAD /share/<token> and nothing else, so a tunnel pointed
// ONLY at it never exposes the dashboard or the API. Instagram fetches from it: the video in the public_url upload
// method, his chosen cover as cover_url. It is open only while a valid tunnel address is named on this PC
// (publicBaseUrl in data/local-tools.json, see publicBaseOrigin): without one nobody outside can reach it anyway.
// Settings saves and a timer re-check it, so adding or removing the tunnel takes effect within a minute.
import http from 'node:http';
import { resolveShare } from './shares.js';
import { serveFile } from '../web/http.js';
import { publicBaseOrigin } from '../core/local-tools.js';

const PER_MINUTE = 120; // Instagram fetches a file or two per post; anything far beyond that is not Instagram

/** The tunnel origin named on this PC, or null when none (or not a plain https address) is named. */
export function tunnelOrigin() {
  try {
    return publicBaseOrigin();
  } catch {
    return null;
  }
}

export function createShareListener({ db, port, host, mediaDir, log }) {
  let server = null; // the open listener
  // A closed listener keeps the port until its downloads finish (Instagram may still be fetching a video):
  // a reopen meanwhile waits for it, instead of failing with "address in use".
  let closing = null;
  let wanted = false;
  let window = { start: 0, count: 0 };

  const refuse = (res, status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff', ...(status === 429 ? { 'Retry-After': '60' } : {}) });
    res.end(text);
  };

  const handle = (req, res) => {
    const now = Date.now();
    if (now - window.start >= 60_000) window = { start: now, count: 0 };
    window = { ...window, count: window.count + 1 };
    if (window.count > PER_MINUTE) return refuse(res, 429, 'Too many requests');
    const m = String(req.url ?? '').match(/^\/share\/([A-Za-z0-9_-]{40,})$/);
    const file = m && (req.method === 'GET' || req.method === 'HEAD') ? resolveShare(db, m[1]) : null;
    if (!file) return refuse(res, 404, 'Not found');
    serveFile(req, res, file, mediaDir);
  };

  function start() {
    if (!wanted || server || closing) return;
    const s = http.createServer(handle);
    server = s;
    s.on('error', (err) => {
      log.warn(`share listener unavailable on port ${port}: ${err.message} (only needed for links Instagram fetches)`);
      if (server === s) server = null; // the next check tries again
    });
    s.listen(port, host, () => log.info(`share listener open on port ${port} (a tunnel is named in data/local-tools.json)`));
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
    log.info('share listener closed (no valid tunnel named in data/local-tools.json)');
  }

  return {
    /** Open the listener while a valid tunnel origin is named on this PC, close it otherwise. */
    sync(origin = tunnelOrigin()) {
      if (origin) open();
      else close();
    },
    /** True once the listener is accepting connections. */
    isOpen: () => Boolean(server?.listening),
    close,
  };
}
