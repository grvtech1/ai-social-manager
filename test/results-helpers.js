// Made-up published videos for the Results tests (test/results-numbers.test.js, test/results-claims.test.js), and the app's own
// routes to read them through. Nothing here is a real title or a real number.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { registerLearning } from '../src/web/api-learning.js';
import { registerIdeas } from '../src/web/api-ideas.js';
import { newId } from '../src/core/util.js';

export const HOUR = 3_600_000;
export const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();

/** One reading: at('views', 500, 72), at('reels_skip_rate', 42, 25, { source: 'manual_form', label: '24h' }). */
export const at = (metric, value, age = 72, extra = {}) => ({ metric, value, age, ...extra });

const HOOKS = [0, 1, 2].map((i) => ({ text: `Line ${i} for you`, angle: ['outcome', 'question', 'contrast'][i], rationale: 'r' }));
export const pkg = (extra = {}) => ({ topic: { series: 'series-a' }, hooks: HOOKS, recommendedHook: 0, scenes: [{ id: 'hook', narration: 'Line 0 for you and the rest.' }], ...extra });
/** Who spoke: his face, or an AI voice (experiments-live.js "presenter"). */
export const face = (extra = {}) => pkg({ presenter: { mode: 'camera' }, ...extra });
export const voice = (extra = {}) => pkg({ presenter: { mode: 'none' }, ...extra });

let seq = 0;

/**
 * One published post. The same `video` again is a later version of that video. `options` is the raw options_json text,
 * `trial` the Instagram trial label. Returns { post, video }.
 */
export function addVideo(db, o = {}) {
  const { platform = 'instagram', video = newId('cnt'), pillar = 'tutorial', series = 'series-a', publishedAt = ago(100), seconds = 35, mode = 'publish', trial = null, options = trial ? JSON.stringify({ trial }) : null, content = pkg(), readings = [] } = o;
  seq += 1;
  const stamp = publishedAt;
  if (!db.get('SELECT 1 FROM content_items WHERE id = ?', video)) {
    db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'published', ?, ?)", video, o.title ?? `How to fix thing ${seq}`, series, pillar, stamp, stamp);
  }
  const versionNo = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', video).n + 1;
  const version = newId('ver');
  const render = newId('rnd');
  const approval = newId('apr');
  const post = newId('pst');
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', version, video, versionNo, JSON.stringify(content), `h${seq}`, 'test', stamp);
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, tts_provider, created_at) VALUES (?, ?, ?, 'succeeded', ?, '{}', 'sarvam', ?)", render, video, version, seconds, stamp);
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, video, version, render, stamp);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, options_json, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?)",
    post, video, platform, version, approval, mode, options, publishedAt, stamp, stamp);
  addReadings(db, post, platform, publishedAt, readings);
  return { post, video };
}

export function addReadings(db, post, platform, publishedAt, readings) {
  for (const r of readings) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      post, platform, r.metric, r.value, r.collectedAt ?? new Date(Date.parse(publishedAt) + r.age * HOUR).toISOString(), r.age, r.label ?? `${[24, 72, 168].reduce((a, b) => (Math.abs(b - r.age) < Math.abs(a - r.age) ? b : a))}h`, r.source ?? 'api');
  }
}

export async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

/** A fresh database with the app's Results and rule routes on it. */
export function appFor(name = 'results') {
  const db = freshDb(name);
  settingsFor(db);
  const router = createRouter();
  const ctx = { db, secrets: { has: () => false }, getSettings: () => settingsFor(db), port: 0 };
  registerGrowth(router, ctx);
  registerLearning(router, ctx);
  registerIdeas(router, ctx);
  const get = async (url) => {
    const reply = await call(router, 'GET', url);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body.data ?? reply.body;
  };
  const post = (url, body) => call(router, 'POST', url, body);
  return { db, get, post };
}

/** The live experiment `name` as the screen gets it: the route's entry and its stored platforms. */
export async function liveOf(app, variable) {
  const live = await app.get('/api/experiments/live');
  const all = await app.get('/api/experiments');
  const row = all.find((e) => e.variable === variable && live.some((l) => l.id === e.id));
  return { ...live.find((l) => l.id === row.id), platforms: row.result?.platforms ?? {} };
}

/** How many statements run while `fn` runs. */
export async function statements(db, fn) {
  const original = { all: db.all, get: db.get, run: db.run };
  let count = 0;
  for (const name of Object.keys(original)) db[name] = (...args) => { count += 1; return original[name](...args); };
  try {
    await fn();
    return count;
  } finally {
    Object.assign(db, original);
  }
}
