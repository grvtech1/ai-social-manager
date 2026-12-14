// W0.4 F3: the acceptance script's logic, run on a throw-away database built here (3 events like the real history: a queue stall, a
// sleep with a revoked approval, a sleep with his own retries), and the script's refusal of anything that looks like the live
// database. The real copy is run by hand: node scripts/acceptance/w04-catch-up.mjs <copy.db>
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { runCatchUpAcceptance } from '../scripts/acceptance/w04-catch-up-lib.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/acceptance/w04-catch-up.mjs', import.meta.url));
const utc = (...p) => Date.UTC(2026, ...p);
const iso = (ms) => new Date(ms).toISOString();
const NOW = utc(11, 14, 9, 0, 0);

async function content(db, settings, platforms) {
  for (const p of platforms) saveAccount(db, p, { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { item, ids: schedulePublishing(db, settings, item.id, { platforms }) };
}
const attempt = (db, postId, no, outcome, startedMs, finishedMs) => db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error) VALUES (?, ?, ?, ?, ?, ?)',
  postId, no, iso(startedMs), iso(finishedMs), outcome, outcome === 'missed' ? 'Missed its slot' : null);
const setPost = (db, id, state, extra = {}) => {
  db.run("UPDATE posts SET state = ?, published_at = ?, remote_id = ? WHERE id = ?", state, extra.publishedAt ? iso(extra.publishedAt) : null, extra.publishedAt ? `remote_${id.slice(-4)}` : null, id);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", id);
};

/** A database file with three histories; returns its path (closed). */
async function history() {
  const db = freshDb('accept-w04');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  const all = ['youtube', 'instagram', 'facebook'];
  // A: a queue stall. Three misses at 15:02:35, his retry seconds later, all three published.
  const a = await content(db, settings, all);
  const missA = utc(10, 12, 15, 2, 35);
  const retryStart = { youtube: utc(10, 12, 15, 4, 24), instagram: utc(10, 12, 15, 3, 3), facebook: utc(10, 12, 15, 4, 9) };
  a.ids.forEach((id, i) => {
    const platform = all[i];
    attempt(db, id, 1, 'missed', missA - 100, missA);
    attempt(db, id, 2, 'published', retryStart[platform], retryStart[platform] + 150_000);
    setPost(db, id, 'published', { publishedAt: retryStart[platform] + 150_000 });
  });
  // B: asleep; the approval was revoked at 03:40:18, the posts ended held and failed.
  const b = await content(db, settings, all);
  const missB = utc(10, 13, 3, 37, 31);
  b.ids.forEach((id, i) => {
    attempt(db, id, 1, 'missed', missB - 100, missB);
    attempt(db, id, 2, i === 0 ? 'held' : 'failed', missB + 60_000, missB + 61_000);
    setPost(db, id, i === 0 ? 'held_for_review' : 'failed');
  });
  db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'sources changed before publishing' WHERE content_id = ?", iso(utc(10, 13, 3, 40, 18)), b.item.id);
  // C: asleep; he retried YouTube and Instagram at 18:48 (published); Facebook was never retried and is still missed.
  const c = await content(db, settings, all);
  const missC = utc(11, 1, 18, 22, 3);
  c.ids.forEach((id, i) => {
    attempt(db, id, 1, 'missed', missC - 100, missC);
    if (i < 2) {
      attempt(db, id, 2, 'published', utc(11, 1, 18, 48, 10), utc(11, 1, 18, 50, 56));
      setPost(db, id, 'published', { publishedAt: utc(11, 1, 18, 50, 56) });
    } else {
      setPost(db, id, 'missed');
      db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', iso(utc(11, 1, 13, 0, 0)), id);
    }
  });
  const file = db.raw.location();
  db.close();
  return file;
}

const copyOf = (file, name) => {
  const dir = fs.mkdtempSync(path.join(paths.data, 'copy-'));
  const copy = path.join(dir, name);
  fs.copyFileSync(file, copy);
  return { dir, copy };
};

test('both passes on the replayed history: every check passes, offers were made, nothing was published', async () => {
  const file = await history();
  const { dir, copy } = copyOf(file, 'history-copy.db');
  try {
    const lines = [];
    const { results, misses, offersMade } = await runCatchUpAcceptance({ file: copy, nowMs: NOW, log: (l) => lines.push(l) });
    assert.deepEqual(results.filter((r) => r.status === 'FAIL'), [], lines.join('\n'));
    assert.equal(misses, 9);
    // Expected from the rules, by hand for this fixture: A +5 s -> 3, B +5 s -> 3 (approval still valid then), C +5 s -> 3; C +1 h -> Facebook again: the same key, not a new one.
    assert.equal(offersMade, 9, lines.join('\n'));
    assert.ok(results.some((r) => r.id.startsWith('f.') && r.status === 'PASS'), 'a restart in the middle was checked');
    assert.ok(results.some((r) => r.id.startsWith('l.') && r.status === 'PASS'), 'and nothing was published');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('at NOW the published posts have no offers and only a post still missed and inside 12 h could', async () => {
  const file = await history();
  const { dir, copy } = copyOf(file, 'now-copy.db');
  try {
    const justAfterC = utc(11, 1, 19, 0, 0);
    const lines = [];
    const out = await runCatchUpAcceptance({ file: copy, nowMs: justAfterC, log: (l) => lines.push(l) });
    assert.deepEqual(out.results.filter((r) => r.status === 'FAIL'), [], lines.join('\n'));
    const live = lines.find((l) => l.startsWith('PASS b.'));
    assert.match(live, /1 offer\(s\), the rules say 1/, 'Facebook of event C is still open at 19:00');
    assert.match(lines.find((l) => l.startsWith('PASS d.')), /5 published post\(s\) with a miss in their history, 0 offered/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the script refuses the live database by name, by a LIVE marker beside it, and by a missing file', async () => {
  const file = await history();
  const run = (target) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, target], { encoding: 'utf8', env: { ...process.env } });
  const { dir, copy } = copyOf(file, 'app.db');
  const marked = copyOf(file, 'copy.db');
  fs.writeFileSync(path.join(marked.dir, 'LIVE'), '');
  try {
    const byName = run(copy);
    assert.equal(byName.status, 2, byName.stderr + byName.stdout);
    assert.match(byName.stderr, /refusing app\.db/);
    const byMarker = run(path.join(marked.dir, 'copy.db'));
    assert.equal(byMarker.status, 2);
    assert.match(byMarker.stderr, /refusing copy\.db/);
    assert.equal(run(path.join(dir, 'nothing.db')).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status, 2, 'no argument');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(marked.dir, { recursive: true, force: true });
  }
});

test('the script runs end to end on a copy under another name and leaves no folder behind', async () => {
  const file = await history();
  const { dir, copy } = copyOf(file, 'w04-copy.db');
  try {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, copy, `--now=${iso(NOW)}`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /ALL CHECKS PASS/);
    assert.match(r.stdout, /faked NOW: 2026-12-14T09:00:00\.000Z/);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('accept-w04-')), [], 'the throw-away folder is gone');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the script refuses a hard link to another file (it could be the live database under another name)', async () => {
  const file = await history();
  const { dir, copy } = copyOf(file, 'copy.db');
  const linked = path.join(dir, 'linked.db');
  fs.linkSync(copy, linked);
  try {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, linked], { encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.match(r.stderr, /hard link/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
