// R5 P7 helper: the guards and the read-only hashing of scripts/acceptance/r5-ai-edit.mjs.
//  - rawFs: the filesystem functions as they were BEFORE installGuards() patched them. The script uses them only to READ the live
//    data folder (hashes, one listing) and to copy two small files into the scratch folder; the app code never gets them.
//  - installGuards(): every fs write outside the scratch folder is refused and recorded, every fs access under the live app
//    folder is refused and recorded, every child process except PowerShell (the Windows secret store) is refused, and the
//    network is one host (the free Gemini endpoint) with a hard cap on generation requests. Nothing here logs a body or a key.
// Import this module first, then install the guards, then import the app (config.js reads ASM_DATA_DIR at import time).
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

export const rawFs = Object.freeze({
  createReadStream: fs.createReadStream, statSync: fs.statSync, readdirSync: fs.readdirSync, copyFileSync: fs.copyFileSync,
  mkdirSync: fs.mkdirSync, existsSync: fs.existsSync, rmSync: fs.rmSync, readFileSync: fs.readFileSync,
});

export const guardLog = { blockedWrites: [], liveAccesses: [], writesAllowed: 0, blockedSpawns: [], spawnsAllowed: [] };
export const netLog = { generationPosts: 0, gets: 0, blocked: [], cap: 3, statuses: [] };

const GEMINI_HOST = 'generativelanguage.googleapis.com';
const norm = (p) => { try { return path.resolve(String(p)).toLowerCase(); } catch { return ''; } };
const under = (p, root) => p === root || p.startsWith(root + path.sep);

/** SHA-256 of a file by streaming (no size limit), read with the unpatched functions. */
export function sha256Of(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    rawFs.createReadStream(file).on('data', (c) => hash.update(c)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/** { size, mtimeMs, sha256 } of one file, or null when it is not there. */
export async function fileFacts(file) {
  if (!rawFs.existsSync(file)) return null;
  const st = rawFs.statSync(file);
  return { size: st.size, mtimeMs: st.mtimeMs, sha256: await sha256Of(file) };
}

/** A stat-only fingerprint of a folder tree: file count, bytes, newest mtime and a digest of every "path|size|mtime" line. */
export function fingerprintTree(root) {
  const lines = [];
  const walk = (dir) => {
    for (const entry of rawFs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else { const st = rawFs.statSync(full); lines.push(`${path.relative(root, full)}|${st.size}|${Math.round(st.mtimeMs)}`); }
    }
  };
  walk(root);
  lines.sort();
  const sizes = lines.map((l) => Number(l.split('|')[1]));
  const mtimes = lines.map((l) => Number(l.split('|')[2]));
  return { files: lines.length, bytes: sizes.reduce((a, b) => a + b, 0), newestMtimeMs: Math.max(0, ...mtimes), digest: crypto.createHash('sha256').update(lines.join('\n')).digest('hex'), lines };
}

function fsGuard({ scratch, liveApp }) {
  const SCRATCH = norm(scratch);
  const LIVE = norm(liveApp);
  const checkWrite = (fn, p) => {
    if (p === undefined || p === null || typeof p === 'number') return;
    const n = norm(p);
    if (under(n, LIVE) || !under(n, SCRATCH)) {
      guardLog.blockedWrites.push(`${fn}:${n.slice(0, 90)}`);
      throw new Error(`GUARD: ${fn} outside the scratch folder refused`);
    }
    guardLog.writesAllowed += 1;
  };
  const touchesLive = (fn, p) => {
    if (p === undefined || p === null || typeof p === 'number') return false;
    const n = norm(p);
    if (!under(n, LIVE)) return false;
    guardLog.liveAccesses.push(`${fn}:${n.slice(0, 90)}`);
    return true;
  };
  const enoent = (p) => Object.assign(new Error(`ENOENT (guard): ${path.basename(String(p))}`), { code: 'ENOENT' });
  for (const fn of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'rmdirSync', 'unlinkSync', 'truncateSync', 'mkdtempSync', 'cpSync', 'utimesSync', 'chmodSync']) { const o = fs[fn]; fs[fn] = (...a) => { checkWrite(fn, a[0]); return o.apply(fs, a); }; }
  for (const fn of ['renameSync', 'copyFileSync', 'linkSync', 'symlinkSync']) { const o = fs[fn]; fs[fn] = (...a) => { checkWrite(fn, a[0]); checkWrite(fn, a[1]); return o.apply(fs, a); }; }
  { const o = fs.createWriteStream; fs.createWriteStream = (...a) => { checkWrite('createWriteStream', a[0]); return o.apply(fs, a); }; }
  { const o = fs.openSync; fs.openSync = (...a) => { if (/[wa+]/.test(String(a[1] ?? 'r'))) checkWrite(`openSync:${a[1]}`, a[0]); else if (touchesLive('openSync', a[0])) throw enoent(a[0]); return o.apply(fs, a); }; }
  { const o = fs.existsSync; fs.existsSync = (p) => (touchesLive('existsSync', p) ? false : o.call(fs, p)); }
  for (const fn of ['readFileSync', 'statSync', 'lstatSync', 'readdirSync', 'realpathSync', 'accessSync', 'createReadStream']) { const o = fs[fn]; fs[fn] = (...a) => { if (touchesLive(fn, a[0])) throw enoent(a[0]); return o.apply(fs, a); }; }
  for (const fn of ['writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'unlink', 'truncate', 'mkdtemp', 'cp']) { const o = fs.promises[fn]; fs.promises[fn] = (...a) => { checkWrite(`promises.${fn}`, a[0]); return o.apply(fs.promises, a); }; }
  for (const fn of ['rename', 'copyFile']) { const o = fs.promises[fn]; fs.promises[fn] = (...a) => { checkWrite(`promises.${fn}`, a[0]); checkWrite(`promises.${fn}`, a[1]); return o.apply(fs.promises, a); }; }
  for (const fn of ['readFile', 'stat', 'lstat', 'readdir', 'realpath', 'access']) { const o = fs.promises[fn]; fs.promises[fn] = async (...a) => { if (touchesLive(`promises.${fn}`, a[0])) throw enoent(a[0]); return o.apply(fs.promises, a); }; }
}

/** Only PowerShell (the DPAPI secret store) may start; a render would start ffmpeg, which is refused and recorded. */
function spawnGuard() {
  const allowed = (command) => /^(powershell|pwsh)(\.exe)?$/i.test(path.basename(String(command ?? '')));
  const wrap = (fn) => {
    const original = childProcess[fn];
    childProcess[fn] = (...a) => {
      const name = path.basename(String(a[0] ?? '')).slice(0, 40);
      if (!allowed(String(a[0]).split(/\s+/)[0])) { guardLog.blockedSpawns.push(`${fn}:${name}`); throw new Error(`GUARD: ${fn} ${name} refused`); }
      guardLog.spawnsAllowed.push(name);
      return original.apply(childProcess, a);
    };
  };
  for (const fn of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) wrap(fn);
}

/** The network: only the free Gemini host; at most `cap` generation POSTs (the model list GET is counted apart). Bodies stay in memory. */
function networkGuard(realFetch, { onBody }) {
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url?.url ?? url);
    const method = String(init.method ?? 'GET').toUpperCase();
    let host = '';
    try { host = new URL(href).hostname; } catch { /* not a URL */ }
    if (host !== GEMINI_HOST) { netLog.blocked.push(`${method} ${host || 'unknown'}`); throw new Error(`GUARD: request to ${host || 'unknown'} refused`); }
    if (method === 'POST') {
      if (netLog.generationPosts >= netLog.cap) { netLog.blocked.push(`POST ${host} (over the cap)`); throw new Error('GUARD: real-call cap reached'); }
      netLog.generationPosts += 1;
      onBody(String(init.body ?? ''));
    } else netLog.gets += 1;
    const res = await realFetch(url, init);
    if (method === 'POST') netLog.statuses.push(res.status); // the HTTP status only, never a body
    return res;
  };
}

/** Install every guard. `onBody` receives each outgoing generation body (in memory only). */
export function installGuards({ scratch, liveApp, onBody = () => {} }) {
  fsGuard({ scratch, liveApp });
  syncBuiltinESMExports();
  spawnGuard();
  syncBuiltinESMExports();
  networkGuard(globalThis.fetch, { onBody });
}
