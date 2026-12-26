// "Is it still true?": the pages behind posted videos are read again each day, and a video whose page is gone, or no
// longer says a figure it cites, is suggested for an update. Nothing is posted or changed. No network: the fetch is a
// stand-in.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { transport } from '../src/research/fetch.js';
import { postedSourcesDue } from '../src/research/posted-sources.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { getSettings } from '../src/core/settings.js';

const DAY = 86_400_000;
const PRICE = 'The Example Note app costs $20 a month. It writes meeting notes, keeps them in folders and shares them with a team.';
const URLS = { price: 'https://93.184.216.34/price', other: 'https://93.184.216.34/other', blocked: 'https://93.184.216.34/blocked' };
const page = (body) => `<html><head><title>Example Note</title></head><body><main>${body}</main></body></html>`;

/** A stand-in for every page: `answers` maps a url to [status, text]. Returns the urls asked for. */
function serve(t, answers) {
  const asked = [];
  t.mock.method(transport, 'get', async (url) => {
    const key = String(url?.href ?? url);
    asked.push(key);
    const [status, body] = answers[key] ?? [200, PRICE];
    return new Response(page(body), { status });
  });
  return asked;
}

/** A posted video that cites the pages in `urls`; returns their evidence ids. */
function posted(db, name, urls, { daysAgo = 10, title = `Video ${name}` } = {}) {
  const at = new Date(Date.now() - daysAgo * DAY).toISOString();
  const ids = urls.map((url) => {
    const item = { url, title: 'Example Note costs $20 a month', publisher: 'Example', trust_tier: 'primary', summary: PRICE, content_hash: 'as-captured' };
    const ev = insertEvidence(db, item, heuristicExtract(item));
    db.run('UPDATE evidence SET excerpt = ?, content_hash = ?, claims_json = ? WHERE id = ?', PRICE, 'as-captured', JSON.stringify([{ text: item.title, type: 'vendor_claim' }]), ev.id);
    return ev.id;
  });
  db.run("INSERT INTO content_items (id, title, series, pillar, language, state, current_version_id, created_at, updated_at) VALUES (?, ?, 'ai-in-30', 'tutorial', 'en', 'published', ?, ?, ?)", `c_${name}`, title, `v_${name}`, at, at);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h', 'template', ?)",
    `v_${name}`, `c_${name}`, JSON.stringify({ sources: ids.map((evidenceId) => ({ evidenceId })) }), at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, mode, state, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'a', 'manual', 'published', ?, ?, ?)", `p_${name}`, `c_${name}`, `v_${name}`, at, at, at);
  return ids;
}

/** Run the daily job on the day each cited page falls due. */
async function readOnItsDay(t, db, ids) {
  const revisit = createHandlers({ db, secrets: { has: () => false }, getSettings: () => getSettings(db) })['research.revisit'];
  const start = Date.now();
  const left = new Set(ids);
  const suggested = [];
  for (let d = 0; d < 14 && left.size; d += 1) {
    const now = start + d * DAY;
    const due = postedSourcesDue(db, new Date(now)).filter((id) => left.has(id));
    if (!due.length) continue;
    t.mock.timers.enable({ apis: ['Date'], now });
    suggested.push(...(await revisit({}, { log: () => {} })).suggested);
    t.mock.timers.reset();
    for (const id of due) left.delete(id);
  }
  assert.equal(left.size, 0, 'every page falls due once in 14 days');
  return suggested;
}
const problems = (db) => db.all("SELECT problem FROM topics WHERE origin = 'revisit' ORDER BY problem").map((r) => r.problem);

test('a figure gone from the page makes one topic that names the figure and the video', async (t) => {
  const db = freshDb();
  settingsFor(db);
  const ids = posted(db, 'price', [URLS.price]);
  serve(t, { [URLS.price]: [200, PRICE.replace('$20', '$35')] });
  assert.deepEqual(await readOnItsDay(t, db, ids), ['Update: Video price']);
  assert.match(problems(db)[0], /^\$20 is no longer on the page behind your video of \d{1,2} [A-Z][a-z]+\. /);
  assert.deepEqual(await readOnItsDay(t, db, ids), [], 'never suggested twice');
});

test('a page that says the same, or only reads differently, makes no topic', async (t) => {
  const db = freshDb();
  settingsFor(db);
  const ids = posted(db, 'same', [URLS.price]);
  serve(t, {});
  assert.deepEqual(await readOnItsDay(t, db, ids), []);
  const moved = posted(db, 'moved', [URLS.other]);
  serve(t, { [URLS.other]: [200, 'Plans start at $20. Read our new blog about gardens, travel, food, music and many other weekend ideas for everyone at home.'] });
  assert.deepEqual(await readOnItsDay(t, db, moved), []);
});

test('a page that is gone makes one topic; a blocked page makes none and the others are still read', async (t) => {
  const db = freshDb();
  settingsFor(db);
  const ids = posted(db, 'gone', [URLS.blocked, URLS.price]);
  serve(t, { [URLS.blocked]: [403, 'no'], [URLS.price]: [404, 'gone'] });
  assert.deepEqual(await readOnItsDay(t, db, ids), ['Update: Video gone']);
  assert.match(problems(db)[0], /^The page behind your video of \d{1,2} [A-Z][a-z]+ is gone\. /);
});

test('a video posted 121 days ago is not read', () => {
  const db = freshDb();
  settingsFor(db);
  posted(db, 'old', [URLS.price], { daysAgo: 121 });
  for (let d = 0; d < 14; d += 1) assert.deepEqual(postedSourcesDue(db, new Date(Date.now() + d * DAY)), []);
});

test('a page that a planned post also cites is left to publishing, which reads it just before it sends', () => {
  const db = freshDb();
  settingsFor(db);
  const [id] = posted(db, 'planned', [URLS.price]);
  const due = () => Array.from({ length: 14 }, (_, d) => postedSourcesDue(db, new Date(Date.now() + d * DAY))).flat();
  assert.deepEqual(due(), [id]);
  db.run("UPDATE posts SET state = 'scheduled' WHERE id = 'p_planned'");
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, mode, state, published_at, created_at, updated_at) SELECT 'p_first', content_id, 'instagram', version_id, approval_id, mode, 'published', published_at, created_at, updated_at FROM posts WHERE id = 'p_planned'");
  assert.deepEqual(due(), []);
});

test('no more than 15 pages a day', () => {
  const db = freshDb();
  settingsFor(db);
  posted(db, 'many', Array.from({ length: 300 }, (_, i) => `https://93.184.216.34/p${i}`));
  const sizes = Array.from({ length: 14 }, (_, d) => postedSourcesDue(db, new Date(Date.now() + d * DAY)).length);
  assert.ok(sizes.every((n) => n <= 15), String(sizes));
  assert.ok(sizes.some((n) => n === 15));
});
