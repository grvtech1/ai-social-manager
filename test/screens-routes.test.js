// Hallmark A5: the screens tool (scripts/smoke/screens.mjs) can picture the v2 Record page, the single post page in each state and the old
// teleprompter, in the light and the dark theme. No server, no browser, no real data: the route table and the two id pickers run on a throw-away
// database, and the command line is read with --check-args (it stops before anything starts).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { screenRoutes, pickRecordIds, pickPostIds, pickPrompterId, pickReadyId, pickEditId } = await import(pathToFileURL(path.join(root, 'scripts', 'smoke', 'screens-routes.mjs')).href);

const IDS = { contentId: 'c1', reviewId: 'r1', postId: 'p1', recordId: 'rec1', recordEmptyId: 'rec0', prompterId: 'pq1', postIds: { review: 'pr', approved: 'pa', published: 'pp', failed: 'pf' } };
const names = (routes) => routes.map((r) => r[0]);
const byName = (routes) => Object.fromEntries(routes.map((r) => [r[0], r]));

test('the v2 run has the Record routes: a line, the next line, a video with no script, a bad address', () => {
  const r = byName(screenRoutes({ ...IDS, ui: '2' }));
  assert.deepEqual(r.record.slice(0, 2), ['record', '#/record/rec1']);
  assert.equal(r.record[3], '.pp-rec__line');
  assert.deepEqual(r['record-next'].slice(1, 3), ['#/record/rec1', 'click:[data-action="next"]']);
  assert.deepEqual(r['record-empty'].slice(0, 2), ['record-empty', '#/record/rec0']);
  assert.equal(r['record-empty'][3], '.pp-rec__sub');
  assert.deepEqual(r['record-bad'].slice(0, 2), ['record-bad', '#/record/']);
});

test('the v1 run has the teleprompter and no Record routes (v1 has no such page)', () => {
  const v1 = byName(screenRoutes({ ...IDS, ui: null }));
  assert.deepEqual(v1.teleprompter, ['teleprompter', '#/studio/pq1', 'click:[data-act="prompter"]', '.prompter']); // the open video, not the newest one (which may be published)
  assert.equal(Object.keys(v1).some((n) => n.startsWith('record')), false);
  assert.equal(names(screenRoutes({ ...IDS, ui: '2' })).includes('teleprompter'), false, 'the v2 shell has its own Record page instead');
});

test('the single post page has one route per state, in both runs; v2 also has the page with its Look section open', () => {
  for (const ui of [null, '2']) {
    const r = byName(screenRoutes({ ...IDS, ui }));
    assert.equal(r['post-review'][1], '#/posts/pr');
    assert.equal(r['post-approved'][1], '#/posts/pa');
    assert.equal(r['post-published'][1], '#/posts/pp');
    assert.equal(r['post-failed'][1], '#/posts/pf');
    assert.equal(r['post-item'][1], '#/posts/p1', 'the old route stays');
  }
  assert.deepEqual(byName(screenRoutes({ ...IDS, ui: '2' }))['post-item-look'].slice(1, 3), ['#/posts/p1', 'click:#pp-sec-look > summary']);
  assert.equal('post-item-look' in byName(screenRoutes({ ...IDS, ui: null })), false);
});

const MOVED = ['studio-review', 'setup-production', 'setup-ai']; // v1 selectors find nothing on the v2 pages

test('the v1 run keeps its Review, Setup production and Setup AI routes as they were', () => {
  for (const ui of [null, '1']) {
    const r = byName(screenRoutes({ ...IDS, ui }));
    assert.deepEqual(MOVED.map((n) => r[n]), [
      ['studio-review', '#/studio/r1', 'qc'],
      ['setup-production', '#/setup', 'production'],
      ['setup-ai', '#/setup?tab=ai', null, '.ai-leg'],
    ]);
  }
});

test('the v2 run opens the matching v2 view for each of them, under the same name and in the same place', () => {
  const v2 = screenRoutes({ ...IDS, ui: '2' });
  const r = byName(v2);
  assert.deepEqual(MOVED.map((n) => r[n]), [
    ['studio-review', '#/videos/r1', 'checks'],
    ['setup-production', '#/settings/voice', null, '#pps-sample-btn'],
    ['setup-ai', '#/settings/ai', null, '.pp-set-legs'],
  ]);
  // 1 Dec: 'series' (the riso series page) is v2-only like the record pages: it has no v1 twin to pair with
  // 4 Dec: 'new-video' (the New video sheet) and 'make-3d' (the 3D reel page it opens) are v2-only too
  // 12 Dec: 'analytics-compare' (Stats > Compare posts) is v2-only; 14 Dec: 'setup-accounts' (the Facebook switch card) too
  const shared = (routes) => names(routes).filter((n) => !/^(record|teleprompter|post-item-look|series|new-video|make-3d|analytics-compare|setup-accounts)/.test(n));
  assert.ok(names(v2).includes('analytics-compare') && !names(screenRoutes({ ...IDS, ui: null })).includes('analytics-compare'));
  assert.ok(names(v2).includes('setup-accounts') && !names(screenRoutes({ ...IDS, ui: null })).includes('setup-accounts'));
  assert.deepEqual(shared(v2), shared(screenRoutes({ ...IDS, ui: null })), 'scripts/smoke/visual-diff.mjs pairs the two runs by name');
  assert.ok(names(v2).includes('series') && !names(screenRoutes({ ...IDS, ui: null })).includes('series'), 'the Series page is shot in the v2 run only');
  assert.equal('studio-review' in byName(screenRoutes({ ...IDS, ui: '2', reviewId: null })), false);
});

// What those routes look for, held to the v2 source (no browser): the addresses are real v2 pages and the selectors are in their markup.
test('the v2 addresses are v2 pages and the tab and selectors they wait for are in the v2 markup', async () => {
  globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
  const { resolveHash } = await import('../public/v2/core/routes.js');
  const { TABS } = await import('../public/v2/features/videos/videos.api.js');
  const { aiHtml } = await import('../public/v2/features/settings/ai.view.js');
  const r = byName(screenRoutes({ ...IDS, ui: '2' }));
  for (const name of MOVED) {
    const found = resolveHash(r[name][1]);
    assert.deepEqual([found.type, found.kind], ['route', 'v2'], `${name}: a v2 page at its final address, not an old one that is redirected`);
  }
  assert.ok(TABS.includes(r['studio-review'][2]));
  const settings = settingsFor(freshDb('screens-v2-selectors'));
  assert.match(String(aiHtml({ settings, secrets: { groups: [] }, legBudgets: [], tools: null, problems: [] })), new RegExp(`class="[^"]*\\b${r['setup-ai'][3].slice(1)}\\b`));
  const voice = fs.readFileSync(path.join(root, 'public', 'v2', 'features', 'settings', 'voice.view.js'), 'utf8');
  assert.ok(voice.includes(`id: '${r['setup-production'][3].slice(1)}'`));
});

test('the New video sheet and the 3D reel page are shot in v2 only, waiting for markup their source really makes', () => {
  const r = byName(screenRoutes({ ...IDS, ui: '2' }));
  const v1 = names(screenRoutes({ ...IDS, ui: null }));
  assert.ok(!v1.includes('new-video') && !v1.includes('make-3d'));
  assert.deepEqual(r['new-video'], ['new-video', '#/home', 'click:[data-action="newvideo"]', 'dialog[open] [data-chooser-target]']);
  assert.deepEqual(r['make-3d'], ['make-3d', '#/make/3d', null, '.make-3d-slot > *']);
  const src = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  assert.ok(src('public/v2/ui/shell/page-bar.js').includes('data-action="newvideo"'), 'the page bar has the New video button');
  assert.ok(src('public/v2/ui/new-video-chooser.js').includes("'data-chooser-target'"), 'the sheet rows carry data-chooser-target');
  assert.ok(src('public/v2/features/make-3d/make-3d.route.js').includes("slot.className = 'make-3d-slot'"), 'the 3D page has its slot');
});

test('AI Edit is shot on More tools in v2, where the v1 page with that tab is mounted', () => {
  assert.deepEqual(byName(screenRoutes({ ...IDS, ui: null }))['studio-aiedit'], ['studio-aiedit', '#/studio/c1', 'aiedit']);
  assert.deepEqual(byName(screenRoutes({ ...IDS, ui: '2' }))['studio-aiedit'], ['studio-aiedit', '#/videos/c1/tools', 'aiedit']);
});

test('a route that needs data the copy does not have is left out, never drawn with "null" in its address', () => {
  const routes = screenRoutes({ ui: '2', contentId: null, reviewId: null, postId: null, recordId: null, recordEmptyId: null, postIds: {} });
  assert.deepEqual(names(routes).filter((n) => /^(record|post-)/.test(n)), ['record-bad']);
  for (const [, hash] of routes) assert.doesNotMatch(hash, /null|undefined/);
  const none = screenRoutes({ ui: null, contentId: null, reviewId: null, postId: null, recordId: null, recordEmptyId: null });
  assert.equal(names(none).includes('teleprompter'), false);
});

test('every route the tool had before is still there, in the same order, in both runs', () => {
  const OLD = ['home', 'overview', 'studio', 'studio-item', 'studio-aiedit', 'studio-review', 'editor', 'editor-captions', 'editor-hook', 'editor-sounds', 'editor-cover', 'editor-export', 'editor-effects', 'posts', 'post-item', 'calendar', 'research', 'publishing', 'analytics', 'community', 'learning', 'operations', 'setup', 'setup-production', 'setup-ai', 'more-menu'];
  for (const ui of [null, '2']) {
    const got = names(screenRoutes({ ...IDS, ui }));
    assert.deepEqual(got.filter((n) => OLD.includes(n)), OLD, `ui ${ui}`);
    assert.equal(new Set(got).size, got.length, 'no name twice (a file would be overwritten)');
  }
  assert.equal(byName(screenRoutes({ ...IDS, ui: '2' }))['more-menu'][2], 'click:[data-shell="more"]');
  assert.equal(byName(screenRoutes({ ...IDS, ui: null }))['more-menu'][2], 'click:[data-view="more"]');
});

// ---------- the id pickers ----------
test('pickRecordIds: the newest video with a script, and the newest one without', () => {
  const db = freshDb('screens-routes');
  const withScript = createContentItem(db, { title: 'Has script', series: 'ai-in-30', pillar: 'tutorial' });
  const noScript = createContentItem(db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const cancelled = createContentItem(db, { title: 'Cancelled', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, withScript.id, packageFromIdea(getIdea('token-basics'), settingsFor(db)), { createdBy: 'test' });
  db.run("UPDATE content_items SET state = 'cancelled' WHERE id = ?", cancelled.id);
  const ids = pickRecordIds((sql) => db.all(sql));
  assert.equal(ids.recordId, withScript.id);
  assert.equal(ids.recordEmptyId, noScript.id);
});

test('pickRecordIds: odd data never throws and gives nulls', () => {
  const db = freshDb('screens-routes');
  assert.deepEqual(pickRecordIds((sql) => db.all(sql)), { recordId: null, recordEmptyId: null });
  const item = createContentItem(db, { title: 'Broken', series: 'ai-in-30', pillar: 'tutorial' });
  const vid = 'v-broken';
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', vid, item.id, '{not json', 'h', 'test', nowIso());
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', vid, item.id);
  assert.deepEqual(pickRecordIds((sql) => db.all(sql)), { recordId: null, recordEmptyId: item.id });
});

test('pickPostIds: the newest post with slides in each state', () => {
  const rows = [
    { id: 'a1', state: 'review' }, { id: 'a0', state: 'review' }, { id: 'b1', state: 'approved' }, { id: 'c1', state: 'published' }, { id: 'd1', state: 'failed' }, { id: 'e1', state: 'rejected' },
  ];
  assert.deepEqual(pickPostIds(() => rows), { review: 'a1', approved: 'b1', published: 'c1', failed: 'd1' });
  assert.deepEqual(pickPostIds(() => []), {});
});

// ---------- the command line ----------
const check = (...args) => {
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'smoke', 'screens.mjs'), path.join(root, '.tmp-h', 'screens-out'), ...args, '--check-args'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

test('--check-args reads the new route names, with --ui 2 and a colour scheme', () => {
  const dark = check('--routes', 'record,record-next,record-empty,record-bad,post-review,post-item-look', '--ui', '2', '--dark');
  assert.deepEqual(dark.routes, ['record', 'record-next', 'record-empty', 'record-bad', 'post-review', 'post-item-look']);
  assert.equal(dark.ui, '2');
  assert.equal(dark.scheme, 'dark');
  const light = check('--routes', 'teleprompter', '--light');
  assert.deepEqual([light.routes, light.ui, light.scheme], [['teleprompter'], '1', 'light']);
});

test('--check-args lists the route names the tool knows, so a typo can be seen before a run', () => {
  const known = check('--ui', '2').known;
  for (const n of ['record', 'record-next', 'record-empty', 'record-bad', 'post-review', 'post-approved', 'post-published', 'post-failed', 'post-item-look']) assert.ok(known.includes(n), n);
  assert.ok(check().known.includes('teleprompter'));
});

test('--ui 3 shoots the v5 shell: Home and Post, files end in -ui3, and the other shells keep their routes', () => {
  const v5 = check('--ui', '3');
  assert.equal(v5.ui, '3');
  assert.deepEqual(v5.known, ['home', 'videos', 'script', 'make', 'post', 'edit']);
  assert.deepEqual(byName(screenRoutes({ ...IDS, scriptId: 'cnt_s', ui: '3' })).make, ['make', '#/make/cnt_s', null, '.mk-head'], 'a video with a script: the Make shot of the same video');
  assert.equal(names(screenRoutes({ ...IDS, ui: '3' })).includes('make'), false, 'no video with a script: no Make shot');
  assert.equal(names(screenRoutes({ ...IDS, scriptId: 'cnt_s', ui: '2' })).includes('make'), false, 'the Make shot is v5 only');
  assert.equal(check('--ui=3', '--routes', 'home').ui, '3');
  assert.deepEqual(screenRoutes({ ...IDS, ui: '3' }), [['home', '#/home', null, '.week'], ['videos', '#/videos', null, '.board']], 'no ready video: no Post shot');
  assert.deepEqual(screenRoutes({ ...IDS, readyId: 'cnt_r', ui: '3' }), [['home', '#/home', null, '.week'], ['videos', '#/videos', null, '.board'], ['post', '#/post/cnt_r', null, '.pl']]);
  assert.deepEqual(screenRoutes({ ...IDS, readyId: 'cnt_r', editId: 'cnt_e', ui: '3' }).at(-1), ['edit', '#/edit/cnt_e', null, '.w']);
  assert.equal(names(screenRoutes({ ...IDS, readyId: 'cnt_r', ui: '3' })).includes('edit'), false, 'no editable video: no Edit shot');
  assert.deepEqual(byName(screenRoutes({ ...IDS, scriptId: 'cnt_s', ui: '3' })).script, ['script', '#/script/cnt_s', null, '.script-page'], 'a video with a script: the Script shot');
  assert.equal(names(screenRoutes({ ...IDS, ui: '3' })).includes('script'), false, 'no video with a script: no Script shot');
  assert.equal(names(screenRoutes({ ...IDS, scriptId: 'cnt_s', ui: '2' })).includes('script'), false, 'the Script shot is v5 only');
  assert.equal(names(screenRoutes({ ...IDS, editId: 'cnt_e', ui: '2' })).includes('edit'), false, 'the other shells have no Edit screen');
  assert.ok(check('--ui', '2').known.length > 10 && check().known.length > 10);
  const bad = spawnSync(process.execPath, [path.join(root, 'scripts', 'smoke', 'screens.mjs'), path.join(root, '.tmp-h', 'screens-out'), '--ui', '4', '--check-args'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});

test('the teleprompter route needs an open video: with none it is left out (never a picture of the wrong page)', () => {
  const routes = screenRoutes({ ...IDS, prompterId: null, ui: null });
  assert.equal(names(routes).includes('teleprompter'), false);
  assert.ok(names(routes).includes('studio-item'), 'the other Studio routes still use the newest video');
});

test('pickPrompterId: skips published/approved videos, cancelled ones and ones without a script', () => {
  const db = freshDb('screens-routes');
  const open = createContentItem(db, { title: 'Open', series: 'ai-in-30', pillar: 'tutorial' });
  const published = createContentItem(db, { title: 'Published', series: 'ai-in-30', pillar: 'tutorial' });
  const noScript = createContentItem(db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  for (const it of [open, published]) addVersion(db, it.id, packageFromIdea(getIdea('token-basics'), settingsFor(db)), { createdBy: 'test' });
  db.run("UPDATE content_items SET state = 'published', updated_at = ? WHERE id = ?", '2030-01-02T00:00:00.000Z', published.id);
  db.run('UPDATE content_items SET updated_at = ? WHERE id = ?', '2030-01-01T00:00:00.000Z', open.id);
  db.run('UPDATE content_items SET updated_at = ? WHERE id = ?', '2030-01-03T00:00:00.000Z', noScript.id);
  assert.equal(pickPrompterId((sql) => db.all(sql)), open.id, 'newer published and newer no-script videos are skipped');
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", open.id);
  assert.equal(pickPrompterId((sql) => db.all(sql)), null, 'an approved video is locked too: no teleprompter button');
});

test('pickPrompterId: odd data never throws and gives null', () => {
  const db = freshDb('screens-routes');
  assert.equal(pickPrompterId((sql) => db.all(sql)), null);
  const item = createContentItem(db, { title: 'Broken', series: 'ai-in-30', pillar: 'tutorial' });
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', 'v-b2', item.id, '{not json', 'h', 'test', nowIso());
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', 'v-b2', item.id);
  assert.equal(pickPrompterId((sql) => db.all(sql)), null);
});

test('the locked states used to pick the video are the ones the Studio page hides its buttons for', () => {
  const studio = fs.readFileSync(path.join(root, 'public', 'js', 'views', 'studio.js'), 'utf8');
  const m = studio.match(/const LOCKED_UI = new Set\(\[([^\]]*)\]\)/);
  assert.ok(m, 'LOCKED_UI not found in studio.js');
  const inStudio = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(inStudio, ['approved', 'published', 'scheduled', 'uploading']);
  const routes = fs.readFileSync(path.join(root, 'scripts', 'smoke', 'screens-routes.mjs'), 'utf8');
  const r = routes.match(/const LOCKED_STATES = \[([^\]]*)\]/);
  assert.ok(r, 'LOCKED_STATES not found');
  assert.deepEqual([...r[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort(), inStudio);
});

test('pickReadyId: the newest approved (else scheduled) video with a render, for the v5 Post shot; null when there is none', () => {
  const rows = { approved: [{ id: 'a2' }], scheduled: [{ id: 's1' }] };
  const asked = [];
  const all = (sql) => { asked.push(sql); return /'approved'/.test(sql) ? rows.approved : rows.scheduled; };
  assert.equal(pickReadyId(all), 'a2');
  assert.match(asked[0], /JOIN renders/);
  assert.equal(pickReadyId((sql) => (/'approved'/.test(sql) ? [] : rows.scheduled)), 's1');
  assert.equal(pickReadyId(() => []), null);
});

test('pickEditId: the newest video the list calls editable whose Edit screen would be ready (lines on a take with words); null when there is none', () => {
  const db = freshDb('screens-routes');
  const all = (sql, ...params) => db.all(sql, ...params);
  assert.equal(pickEditId(all), null, 'no videos');
  const lines = (...takes) => takes.map((takeId, i) => ({ id: `l${i}`, takeId, status: 'kept', start: i, end: i + 1, text: 'x' }));
  const video = (id, hour, { state = 'approved', pkg = {}, takes = [] } = {}) => {
    const at = `2030-01-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
    db.run("INSERT INTO content_items (id, title, language, state, current_version_id, created_at, updated_at) VALUES (?, ?, 'en', ?, ?, ?, ?)", id, id, state, `v-${id}`, at, at);
    db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, 'ai', ?)", `v-${id}`, id, JSON.stringify(pkg), `h-${id}`, at);
    for (const [takeId, withWords] of takes) {
      const transcript = withWords ? { transcript: { source: 'fixture', method: 'manual', words: [{ text: 'hi', start: 0, end: 1 }] } } : {};
      db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES (?, 'take_video', 't.mp4', 't.mp4', 'h', 'user_upload', 'owned', ?, ?, ?)", takeId, id, at, JSON.stringify(transcript));
    }
  };
  const ai = { generation: { method: 'ai', provider: 'openrouter' } };
  video('not-lines', 9, { pkg: { ...ai, takePlan: { engine: 'points' } }, takes: [['a-n', true]] });
  video('cancelled', 8, { state: 'cancelled', pkg: { ...ai, takePlan: { engine: 'lines', lines: lines('a-c') } }, takes: [['a-c', true]] });
  video('no-words', 7, { pkg: { ...ai, takePlan: { engine: 'lines', lines: lines('a-w') } }, takes: [['a-w', false]] });
  video('no-lines', 6, { pkg: { ...ai, takePlan: { engine: 'lines', lines: [] } }, takes: [['a-l', true]] });
  video('main-take-silent', 5, { pkg: { ...ai, takePlan: { engine: 'lines', lines: lines('a-m1', 'a-m2', 'a-m2') } }, takes: [['a-m1', true], ['a-m2', false]] });
  assert.equal(pickEditId(all), null, 'every newer video fails one rule');
  video('ok-old', 1, { pkg: { ...ai, takePlan: { engine: 'lines', lines: lines('a-o') } }, takes: [['a-o', true]] });
  assert.equal(pickEditId(all), 'ok-old');
  video('ok-new', 2, { pkg: { generation: { method: 'manual', provider: 'recording' }, takePlan: { engine: 'lines', lines: lines('a-r1', 'a-r2', 'a-r2') } }, takes: [['a-r1', false], ['a-r2', true]] });
  assert.equal(pickEditId(all), 'ok-new', 'the newest ready one; the take with most kept lines is the one that needs words');
  db.run("UPDATE content_versions SET package_json = '{not json' WHERE id = 'v-ok-new'");
  assert.equal(pickEditId(all), 'ok-old', 'a damaged package is skipped, never an error');
});
