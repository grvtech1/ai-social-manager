// The files the 3D page may load, and nothing else. The page lives on a private address (https://asm-moves.invalid,
// a name that cannot exist on the internet); the browser's requests for it are answered from this list in
// session.js, and every other request is refused. A file: page would be refused by the browser's rules for modules,
// and it could also read other files on this PC; an allow-list reads only the files below.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, canonicalJson } from '../../core/util.js';

export const HTML_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ORIGIN = 'https://asm-moves.invalid';

/** Bump when stage.js, the page, or the vendored files change in a way the file hashes do not show. */
export const STAGE_VERSION = 1;
/** The vendored three.js revision (src/moves/html/vendor/README.md). */
export const THREE_REVISION = '186';

const JS = 'text/javascript; charset=utf-8';
const HTML = 'text/html; charset=utf-8';
const THREE = 'vendor/three';

const ROUTES = new Map([
  ['/stage.html', { rel: 'stage.html', type: HTML }],
  ['/stage.js', { rel: 'stage.js', type: JS }],
  ['/vendor/three/three.module.js', { rel: `${THREE}/three.module.js`, type: JS }],
  ['/vendor/three/three.core.js', { rel: `${THREE}/three.core.js`, type: JS }],
  ['/vendor/three/addons/environments/RoomEnvironment.js', { rel: `${THREE}/addons/environments/RoomEnvironment.js`, type: JS }],
  ['/vendor/three/addons/geometries/RoundedBoxGeometry.js', { rel: `${THREE}/addons/geometries/RoundedBoxGeometry.js`, type: JS }],
  ['/vendor/three/addons/geometries/TextGeometry.js', { rel: `${THREE}/addons/geometries/TextGeometry.js`, type: JS }],
  ['/vendor/three/addons/loaders/FontLoader.js', { rel: `${THREE}/addons/loaders/FontLoader.js`, type: JS }],
]);

/**
 * The file behind a request URL, or null when the page is not allowed to have it. Only an exact https URL on the
 * private origin, with a listed path, no query, no fragment, no port and no credentials.
 * @param {unknown} url
 * @returns {{ file: string, type: string, path: string } | null}
 */
export function resolveAsset(url) {
  if (typeof url !== 'string') return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== ORIGIN || u.search || u.hash || u.username || u.password) return null;
  const hit = ROUTES.get(u.pathname);
  return hit ? { file: path.join(HTML_DIR, hit.rel), type: hit.type, path: u.pathname } : null;
}

const encoded = new Map();
/** The file's bytes as base64 (what Fetch.fulfillRequest wants), read once per process. */
export function readAsset(route) {
  let body = encoded.get(route.file);
  if (!body) {
    body = fs.readFileSync(route.file).toString('base64');
    encoded.set(route.file, body);
  }
  return body;
}

let font = null;
/** The 3D typeface as parsed JSON; handed to the page as data (the page never loads it). */
export function fontJson() {
  font ??= JSON.parse(fs.readFileSync(path.join(HTML_DIR, 'vendor', 'fonts', 'helvetiker_bold.typeface.json'), 'utf8'));
  return font;
}

/** Fingerprint of everything that decides what the page draws; part of every 3D move's cache hash. */
export function stageFingerprintOf({ html, js, three = THREE_REVISION, version = STAGE_VERSION }) {
  return sha256(canonicalJson({ engine: 'html', version, three, html: sha256(html), js: sha256(js) })).slice(0, 40);
}

let fingerprint = null;
export function stageFingerprint() {
  fingerprint ??= stageFingerprintOf({
    html: fs.readFileSync(path.join(HTML_DIR, 'stage.html'), 'utf8'),
    js: fs.readFileSync(path.join(HTML_DIR, 'stage.js'), 'utf8'),
  });
  return fingerprint;
}
