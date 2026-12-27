// Made-up files, videos, picture posts and drafts for the tests of "Your files". Nothing here is his.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { getSettings } from '../src/core/settings.js';
import { freshDb } from './helpers.js';

let count = 0;
const stamp = (n) => new Date(Date.UTC(2026, 9, 1) + n * 60_000).toISOString();

/** One file row, with a real small file on disk unless `missing`. Later calls are newer. */
export function addFile(db, { id, kind = 'screenshot', name, rights = 'owned', credit = '', license = '', note = '', meta = null, content = null, missing = false, checked = 0 } = {}) {
  count += 1;
  const assetId = id ?? `ast_fx${String(count).padStart(6, '0')}`;
  const file = path.join(paths.uploads, `${assetId}.png`);
  if (!missing) fs.writeFileSync(file, 'made up');
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, ?, ?, ?, 'x', 'user_upload', ?, ?, ?, ?, '["youtube"]', 0, 0, ?, ?, ?, ?)`,
    assetId, kind, file, name ?? `file ${count}.png`, license, credit, rights, note, checked, content, stamp(count), meta ? JSON.stringify(meta) : null,
  );
  return assetId;
}

export function addVideo(db, id, title, packages = [{}]) {
  db.run("INSERT INTO content_items (id, title, language, state, created_at, updated_at) VALUES (?, ?, 'en', 'draft', ?, ?)", id, title, stamp(0), stamp(0));
  packages.forEach((pkg, i) => {
    const versionId = `${id}_v${i + 1}`;
    db.run(
      "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, 'h', 'owner', ?)",
      versionId, id, i + 1, JSON.stringify(pkg), stamp(i),
    );
    db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, id);
  });
  return id;
}

export function addPicturePost(db, id, title, spec) {
  db.run(
    "INSERT INTO image_posts (id, kind, title, state, origin, theme, evidence_ids_json, spec_json, created_at, updated_at) VALUES (?, 'carousel', ?, 'ready', 'manual', 'paper', '[]', ?, ?, ?)",
    id, title, JSON.stringify(spec), stamp(0), stamp(0),
  );
}

export function addDraft(db, contentId, { project = {}, base = {}, commands = [], rev = 1 } = {}) {
  db.run(
    'INSERT INTO edit_drafts (content_id, base_version_id, rev, project_json, base_json, commands_json, cursor, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    contentId, `${contentId}_v1`, rev, JSON.stringify(project), JSON.stringify(base), JSON.stringify(commands), stamp(rev),
  );
}

export function filesDb() {
  return freshDb('files');
}

/** The real content routes (upload, delete) over this database. */
export function contentRouter(db) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => getSettings(db), secrets: { has: () => false, get: () => null } });
  return router;
}

export async function call(router, method, url, body, { viaPhone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  if (!route) return { status: 'no-route' };
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  req.viaPhone = viaPhone;
  req.headers = {};
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    return { status: err.status ?? 500, error: err };
  }
  return { status: reply.status, data: reply.body?.data, raw: reply.body };
}
