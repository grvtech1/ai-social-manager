// P10 E4 (plan 3.4): reopen with every new writer off. Every test here is a GUARD (green before and after Phase 10):
// it passes on today's code and must keep passing when the Phase 10 writers land with their switches off.
// A database written at each migration level is opened by today's code (migrations are writes, so that first open
// may write); after that, opening it again and reading through the Script, Make, Results, Edit and Posts read paths
// must not run one INSERT / UPDATE / DELETE, and every row must come back identical. No real data: synthetic files only.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { paths } from '../src/config.js';
import { migrate, openDatabase } from '../src/db/database.js';
import { migrations } from '../src/db/migrations.js';
import { getSettings } from '../src/core/settings.js';
import { addVersion, currentVersion, getItem } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { looksView } from '../src/looks/service.js';
import { makeState } from '../src/looks/make-state.js';
import { dashboardSummary } from '../src/analytics/learning.js';
import { comparisonPosts } from '../src/analytics/post-comparison.js';
import { createImagePost, listImagePosts } from '../src/imageposts/store.js';
import { seedItem } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, FACE, approveAndSchedule } from './looks-make-helpers.js';

const LATEST = 42; // 31 Dec: the reason of a failed AI call (v42, two columns of tool_calls)
const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;
const root = fs.mkdtempSync(path.join(paths.data, 'reopen-'));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

/** A database file made only by the first n migrations (the shape an older build left behind). */
function dbAtLevel(n) {
  const file = path.join(root, `level-${n}-${Math.random().toString(36).slice(2)}.db`);
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL;');
  migrate(raw, migrations.slice(0, n));
  raw.close();
  return file;
}

/** Open with a statement log: every statement that goes through the wrapper after open lands in `log`. */
function openLogged(file) {
  const log = [];
  const db = openDatabase(file, { on: true, statement: (sql) => log.push(String(sql)) });
  return { db, log };
}
const changes = (db) => db.raw.prepare('SELECT total_changes() AS n').get().n;
const writesIn = (log) => log.filter((sql) => WRITE.test(sql));

/** Every table, every row: what "identical" means. */
function snapshot(db) {
  const tables = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return JSON.stringify(tables.map(({ name }) => [name, db.raw.prepare(`SELECT * FROM "${name}"`).all()]));
}

/** Two videos in the shapes the app saves: with the presenter's camera, and a full-AI one (no face). */
function seedVideos(db) {
  const settings = getSettings(db);
  const make = (presenter) => {
    const { item } = seedItem(db, settings);
    const base = currentVersion(db, item.id).package;
    const scenes = base.scenes.map((s, i) => ({ ...s, id: `s${i + 1}` }));
    addVersion(db, item.id, { ...base, scenes, ...(presenter ? { presenter } : {}) }, { createdBy: 'test', note: 'A script' });
    return item;
  };
  const withFace = make(FACE);
  const fullAi = make(null);
  approveAndSchedule({ db, item: withFace });
  // The old importer's post: no manifest, `method: 'import'` only.
  const old = createImagePost(db, { kind: 'daily', title: 'Imported long ago' });
  db.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify({ method: 'import', at: '2026-10-01T00:00:00Z', note: 'old.json' }), old.id);
  // The editor opens a draft row the first time; that is a known write of its own (see the last test).
  getEditorDraft(db, withFace.id);
  getEditorDraft(db, fullAi.id);
  return { items: [withFace, fullAi], oldPostId: old.id };
}

/** Script, Make, Results, hook answers, Edit and Posts: the read paths. `aiEdit` pacing is off (its default, no key yet). */
async function readEverything(db, items) {
  const settings = getSettings(db);
  const ctx = { db, settings, dataDir: paths.data, secrets: { has: () => false } };
  const seen = { versions: [], make: [], looks: [], edit: [] };
  for (const item of items) {
    seen.versions.push(currentVersion(db, item.id)?.id, getItem(db, item.id)?.id);
    seen.make.push(await makeState(ctx, item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS }));
    seen.looks.push(looksView(ctx, item.id, { canWrite: true, hookAnswers: true }));
    seen.edit.push(getEditorDraft(db, item.id));
  }
  seen.results = dashboardSummary(db, settings);
  seen.compare = comparisonPosts(db);
  seen.posts = listImagePosts(db);
  return seen;
}

test('guard (green before and after): the latest migration is still 42, in order with no gaps', () => {
  assert.deepEqual(migrations.map((m) => m.version), Array.from({ length: LATEST }, (_, i) => i + 1));
});

test('guard (green before and after): at every migration level a second open writes nothing', () => {
  for (let n = 1; n <= LATEST; n += 1) {
    const file = dbAtLevel(n);
    const first = openDatabase(file); // the upgrade: migrations are writes
    const rows = first.all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
    assert.equal(rows.length, LATEST, `level ${n} upgrades to ${LATEST}`);
    first.close();
    const { db, log } = openLogged(file);
    assert.equal(changes(db), 0, `level ${n}: reopening changed rows`);
    assert.deepEqual(db.all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version'), rows, `level ${n}: migration rows moved`);
    assert.deepEqual(writesIn(log), [], `level ${n}: reopening ran a write`);
    db.close();
  }
});

test('guard (green before and after): from every level, reads of Script, Make, Results, hook answers, Edit and Posts write nothing and every row stays identical', async () => {
  for (let n = 1; n <= LATEST; n += 1) {
    const file = dbAtLevel(n);
    const first = openDatabase(file);
    const { items, oldPostId } = seedVideos(first);
    first.close();

    const { db, log } = openLogged(file);
    const before = snapshot(db);
    const seen = await readEverything(db, items);
    assert.ok(log.some((sql) => /^\s*SELECT\b/i.test(sql)), 'the statement log is live (reads were seen)');
    assert.deepEqual(writesIn(log), [], `level ${n}: a read path ran a write`);
    assert.equal(changes(db), 0, `level ${n}: a read path changed rows`);
    assert.equal(snapshot(db), before, `level ${n}: a row moved`);

    // What the reads returned is real, not an empty shell: approval and post kept, the old import still readable.
    assert.equal(seen.make[0].state, 'ready');
    assert.equal(seen.make[0].item.approved, true);
    assert.equal(seen.make[0].item.scheduled, true);
    assert.equal(seen.make[1].madeAs, 'ai');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals').n, 1);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM posts').n, 1);
    assert.equal(seen.posts.find((p) => p.id === oldPostId)?.importStatus, 'legacy_unverified');
    assert.ok(seen.edit.every((d) => d.rev === 0 && d.project?.package));
    db.close();
  }
});

test('KNOWN WRITE ON READ (a finding, not a guard of zero writes): the first Edit open of a video makes its draft row, nothing else', () => {
  const file = dbAtLevel(LATEST);
  const first = openDatabase(file);
  const settings = getSettings(first);
  const { item } = seedItem(first, settings);
  first.close();

  const { db } = openLogged(file);
  const before = JSON.parse(snapshot(db));
  getEditorDraft(db, item.id);
  const after = JSON.parse(snapshot(db));
  const moved = after.filter(([name, rows], i) => JSON.stringify(rows) !== JSON.stringify(before[i][1])).map(([name]) => name);
  assert.deepEqual(moved, ['edit_drafts']);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 1);
  db.close();
});
