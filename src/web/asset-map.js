// The new screens open at once: the v5 shell names its files /b/<hash>/..., where <hash> stands for everything in public/, so
// the browser may keep them for good and asks for none at the next visit. After a change and a restart the hash, and so every
// address, is new. /b/<hash>/<path> is the same file as /<path>: src/server.js cuts the start off before every rule it has.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const KEEP_FOR_GOOD = 'public, max-age=31536000, immutable';

// /b/<any>/ and then the app's own code folders, with plain names only: no %, no "..", no "//", no name that starts or ends
// with a dot, so no other spelling of a path gets through.
const ASSET = /^\/b\/([\w-]+)(\/(?:v5|v2|js)(?:\/[\w-]+(?:\.[\w-]+)*)+)$/;
// Static imports and re-exports of the app's own files (`import(` is a dynamic import and is not followed).
const STATIC_IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?['"](\.[^'"]+)['"]/g;
// One line of public/v5/core/routes.js: a screen's name and the module its import() loads.
const ROUTE = /^\s*(\w+):\s*screen\([^\n]*?import\('([^']+)'\)/gm;
const START = '/v5/app.js';
// What sends the files: after a change there (a file's type, a header) the browser must ask for all of them again.
const SENDER = new URL('./http.js', import.meta.url);

/** '/b/<hash>/v5/a.js' -> { hash, pathname: '/v5/a.js' }; anything else is null. */
export function assetPath(pathname) {
  const found = ASSET.exec(pathname);
  return found ? { hash: found[1], pathname: found[2] } : null;
}

// Folder by folder: on Windows Node's own recursive listing takes about five times as long.
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));

const stampOf = (file) => {
  const { size, mtimeMs } = fs.statSync(file);
  return `${size}\0${mtimeMs}`;
};

/**
 * { hash, unchanged }: one short hash over the name, size and time of every file under publicDir and over what sends them;
 * unchanged(file) = the file is still as it was when the hash was made (a file changed since then must not be kept under it).
 */
export function publicState(publicDir, sender = SENDER) {
  const stamps = new Map(filesUnder(publicDir).sort().map((file) => [file, stampOf(file)]));
  const hash = crypto.createHash('sha256').update(fs.readFileSync(sender));
  for (const [file, stamp] of stamps) hash.update(`${path.relative(publicDir, file)}\0${stamp}\n`);
  const unchanged = (file) => {
    try {
      return stampOf(file) === stamps.get(file);
    } catch {
      return false; // it is gone: serveFile says so
    }
  };
  return { hash: hash.digest('hex').slice(0, 12), unchanged };
}

/**
 * { hash, unchanged, first, routes }: `first` = what the app and Home import (named in the shell), `routes` = per screen of routes.js the
 * rest of what it imports (named by core/router.js just before it loads the screen).
 */
export function buildAssetMap(publicDir) {
  const state = publicState(publicDir); // before the files are read, so that one changed meanwhile is not kept
  const known = new Map(); // url -> the urls it imports, so each file is read once
  const importsOf = (url) => {
    if (!known.has(url)) {
      const text = fs.readFileSync(path.join(publicDir, url), 'utf8');
      known.set(url, [...text.matchAll(STATIC_IMPORT)].map((m) => path.posix.join(path.posix.dirname(url), m[1])));
    }
    return known.get(url);
  };
  const graph = (entry, skip = new Set()) => {
    const seen = new Set();
    const walk = (url) => {
      if (seen.has(url) || skip.has(url)) return;
      seen.add(url);
      importsOf(url).forEach(walk);
    };
    walk(entry);
    return [...seen];
  };
  const table = fs.readFileSync(path.join(publicDir, 'v5', 'core', 'routes.js'), 'utf8');
  const entries = new Map([...table.matchAll(ROUTE)].map(([, name, spec]) => [name, path.posix.join('/v5/core', spec)]));
  const first = [...new Set([...graph(START), ...graph(entries.get('home'))])].filter((url) => url !== START);
  const loaded = new Set([START, ...first]);
  const routes = Object.fromEntries([...entries].map(([name, url]) => [name, graph(url, loaded)]));
  return { ...state, first, routes };
}

/** The v5 shell with its files under /b/<hash>/, the first modules named at once, and the other screens' lists for the router. */
export function fillShell(html, { hash, first, routes }) {
  const base = `/b/${hash}`;
  const links = first.map((url) => `<link rel="modulepreload" href="${base}${url}">\n  `).join('');
  const lists = `<script type="application/json" id="route-files">${JSON.stringify(routes)}</script>\n  `;
  return html
    .replace(/(\s(?:href|src)=")(?=\/(?:v5|v2|js)\/)/g, `$1${base}`)
    .replace('<script type="module" ', (tag) => links + lists + tag);
}

/** { html, hash, unchanged } of the filled shell. A file that cannot be read leaves the shell as it was (plain paths): the app starts. */
export function keptShell(html, publicDir, log) {
  try {
    const map = buildAssetMap(publicDir);
    return { html: fillShell(html, map), hash: map.hash, unchanged: map.unchanged };
  } catch (err) {
    log?.warn('the files of the new screens could not be listed; plain addresses are used', { error: err.message });
    return { html, hash: null };
  }
}
