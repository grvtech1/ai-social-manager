import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { ROOT } from '../config.js';
import { AppError } from '../core/errors.js';
import { send, ok, serveFile, fail, SECURITY_HEADERS } from '../web/http.js';
import { safeEqual } from '../web/session.js';
import { trialAccess, loginPage, trustedEdge } from './access.js';
import { sampleWorkspace } from './workspace.js';
import { hybridUi } from './hybrid-ui.js';

const assets = path.join(ROOT, 'public');
const assetsAllowed = [
  /^\/v5\/(?:core|strings|ui|features\/(?:home|script))\/[\w.-]+\.js$/,
  /^\/v5\/(?:trial\.js|css\/(?:base|script|tokens|components)\.css)$/,
  /^\/v5\/(?:look\/desk\.webp|looks\/(?:d3a|riso|clip|face|scr)\.jpg)$/,
  /^\/v2\/fonts\/[\w-]+\.woff2$/,
];
const serve = (req, res, file) => serveFile(req, res, path.join(assets, file), assets, { cache: 'private, no-store' });
const refused = (res, status, message) => send(res, status, { ok: false, data: null, error: { code: 'trial', message } });

function planner(res, csrf, hasWorker = false) {
  send(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="csrf-token" content="${csrf}"><title>AI PopUp · Script planner</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/v5/css/tokens.css"><link rel="stylesheet" href="/v5/css/base.css">
<link rel="stylesheet" href="/v5/css/components.css"><link rel="stylesheet" href="/v5/css/script.css">
<link rel="stylesheet" href="/trial.css"><script type="module" src="/v5/trial.js"></script></head>
<body><header class="trial-bar"><strong>AI PopUp</strong><span class="tag">Cloud trial</span>
<form action="/logout" method="post"><input type="hidden" name="csrf" value="${csrf}"><button class="btn">Sign out</button></form></header>
<main class="script-page"><h1>Script planner</h1>
<p>Shared samples reset on restart. Uploads, AI generation${hasWorker ? '' : ', rendering'} and publishing are off.</p>
${hasWorker ? '<p><a href="/">Open the workspace for laptop previews</a></p>' : ''}
<label class="sample-switch">Sample script <select id="samples" disabled></select></label>
<p id="status" role="status">Opening the sample…</p><div id="workspace"></div></main></body></html>`, {
    'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': SECURITY_HEADERS['Content-Security-Policy'].replace(' https://images.pexels.com', ''),
  });
}

export function trialServer(config, now = Date.now) {
  const workspace = sampleWorkspace(config.workerHash, now);
  const hybrid = config.workerHash && hybridUi(workspace);
  const access = trialAccess(config, now);
  const writes = [];
  async function handle(req, res) {
    const read = ['GET', 'HEAD'].includes(req.method);
    if (!/^\/(?!\/)/.test(req.url) || req.url.includes('\\')) return refused(res, 400, 'Invalid path.');
    const url = new URL(req.url, config.origin);
    const p = url.pathname;
    // Some web hosts probe / directly inside the container without TLS headers.
    // Only an anonymous, bare probe gets readiness. Never send a form over HTTP.
    const probe = req.url === '/' && !req.headers['x-forwarded-proto'] &&
      !req.headers.cookie && !req.headers.origin && !req.headers['sec-fetch-site'];
    if (read && (p === '/api/health' || probe)) return ok(res, { status: 'ok' });
    if (!trustedEdge(req, config)) return refused(res, 403, 'Check the trial domain and HTTPS proxy.');
    if (read && p === '/trial.css') return serve(req, res, '/v5/css/trial.css');
    if (!read) {
      // The trial accepts only tiny, fixed-shape forms and JSON. No uploads or streaming bodies.
      const length = req.headers['content-length'];
      if (!length || req.headers['transfer-encoding']) return refused(res, 411, 'Content length required.');
      if (Number(length) > (p === '/login' || p === '/logout' ? 256 : 4096)) return refused(res, 413, 'Request too large.');
    }
    if (req.method === 'POST' && p === '/login') return access.login(req, res);
    if (hybrid && req.url === '/worker' && req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return refused(res, 415, 'Send JSON.');
      if (Number(req.headers['content-length']) > 512) return refused(res, 413, 'Request too large.');
      return workspace.previews.worker(req, res);
    }
    const session = access.current(req);
    if (read && p === '/') {
      if (!session) return loginPage(res, '', 200, Boolean(hybrid));
      return hybrid ? hybrid.page(res, session.csrf) : planner(res, session.csrf);
    }
    if (!session) return refused(res, 401, 'Sign in to the trial.');
    if (hybrid && read && p === '/planner') return planner(res, session.csrf, true);
    if (hybrid && read && hybrid.asset(p)) return serve(req, res, p);
    if (req.method === 'POST' && p === '/logout') return access.logout(req, res, session);
    if (read && assetsAllowed.some((pattern) => pattern.test(p))) return serve(req, res, p);
    if (!read) {
      if (!safeEqual(req.headers['x-csrf-token'], session.csrf)) return refused(res, 403, 'Reload the trial.');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return refused(res, 415, 'Send JSON.');
      while (writes.length && writes[0] <= now() - 60_000) writes.shift();
      if (writes.length >= 120) return refused(res, 429, 'Please wait a minute.');
      writes.push(now());
    }
    if (p.includes('%')) return refused(res, 400, 'Invalid path.');
    const route = workspace.match(req.method, p) ?? hybrid?.match(req.method, p);
    if (!route) return refused(res, 404, 'Unavailable in the trial.');
    return route.handler(req, res, route.params, url);
  }
  const server = http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err instanceof AppError && err.status < 500) return fail(res, err);
      refused(res, 500, 'The trial could not complete that request.');
    });
  });
  server.once('close', workspace.close);
  return server;
}

export async function startTrial(config) {
  const server = trialServer(config);
  server.listen(config.port, config.host);
  await once(server, 'listening');
  console.log(`AI PopUp trial listening on ${config.host}:${config.port} (samples only)`);
  const stop = () => {
    server.close();
    setTimeout(() => server.closeAllConnections(), 5000).unref();
  };
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, stop);
  server.once('close', () => {
    for (const signal of ['SIGTERM', 'SIGINT']) process.off(signal, stop);
  });
  return server;
}
