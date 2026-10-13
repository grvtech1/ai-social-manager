// The share listener for Instagram's public_url upload method: a port of its own that answers GET/HEAD
// /share/<token> and nothing else, so a tunnel pointed ONLY at it never exposes the dashboard or the API.
// It is open only while that upload method is chosen (13 Oct review: it used to listen all the time);
// Setup → Publishing opens or closes it on save.
import http from 'node:http';
import { resolveShare } from './shares.js';
import { serveFile } from '../web/http.js';

export function createShareListener({ db, port, host, mediaDir, log }) {
  let server = null; // the open listener
  // A closed listener keeps the port until its downloads finish (Instagram may still be fetching a video):
  // a reopen meanwhile waits for it, instead of failing with "address in use".
  let closing = null;
  let wanted = false;

  const handle = (req, res) => {
    const m = String(req.url ?? '').match(/^\/share\/([A-Za-z0-9_-]{40,})$/);
    const file = m && (req.method === 'GET' || req.method === 'HEAD') ? resolveShare(db, m[1]) : null;
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
      res.end('Not found');
      return;
    }
    serveFile(req, res, file, mediaDir);
  };

  function start() {
    if (!wanted || server || closing) return;
    const s = http.createServer(handle);
    server = s;
    s.on('error', (err) => {
      log.warn(`share listener unavailable on port ${port}: ${err.message} (only needed for Instagram public_url mode)`);
      if (server === s) server = null; // the next save in Setup tries again
    });
    s.listen(port, host, () => log.info(`share listener open on port ${port} (Instagram upload method: public_url)`));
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
    log.info('share listener closed (Instagram upload method is not public_url)');
  }

  return {
    /** Open the listener when `settings` choose public_url, close it otherwise. */
    sync(settings) {
      if (settings?.publishing?.instagram?.uploadMethod === 'public_url') open();
      else close();
    },
    /** True once the listener is accepting connections. */
    isOpen: () => Boolean(server?.listening),
    close,
  };
}
