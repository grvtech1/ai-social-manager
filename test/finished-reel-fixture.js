// A finished reel (made outside the app's own render) as its two makers file it, without FFmpeg: the version, the render row with
// the maker's own fingerprint and the `imported` timings, and small stand-in files. For the finished-reel-*.test.js files.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { canonicalJson, newId, sha256 } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { transition } from '../src/content/states.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { renderFingerprints } from '../src/media/render.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerColdOpen } from '../src/web/api-cold-open.js';
import { registerHooks } from '../src/web/api-hooks.js';
import { registerTakes } from '../src/web/api-takes.js';

export const MAKERS = ['import', 'reels.render'];

// The app's own voice is Piper, which is not set up in the tests: an app render that starts stops at once with MissingRequirement
// (no FFmpeg, no Windows voice, no network), and leaves its failed row as the proof that it started.
export const PIPER = { production: { voice: { provider: 'piper' } } };

// Later than every earlier one, also than the app's own rows made meanwhile.
const clock = (() => { let ms = 0; return () => new Date(ms = Math.max(ms + 1, Date.now())).toISOString(); })();

/** A script as an import brings it, not as the app's template writes it: the reel opens with its own line, not with a hook. */
export const asFiled = (pkg) => ({
  ...pkg,
  scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'This reel opens with a line of its own.' } : s)),
  disclosures: { ...pkg.disclosures, aiGeneratedVisuals: false, notes: ['Voice note.'] },
});

/** The fingerprint each maker stores (import-finished.js, reels-render.js): about the file, never about the package's inputs. */
const makerPrint = (maker, pkg, video) => sha256(canonicalJson(maker === 'import'
  ? { finishedImportVersion: 1, target: null, videoSha: video, package: pkg }
  : { imported: true, video }));

/** One render row with its files. `finished`: the maker of a finished reel, or null for the app's own render with `fingerprint`. */
export function fileRender(db, { contentId, versionId, pkg, finished = null, fingerprint = null }) {
  const id = newId('rnd');
  const dir = path.join(paths.media, contentId, id);
  fs.mkdirSync(dir, { recursive: true });
  const file = (name) => { const f = path.join(dir, name); fs.writeFileSync(f, `${name} of ${id}`); return f; };
  const video = file('final.mp4');
  const videoSha = sha256(fs.readFileSync(video));
  const timings = finished
    ? { imported: { from: 'final.mp4', sha256: videoSha, by: finished }, scenes: [], captionSource: 'script' }
    : { scenes: [], captionSource: 'script' };
  const at = clock();
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, video_sha256, cover_path, srt_path, duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?, 30, '{}', ?, 'indicf5-clone', '[]', 0, ?, ?)`,
    id, contentId, versionId, fingerprint ?? makerPrint(finished, pkg, videoSha), dir, video, videoSha, file('cover.png'), file('captions.srt'), JSON.stringify(timings), at, at,
  );
  return db.get('SELECT * FROM renders WHERE id = ?', id);
}

/** A video with one version and no render. Every request and job reads the settings through `w.settings()`, so a test may change Setup between two steps. */
export function video(maker, { patch = PIPER, change = (pkg) => pkg } = {}) {
  const db = freshDb('finished-reel');
  const settings = () => settingsFor(db);
  settingsFor(db, patch);
  const item = createContentItem(db, { title: 'Finished reel', series: 'ai-in-30', pillar: 'tutorial', state: 'idea' });
  const v1 = addVersion(db, item.id, change(packageFromIdea(getIdea('agents-explained'), settings())), { createdBy: maker });
  return { db, settings, setup: (p) => settingsFor(db, p), id: item.id, v1 };
}

/** The same with the finished reel filed on it. */
export function finishedReel(maker, options) {
  const w = video(maker, { change: asFiled, ...options });
  const reel = fileRender(w.db, { contentId: w.id, versionId: w.v1.id, pkg: w.v1.package, finished: maker });
  transition(w.db, w.id, 'rendered', { reason: 'filed' });
  return { ...w, reel };
}

/** The app's own finished render of the current version (its real fingerprint, a stand-in file). */
export function appRender(w) {
  const v = current(w);
  return fileRender(w.db, { contentId: w.id, versionId: v.id, pkg: v.package, fingerprint: renderFingerprints(w.db, w.settings(), w.id).plain });
}

/** PUT /api/content/:id/package through the real route: { status, json }. */
export async function serve(t, { db, settings, id }) {
  const router = createRouter();
  for (const register of [registerContent, registerHooks, registerColdOpen, registerTakes]) register(router, { db, getSettings: settings, secrets: { has: () => false } });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { return fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = `${origin}/api/content/${id}`;
  const call = async (method, where, body) => {
    const r = await fetch(`${base}${where}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: await r.json() };
  };
  return {
    put: (pkg) => call('PUT', '/package', { package: pkg }),
    detail: () => call('GET', ''),
    choose: async (index) => {
      const { json } = await call('GET', '/hooks');
      return call('POST', '/hooks/choose', { index, versionId: json.data[index]?.versionId, text: json.data[index]?.text });
    },
    coldOpen: (sceneId) => call('PUT', '/cold-open', { sceneId }),
    takesSpeed: (speed) => call('PUT', '/takes/speed', { speed }),
    upload: async (kind, file, name) => {
      const query = new URLSearchParams({ kind, usage_rights: 'owned', voice_consent: '1', filename: name, content_id: id });
      const r = await fetch(`${origin}/api/assets?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      return { status: r.status, json: await r.json() };
    },
  };
}

/** Run the video's newest queued content.render job with the app's own handler. `cloud`: a cloud token is saved. */
export async function runRenderJob(w, { cloud = false } = {}) {
  const job = w.db.get("SELECT * FROM jobs WHERE type = 'content.render' AND status = 'queued' ORDER BY created_at DESC, rowid DESC LIMIT 1");
  if (!job) throw new Error('no content.render job is queued');
  w.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
  const secrets = { has: () => cloud, get: async () => (cloud ? 'test-token' : null) };
  const handlers = createHandlers({ db: w.db, secrets, getSettings: w.settings });
  return handlers['content.render'](JSON.parse(job.payload_json), { job: { id: job.id }, log: () => {} });
}

/** His OK on the current version and a post waiting for its time, as the app stores them. */
export function approveAndSchedule(w) {
  const { id: versionId, content_hash: hash } = current(w);
  const at = clock();
  w.db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, ?, ?, ?, 'approved', 'owner', ?)", w.id, versionId, w.reel.id, hash, w.reel.video_sha256, at);
  w.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at) VALUES ('pst_1', ?, 'instagram', ?, 'apr_1', 'scheduled', 'api', '2099-01-01T00:00:00.000Z', ?, ?)", w.id, versionId, at, at);
  w.db.run("UPDATE content_items SET state = 'scheduled', approved_version_id = ? WHERE id = ?", versionId, w.id);
}

/** Everything a refusal must leave as it was. */
export const stored = (w) => JSON.stringify([
  w.db.get('SELECT state, approved_version_id, current_version_id, title FROM content_items WHERE id = ?', w.id),
  w.db.all('SELECT * FROM approvals'), w.db.all('SELECT * FROM posts'), w.db.all('SELECT id FROM content_versions'), w.db.all('SELECT id FROM renders'), w.db.all('SELECT id FROM jobs'),
]);

export const current = (w) => {
  const row = w.db.get('SELECT v.* FROM content_versions v JOIN content_items c ON c.current_version_id = v.id WHERE c.id = ?', w.id);
  return { ...row, package: JSON.parse(row.package_json) };
};
export const rendersOf = (w, versionId) => w.db.all('SELECT * FROM renders WHERE version_id = ? ORDER BY rowid', versionId);
export const withWords = (pkg, words) => ({
  ...pkg,
  topic: { ...pkg.topic, title: `${words} title` },
  platforms: {
    youtube: { ...pkg.platforms.youtube, title: `${words} title`, description: `${words} description`, tags: ['ai'] },
    instagram: { ...pkg.platforms.instagram, caption: `${words} caption`, hashtags: ['#ai'] },
  },
});
export const animated = (pkg) => ({ ...pkg, presenter: { mode: 'animated', assetId: null, focusY: 0.4 } });
export const withNarration = (pkg, text) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: text } : s)) });
