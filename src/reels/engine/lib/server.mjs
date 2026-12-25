// server.mjs - tiny static server on 127.0.0.1 that maps virtual paths to the engine page, vendor three, fonts, cached assets and the reel folder.
//   /engine/*  runner/page     /models/*  CC0 glTF models (assets/models-cc0)     /vendor/*  three r186     /assets/fonts/*  bundled OFL fonts     /assets/muse/*  cleaned presenter rig
//   /reel/*    the spec's folder (scene modules)         /assets/<key>    spec.assets[key]      /spec.json  /mouth.json  generated
// Containment (F3): GET/HEAD only, Host must be 127.0.0.1:<port>, one percent-decode (bad escape / NUL = 400, any backslash = 403), every served file must be inside its
// root by path AND by real path (junctions), assets and the mouth file are checked once at start, any handler throw = 500 (never a crash).
// Egress (F4): every response carries a Content-Security-Policy whose job is to stop the scene code reaching anything but this server.
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { PAGE_DIR, VENDOR_DIR, MODELS_DIR, FONTS_SRC, FONT_MAP, MUSE_RIG_JS, OUT_DIR } from './paths.mjs';
import { patchRig } from './rigpatch.mjs';
import { checkSpecPaths, formatIssue, isInside, isObject, outsideReason } from './specpaths.mjs';
import { EngineError } from './result.mjs';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ttf': 'font/ttf', '.hdr': 'application/octet-stream', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream' };

// 'unsafe-inline' is needed by the page itself (inline import map, style= attributes). Scene code already runs as same-origin script, so the CSP is about egress, not XSS:
// 'self' = this server only (127.0.0.1:<this port>), so fetch / WebSocket / img / beacon to any other host or port (also the app's API on another port) is refused.
export const CSP = ["default-src 'none'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self' data: blob:", "media-src 'self' data: blob:", "worker-src 'self' blob:", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"].join('; ');

const inside = (root, rel) => { const f = path.resolve(root, '.' + path.posix.normalize('/' + rel)); return isInside(root, f) ? f : null; };

/** spec.assets as the server serves it: published path -> file. Only a JSON object counts (a list is refused by checkSpecPaths and never served: fix round 1, Opus H1) */
const servedAssets = (S) => (isObject(S.raw.assets) ? Object.fromEntries(Object.entries(S.raw.assets).filter(([, v]) => typeof v === 'string' && v).map(([k, v]) => [k, S.rel(v)])) : {});

/** assets and the mouth file are checked at start (and again at every request, see file()): a spec path may not make the server serve a file outside the reel (the mouth file may also live in the runner out folder) */
function refuseOutside(S, mouthFile) {
  if (S.allowOutside) return;
  const issues = checkSpecPaths({ dir: S.dir, raw: { assets: S.raw.assets } });
  for (const [k, f] of Object.entries(servedAssets(S))) {                       // every entry that WILL be served, whatever the spec looked like
    const why = outsideReason(S.dir, f);
    if (why && !issues.some((i) => i.field === `assets.${k}`)) issues.push({ field: `assets.${k}`, path: f, reason: why });
  }
  if (mouthFile && ![S.dir, OUT_DIR].some((root) => !outsideReason(root, mouthFile))) {
    issues.push({ field: 'mouth.schedule', path: mouthFile, reason: 'the mouth file must be inside the spec folder or the runner out folder' });
  }
  if (issues.length) throw new EngineError('spec_path_outside', `the server will not start: ${issues.map(formatIssue).join('; ')} (--allow-outside-paths overrides)`, { issues });
}

export async function startServer({ S, pageSpec, cache, mouthFile, rigFile = MUSE_RIG_JS }) {
  refuseOutside(S, mouthFile);
  const extra = servedAssets(S);
  // containment of the files named by the spec, checked at EVERY request (a junction swapped in after the start is not followed): the reel folder for assets, the reel or the out folder for the mouth file
  const assetRoot = S.allowOutside ? null : S.dir;
  const mouthRoot = mouthFile && !S.allowOutside ? [S.dir, OUT_DIR].find((r) => !outsideReason(r, mouthFile)) ?? S.dir : null;
  const respond = (req, res, code, body, type = 'text/plain') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', ...(code === 405 ? { allow: 'GET, HEAD' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  // root = null: a fixed file of the runner (no containment needed); else the file must stay inside root after links are resolved
  const file = async (send, f, root = null) => {
    let target = f;
    try {
      if (root) { target = await fs.realpath(f); if (!isInside(await fs.realpath(root), target)) return send(403, 'no'); }
      return send(200, await fs.readFile(target), MIME[path.extname(target).toLowerCase()] || 'application/octet-stream');
    } catch { return send(404, 'not found'); }
  };
  const handle = async (req, res, port) => {
    const send = (code, body, type) => respond(req, res, code, body, type);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'GET and HEAD only');
    if (req.headers.host !== `127.0.0.1:${port}`) return send(421, 'wrong host');
    let u;
    try { u = decodeURIComponent(req.url.split('?')[0]); } catch { return send(400, 'bad escape'); }
    if (u.includes('\0')) return send(400, 'bad path');
    if (u.includes('\\')) return send(403, 'no');
    if (u === '/' || u === '/index.html') return file(send, path.join(PAGE_DIR, 'index.html'));
    if (u === '/favicon.ico') return send(204, '');
    if (u === '/spec.json') return send(200, JSON.stringify(pageSpec), 'application/json');
    if (u === '/mouth.json') return mouthFile ? file(send, mouthFile, mouthRoot) : send(404, 'no mouth schedule');
    const m = (p) => (u.startsWith(p) ? u.slice(p.length) : null);
    const under = (root, rel) => { const f = inside(root, rel); return f ? file(send, f, root) : send(403, 'no'); };
    let rel;
    if ((rel = m('/engine/')) !== null) return under(PAGE_DIR, rel);
    if ((rel = m('/vendor/')) !== null) return under(VENDOR_DIR, rel);
    if ((rel = m('/models/')) !== null) return under(MODELS_DIR, rel);                 // the CC0 models of the model3d shot: data, read-only, contained like /vendor/
    if ((rel = m('/reel/')) !== null) return under(S.dir, rel);
    if ((rel = m('/assets/fonts/')) !== null) return Object.hasOwn(FONT_MAP, rel) ? file(send, path.join(FONTS_SRC, FONT_MAP[rel])) : send(404, 'font not bundled');
    if ((rel = m('/assets/muse/')) !== null) return under(cache.muse, rel);
    if (u === '/assets/muse-rig.js') {
      let src;
      try { src = await fs.readFile(rigFile, 'utf8'); } catch (e) { console.error(`WARNING: presenter rig unreadable (${rigFile}): ${e.code || e.message}`); return send(500, 'presenter rig missing'); }
      const patched = patchRig(src);
      if (!patched) console.error('WARNING: presenter rig no longer matches the pose-fade / idle patch (lib/rigpatch.mjs); serving it unchanged (2-frame dissolve on pose changes, presenter.idle ignored)');
      return send(200, patched || src, 'text/javascript');
    }
    if (u === '/assets/pose-bbox.json') return file(send, cache.bbox);
    if (u === '/assets/inter800.typeface.json') return file(send, cache.typeface);
    if ((rel = m('/assets/')) !== null && Object.hasOwn(extra, rel)) return file(send, extra[rel], assetRoot);
    return send(404, 'not found: ' + u);
  };
  const srv = http.createServer((req, res) => {
    handle(req, res, srv.address().port).catch((e) => {
      console.error(`server: ${req.method} ${req.url}: ${e.stack || e}`);
      if (res.headersSent) res.destroy(); else respond(req, res, 500, 'server error');
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, port: srv.address().port, close: () => srv.close() })));
}
