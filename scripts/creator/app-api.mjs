// Call the running app's API as the signed-in owner (session cookie from data/session.key, CSRF
// token from the dashboard page). Used by the creator scripts and by hand:
//   node scripts/creator/app-api.mjs GET /api/content/<id>
//   node scripts/creator/app-api.mjs PUT /api/content/<id>/package body.json
// Git Bash: prefix with MSYS_NO_PATHCONV=1 so /api/... is not turned into a Windows path.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.ASM_BASE_URL ?? 'http://127.0.0.1:8787';

/** A client for the local app: call(method, route, body?, contentType?) → data (throws on an API error). */
export async function appClient() {
  const key = fs.readFileSync(path.join(ROOT, 'data', 'session.key'), 'utf8').trim();
  const cookie = `asm_session=${key}`;
  const page = await fetch(`${BASE}/`, { headers: { cookie } }).then((r) => r.text());
  const csrf = page.match(/name="csrf-token" content="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('No CSRF token: is the app running (scripts\\start.ps1)?');
  return async function call(method, route, body = undefined, contentType = 'application/json') {
    const res = await fetch(`${BASE}${route}`, {
      method,
      headers: { cookie, origin: BASE, 'x-csrf-token': csrf, ...(body !== undefined ? { 'content-type': contentType } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (!json?.ok) throw new Error(`${method} ${route} → ${res.status}: ${JSON.stringify(json?.error ?? json).slice(0, 400)}`);
    return json.data;
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [method, route, bodyFile] = process.argv.slice(2);
  if (!method || !route) {
    console.error('Usage: node scripts/creator/app-api.mjs METHOD /api/route [body.json]');
    process.exit(2);
  }
  const call = await appClient();
  const data = await call(method.toUpperCase(), route, bodyFile ? fs.readFileSync(bodyFile, 'utf8') : undefined);
  console.log(JSON.stringify(data, null, 1));
}
