// Editor 2c: the section preview job (src/content/editor-window-preview.js) with the planner, the join and the render
// stood in: the guards (a recording from takes, the draft he has open), the mini package and the window clip the render
// is handed, the cache (same window = no new work) and the last good preview kept when a new one fails.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { scriptLines } from '../src/edit/lines.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { windowFixture, handEdit } from './editor-window-fixture.js';
import { renderEditorWindowPreview, latestWindowPreview, miniPackage, windowRequest } from '../src/content/editor-window-preview.js';

/** Stand-ins that record their calls: the join writes a small file; the render files a range_preview row as renderContent does. */
const MATCH = Object.freeze({ nudged: { gain: 0.95, du: 0, dv: 0, db: 2 } });

function stubs(f, { failRender = false, noVideo = false } = {}) {
  const calls = { plan: 0, join: [], render: [], match: [] };
  const deps = {
    plan: async () => { calls.plan += 1; return { story: { pieces: [] }, edit: handEdit(f.takeA, f.takeB) }; },
    match: async (args) => { calls.match.push(args); return MATCH; },
    join: async (args) => { calls.join.push(args); fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
    render: async (args) => {
      calls.render.push({ ...args, override: { ...args.presenterOverride, exists: fs.existsSync(args.presenterOverride.path) } });
      const renderId = newId('rnd');
      const dir = path.join(paths.media, args.contentId, renderId);
      fs.mkdirSync(dir, { recursive: true });
      const status = failRender ? 'range_preview_failed' : 'range_preview';
      const video = path.join(dir, 'final.mp4');
      if (!noVideo) fs.writeFileSync(video, `preview ${renderId}`);
      f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', ?, ?, ?, 5, ?)", renderId, args.contentId, status, dir, video, nowIso());
      if (failRender) throw new Error('render broke');
      return { renderId, reused: false, durationSeconds: 5 };
    },
  };
  return { calls, deps };
}

const run = (f, deps, extra = {}) => renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: 3.5, length: 10, deps, ...extra });
const NO_PATHS = /[A-Za-z]:[\\/]|\/Users\/|uploads/;

test('window preview: the window joined from the original takes, rendered from a mini package, kept as the latest', async () => {
  const f = windowFixture();
  const { calls, deps } = stubs(f);
  const out = await run(f, deps);
  assert.equal(out.kind, 'window-preview');
  assert.deepEqual([out.from, out.to, out.seconds], [3, 12, 9]);
  assert.match(out.url, new RegExp(`^/files/media/${f.item.id}/window-preview/[0-9a-f]{16,}\\.mp4$`));
  assert.doesNotMatch(JSON.stringify(out), NO_PATHS, 'no folder of this PC');
  // The join: the original take files, the window's parts with exact frames.
  const take = (id) => f.db.get('SELECT path FROM assets WHERE id = ?', id).path;
  assert.deepEqual(calls.join[0].segments.map((s) => [s.file, s.f0, s.f1, s.frames]), [[take(f.takeA), 150, 300, 150], [take(f.takeB), 30, 150, 120]]);
  // Colour and loudness matched as in the whole join: measured on all of its parts, handed to the window's join.
  assert.equal(calls.match[0].segments.length, 4, 'every part of the whole join');
  assert.deepEqual(calls.match[0].segments.map((s) => s.file), [take(f.takeA), take(f.takeA), take(f.takeB), take(f.takeA)]);
  assert.equal(calls.join[0].match, MATCH);
  assert.deepEqual(out.approximate, [], 'every point drawn as in the full render');
  // The render: the window clip handed in (never an asset row), one point with both of its lines, captions from the window.
  const r = calls.render[0];
  assert.equal(r.override.exists, true);
  assert.equal(r.override.kind, 'presenter_video');
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM assets WHERE path = ?', r.presenterOverride.path).n, 0);
  assert.deepEqual(r.packageHint.scenes.map((s) => [s.id, s.narration]), [['ctx', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.']]);
  const { whole, ...range } = r.sceneRange;
  assert.deepEqual(range, { from: 0, to: 0 });
  assert.deepEqual(whole.scenes.map((s) => s.id), currentVersion(f.db, f.item.id).package.scenes.map((s) => s.id), 'his place hangs on the whole video');
  assert.equal(r.preview, true);
  const meta = parseJson(r.presenterOverride.meta_json, {});
  assert.equal(meta.joinedFrom.engine, 'lines');
  assert.equal(meta.joinedFrom.tight, true);
  assert.deepEqual(meta.joinedFrom.lines.map((l) => [l.id, l.start, l.end]), [['ctx:1', 0.2, 4.8], ['ctx:2', 5.2, 8.8]]);
  assert.equal(meta.transcript.words[0].text, 'July');
  // Nothing of the render or the join is left behind but the kept preview.
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ?", f.item.id).n, 0);
  assert.equal(fs.existsSync(r.presenterOverride.path), false, 'the window join is removed');
  const latest = latestWindowPreview(f.item.id);
  assert.equal(latest.url, out.url);
  assert.equal(latest.key, out.key);
});

test('window preview: the same window again does no new work, even from another start hint inside it', async () => {
  const f = windowFixture();
  const { calls, deps } = stubs(f);
  const first = await run(f, deps);
  const again = await run(f, deps, { from: 3.9 });
  assert.equal(again.url, first.url);
  assert.equal(again.reused, true);
  assert.equal(calls.join.length, 1, 'joined once');
  assert.equal(calls.render.length, 1, 'rendered once');
});

test('window preview: a failed render keeps the last good preview; its own files and row are removed', async () => {
  const f = windowFixture();
  const good = await run(f, stubs(f).deps);
  const file = path.join(paths.media, f.item.id, 'window-preview', path.basename(good.url));
  assert.ok(fs.existsSync(file));
  const { calls, deps } = stubs(f, { failRender: true });
  await assert.rejects(run(f, deps, { from: 0 }), /render broke/);
  assert.ok(fs.existsSync(file), 'the last good preview stays');
  assert.equal(latestWindowPreview(f.item.id).url, good.url);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ?", f.item.id).n, 0, 'the failed row goes');
  assert.equal(fs.existsSync(calls.render[0].presenterOverride.path), false, 'the window join goes');
  assert.deepEqual(fs.readdirSync(path.join(paths.media, f.item.id, 'window-preview')).filter((n) => n.endsWith('.mp4')), [path.basename(good.url)]);
});

test('window preview: a new window replaces the last one once it is made', async () => {
  const f = windowFixture();
  const first = await run(f, stubs(f).deps);
  const second = await run(f, stubs(f).deps, { from: 0, length: 8 });
  assert.notEqual(second.url, first.url);
  assert.deepEqual([second.from, second.to], [0, 8]);
  const names = fs.readdirSync(path.join(paths.media, f.item.id, 'window-preview')).filter((n) => n.endsWith('.mp4'));
  assert.deepEqual(names, [path.basename(second.url)]);
});

test('guards: not a recording from takes, or a draft that moved on, is a 409 before any work', async () => {
  for (const opts of [{ mode: 'none' }, { lines: false }]) {
    const f = windowFixture(opts);
    const { calls, deps } = stubs(f);
    await assert.rejects(run(f, deps), (err) => err.status === 409 && /recording/i.test(err.message));
    assert.equal(calls.plan, 0);
  }
  const f = windowFixture();
  const { calls, deps } = stubs(f);
  await assert.rejects(run(f, deps, { rev: f.rev + 1 }), (err) => err.status === 409 && /changed/i.test(err.message));
  assert.equal(calls.plan, 0);
  assert.throws(() => windowRequest(f.db, f.settings, f.item.id, { rev: f.rev + 1, from: 0, length: 8 }), (err) => err.status === 409);
});

test('request key: the same request is the same key; a draft change or another start is another key', () => {
  const f = windowFixture();
  const a = windowRequest(f.db, f.settings, f.item.id, { rev: f.rev, from: 3.5, length: 10 }).requestKey;
  assert.equal(windowRequest(f.db, f.settings, f.item.id, { rev: f.rev, from: 3.5, length: 10 }).requestKey, a);
  assert.notEqual(windowRequest(f.db, f.settings, f.item.id, { rev: f.rev, from: 4, length: 10 }).requestKey, a);
  const moved = commandEditorDraft(f.db, f.item.id, f.rev, { type: 'pace.set', speed: 1.02 });
  assert.notEqual(windowRequest(f.db, f.settings, f.item.id, { rev: moved.rev, from: 3.5, length: 10 }).requestKey, a);
});

test('miniPackage: the points in the window, each said only as far as its lines in it; line ids follow the trimmed text', () => {
  const f = windowFixture();
  const edit = handEdit(f.takeA, f.takeB);
  const pkg = { scenes: [{ id: 'hook', narration: 'One. Two.' }, { id: 'ctx', narration: 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.' }, { id: 'cta', narration: 'Comment.' }], presenter: { mode: 'camera' } };
  const part = { lines: [{ id: 'ctx:2', sceneId: 'ctx', start: 0.2, end: 3.8 }, { id: 'cta:1', sceneId: 'cta', start: 4.2, end: 6.8 }] };
  const mini = miniPackage(pkg, part, { edit, t0: 8 });
  assert.deepEqual(mini.pkg.scenes.map((s) => [s.id, s.narration]), [['ctx', 'Aur kisi ko pata nahi chala.'], ['cta', 'Comment.']]);
  assert.deepEqual(mini.lines.map((l) => l.id), ['ctx:1', 'cta:1']);
  assert.deepEqual(mini.markers, [4], 'where cta starts, on the window clock');
  assert.equal(pkg.scenes[1].narration, 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'the draft is not changed');
});

test('job editor.window-preview: registered next to editor.range-draft and runs the preview', async () => {
  const f = windowFixture();
  const handlers = createHandlers({ db: f.db, secrets: null, getSettings: () => f.settings });
  assert.equal(typeof handlers['editor.window-preview'], 'function');
  assert.equal(typeof handlers['editor.range-draft'], 'function');
  // With no stand-ins the stand-in files cannot be read: the job fails plainly and keeps nothing.
  await assert.rejects(handlers['editor.window-preview']({ contentId: f.item.id, rev: f.rev, from: 0, length: 8 }, { log: () => {}, job: { id: 'job_x' } }));
  assert.equal(latestWindowPreview(f.item.id), null);
});

test('window preview: a render that finished but left no video leaves no render row or folder behind', async () => {
  const f = windowFixture();
  const { calls, deps } = stubs(f, { noVideo: true });
  await assert.rejects(run(f, deps), /made no video/);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', f.item.id).n, 0, 'no range_preview row the scene-range preview could serve');
  assert.equal(calls.render.length, 1);
  const dirs = fs.readdirSync(path.join(paths.media, f.item.id)).filter((n) => n.startsWith('rnd'));
  assert.deepEqual(dirs, [], 'its folder goes too');
  assert.equal(latestWindowPreview(f.item.id), null);
});

test('window preview: a window that starts inside a split point says its layout may differ', async () => {
  const f = windowFixture({ layouts: { ctx: 'split' } });
  const rev = f.rev;
  const inSplit = await run(f, stubs(f).deps, { rev });
  assert.deepEqual(inSplit.approximate, ['layout of the first point']);
  assert.deepEqual(latestWindowPreview(f.item.id).approximate, ['layout of the first point']);
  const fromHook = await run(f, stubs(f).deps, { rev, from: 0, length: 8 });
  assert.deepEqual(fromHook.approximate, [], 'the hook opens the full video full face too');
});

test('kept preview: numbers read back from window.json are checked; anything else is dropped', async () => {
  const f = windowFixture();
  const made = await run(f, stubs(f).deps);
  const side = path.join(paths.media, f.item.id, 'window-preview', 'window.json');
  const saved = JSON.parse(fs.readFileSync(side, 'utf8'));
  fs.writeFileSync(side, JSON.stringify({ ...saved, from: 'x', to: '12', seconds: null, approximate: ['layout of the first point', '<b>', 7] }));
  const latest = latestWindowPreview(f.item.id);
  assert.deepEqual([latest.from, latest.to, latest.seconds], [null, 12, null]);
  assert.deepEqual(latest.approximate, ['layout of the first point']);
  assert.equal(latest.url, made.url);
});

test('guards: a draft made on an older version is a 409 that says to reset it (found on real data, 13 Dec)', async () => {
  const f = windowFixture();
  const mine = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'music.set', volumeDb: -12 });
  const saved = currentVersion(f.db, f.item.id).package; // then both changed the music: the draft cannot follow
  addVersion(f.db, f.item.id, { ...saved, editSettings: { ...saved.editSettings, music: { volumeDb: -30 } } }, { createdBy: 'test' });
  assert.equal(getEditorDraft(f.db, f.item.id).stale, true);
  const { calls, deps } = stubs(f);
  await assert.rejects(run(f, deps, { rev: mine.rev }), (err) => err.status === 409 && /newer saved version/i.test(err.message) && /reset/i.test(err.hint));
  assert.equal(calls.plan, 0);
});

test('a section that starts inside the opening point tells the render how much of it has passed; one from the start or a later point does not', async () => {
  const { openingGone } = await import('../src/content/editor-window-preview.js');
  const pkg = { scenes: [{ id: 'hook' }, { id: 'ctx' }] };
  assert.equal(openingGone(pkg, { scenes: [{ id: 'hook' }, { id: 'ctx' }] }, { f0: 105 }), 3.5);
  assert.equal(openingGone(pkg, { scenes: [{ id: 'hook' }] }, { f0: 0 }), 0);
  assert.equal(openingGone(pkg, { scenes: [{ id: 'ctx' }] }, { f0: 300 }), 0);
  const f = windowFixture();
  const { calls, deps } = stubs(f);
  const plan = (edit) => ({ ...edit, lines: [{ ...edit.lines[0], end: 1.2 }, { ...edit.lines[0], id: 'hook:2', start: 1.6 }, ...edit.lines.slice(1)] });
  await run(f, { ...deps, plan: async (...args) => { const made = await deps.plan(...args); return { ...made, edit: plan(made.edit) }; } }, { from: 1.8, length: 5 });
  assert.equal(calls.render[0].packageHint.scenes[0].id, 'hook');
  assert.ok(calls.render[0].sceneRange.openedAt > 1, String(calls.render[0].sceneRange.openedAt));
  assert.equal('coldOpen' in calls.render[0].sceneRange, false);
});

test('a section in the opening of his recording knows how long the clip that opens the video lasts, a later one does not ask', async () => {
  const f = windowFixture();
  const saved = currentVersion(f.db, f.item.id).package;
  const clip = path.join(paths.uploads, 'opens-the-video.mp4');
  fs.writeFileSync(clip, 'clip');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, created_at) VALUES ('ast_opens', 'stock_video', ?, 'x', 'x', 'stock', 'licensed', ?)", clip, nowIso());
  addVersion(f.db, f.item.id, { ...saved, coldOpen: undefined, generation: { ...saved.generation, method: 'manual', provider: 'recording' }, takePlan: { ...saved.takePlan, lines: scriptLines(saved).map(({ id, sceneId, text }) => ({ id, sceneId, text, status: 'kept', takeId: f.takeA, start: 0, end: 1, why: 'said' })) }, scenes: saved.scenes.map((s) => (s.id === 'cta' ? { ...s, broll: { kind: 'stock', assetId: 'ast_opens' } } : s)) }, { createdBy: 'test' });
  const { calls, deps } = stubs(f);
  const { rev } = getEditorDraft(f.db, f.item.id);
  await run(f, deps, { rev, from: 0, length: 5 });
  assert.ok(calls.render[0].sceneRange.coldOpen >= 1, JSON.stringify(calls.render[0].sceneRange));
  await run(f, deps, { rev, from: 7, length: 5 });
  assert.equal('coldOpen' in calls.render[1].sceneRange, false, JSON.stringify(calls.render[1].sceneRange));
});

test('the title behind his head: 5 s at most, counted from the start of the video, never a flash', async () => {
  const { titleSpan } = await import('../src/media/render.js');
  assert.deepEqual(titleSpan({ hookEnd: 3.2 }), { start: 0, end: 3.2 }, 'as before');
  assert.deepEqual(titleSpan({ hookEnd: 9 }), { start: 0, end: 5 }, 'as before');
  assert.deepEqual(titleSpan({ hookEnd: 9, start: 1.5 }), { start: 1.5, end: 5 }, 'after a cold open, as before');
  assert.deepEqual(titleSpan({ hookEnd: 6, openedAt: 3 }), { start: 0, end: 2 }, 'a section 3 s in: the 2 s that are left');
  assert.equal(titleSpan({ hookEnd: 6, openedAt: 4.8 }), null, 'only a flash is left: none');
  assert.equal(titleSpan({ hookEnd: 6, openedAt: 7 }), null, 'the full video has none there any more');
});
