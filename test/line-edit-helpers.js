// Shared fixtures of the hand-edit tests (not a test file): a scripted video with the line-edit and looks routes, a caller for them.
import './helpers.js';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { getSettings } from '../src/core/settings.js';
import { currentVersion } from '../src/content/store.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLineEdit } from '../src/web/api-line-edit.js';
import { registerLooks } from '../src/web/api-looks.js';
import { newId, nowIso } from '../src/core/util.js';
import { quiet } from './p1b-fixtures.js';
import { setupScript } from './looks-make-helpers.js';

export async function call(router, method, url, body, { phone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = phone;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

export const WORDS = 'Example: an agent decides each step by itself, and a workflow does not.';
export const withScene = (id, extra) => (p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...extra } : s)) });

/** The scripted video of the looks tests, as a full AI video with no face (presenter null) unless `presenter` says otherwise. */
export function setup(opts = {}) {
  const f = setupScript({ presenter: null, ...opts });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => getSettings(f.db), secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerLineEdit(router, ctx);
  const put = (lineId, body, o) => call(router, 'PUT', `/api/content/${f.item.id}/lines/${lineId}`, body, o);
  const edit = (lineId, words, extra = {}, o) => put(lineId, { words, versionId: currentVersion(f.db, f.item.id).id, ...extra }, o);
  const renders = () => f.db.all("SELECT * FROM jobs WHERE type = 'content.render'").length;
  const looks = async () => (await call(router, 'GET', `/api/content/${f.item.id}/looks`)).body.data;
  return { ...f, router, put, edit, renders, looks, versions: () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n };
}

/** An uploaded recording of his voice for this video (the render plays it instead of making a voice). */
export function addNarrationUpload(db, contentId) {
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'audio_narration', 'x.wav', 'x.wav', 'aaaa', 'user_upload', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`,
    newId('ast'), contentId, nowIso(),
  );
}
