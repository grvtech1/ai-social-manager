// An approved or posted video never changes through a picture over his words (src/media/over-draw.js overState). What its own
// finished video recorded is what a new export of that same version is made from: the same key, so the file that is there is
// used again. A draft on it, a file that changed since, a later way of drawing: none of them reaches it.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { OVER_DRAW_VERSION, overState } from '../src/media/over-draw.js';
import { canReuseRender, lowWallOf, renderContent, renderFingerprints } from '../src/media/render.js';
import { addFile, fileRender, over, overInsert, overWorld, setOver } from './over-words-fixture.js';

const key = (w, extra = {}) => overState({ db: w.db, version: w.now(), pkg: w.now().package, ...extra });
const prints = (w) => renderFingerprints(w.db, settingsFor(w.db), w.item.id);
const insert = () => overInsert(4, 8, over('ast_clip', { start: 2 }));

/** The version as it is now with a finished video that recorded `overWords`, filed under the fingerprint it was made with. */
function finished(w, overWords) {
  const file = path.join(paths.media, `${newId('vid')}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'a made-up video');
  const id = fileRender(w, { captionClearance: { status: 'measured' }, ...(overWords ? { overWords } : {}) }, { fingerprint: prints(w).measured });
  w.db.run('UPDATE renders SET video_path = ? WHERE id = ?', file, id);
  return id;
}
const state = (w, to) => w.db.run('UPDATE content_items SET state = ? WHERE id = ?', to, w.item.id);
const approve = (w) => w.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'h', 'approved', 'owner', ?)", newId('apr'), w.item.id, w.now().id, nowIso());
const post = (w, how) => w.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'apr_x', ?, 'publish', ?, ?)", newId('pst'), w.item.id, w.now().id, how, nowIso(), nowIso());
/** Each way a version stops changing. */
const FROZEN = { 'approved state': (w) => state(w, 'approved'), 'a standing approval': approve, 'a waiting post': (w) => post(w, 'pending'), 'published': (w) => state(w, 'published') };

for (const [name, freeze] of Object.entries(FROZEN)) {
  test(`${name}: the same version keeps the key and the fingerprint of its own finished video`, () => {
    const w = overWorld({ inserts: [insert()] });
    const made = key(w);
    assert.equal(made.v, OVER_DRAW_VERSION);
    const before = prints(w);
    finished(w, { key: made, drawn: [] });
    assert.equal(canReuseRender(w.db, settingsFor(w.db), w.item.id), true);
    freeze(w);
    assert.deepEqual(key(w), made);
    assert.deepEqual(prints(w), before);
    assert.equal(canReuseRender(w.db, settingsFor(w.db), w.item.id), true, 'the file that is there is used again');
  });
}

/** His head as it was measured in the clip of this video, his hair at row `hair` of the frame. */
function measuredAt(w, hair) {
  const head = { headTop: hair / 1920, faceY: (hair + 240) / 1920, neck: (hair + 580) / 1920 };
  w.db.run('UPDATE assets SET meta_json = json_set(meta_json, \'$.head\', json(?)) WHERE id = ?', JSON.stringify(head), w.now().package.presenter.assetId);
}
const lowWall = (w) => lowWallOf(w.db, { settings: settingsFor(w.db), version: w.now(), pkg: w.now().package });

test('he stands a little lower: a finished video with the old green stripes over him is made again, one that may not change any more is not', () => {
  // his opening title needs the rows down to 475
  for (const [hair, asked] of [[454, true], [400, true], [355, true], [350, false], [500, false]]) {
    const w = overWorld();
    measuredAt(w, hair);
    assert.equal(lowWall(w), asked, `his hair at row ${hair}`);
  }
  for (const freeze of Object.values(FROZEN)) {
    const [older, newer] = [overWorld(), overWorld()];
    for (const w of [older, newer]) measuredAt(w, 400);
    finished(older, null);
    assert.equal(lowWall(older), true, 'it may still change');
    freeze(older);
    assert.equal(lowWall(older), false, 'made before: its file stays');
    const before = prints(newer);
    finished(newer, null);
    newer.db.run("UPDATE renders SET timings_json = json_set(timings_json, '$.lowWall', json('true')) WHERE content_id = ?", newer.item.id);
    freeze(newer);
    assert.deepEqual(prints(newer), before, 'made since: its file stays too');
  }
});

test('approved, and the app draws such pictures in another way since: the recorded key stands', () => {
  const w = overWorld({ inserts: [insert()] });
  const older = { ...key(w), v: 0 };
  finished(w, { key: older, drawn: [] });
  assert.equal(key(w).v, OVER_DRAW_VERSION, 'a version that may still change is drawn the new way');
  approve(w);
  assert.deepEqual(key(w), older);
});

test('approved, and the row of the file says something else since: the recorded key stands', () => {
  const w = overWorld({ inserts: [insert()] });
  const made = key(w);
  finished(w, { key: made, drawn: [] });
  approve(w);
  const before = prints(w);
  w.db.run("UPDATE assets SET sha256 = 'another' WHERE id = 'ast_clip'");
  assert.deepEqual(key(w), made);
  assert.deepEqual(prints(w), before);
});

test('approved, and the file is gone from this computer since: its finished video is used again, and a new export is refused', async () => {
  const w = overWorld({ inserts: [insert()] });
  finished(w, { key: key(w), drawn: [] });
  approve(w);
  w.db.run("UPDATE assets SET path = path || '.gone' WHERE id = 'ast_clip'");
  const make = (extra = {}) => renderContent({ db: w.db, secrets: null, settings: settingsFor(w.db), contentId: w.item.id, ...extra });
  assert.equal((await make()).reused, true);
  await assert.rejects(make({ force: true }), /is gone from this computer/);
});

test('approved with a finished video that has none of them: nothing is drawn into it, whatever its package says', () => {
  const w = overWorld({ inserts: [insert()] });
  finished(w, null);
  assert.notEqual(key(w), null, 'as long as it may change, it is drawn');
  approve(w);
  assert.equal(key(w), null);
  const before = prints(w);
  w.db.run("UPDATE assets SET sha256 = 'another' WHERE id = 'ast_clip'");
  assert.deepEqual(prints(w), before, 'and the file is not part of its fingerprint');
});

test('a draft on an approved video: the saved version, its key and its fingerprint stay; only saving makes a new version', () => {
  const w = overWorld({ inserts: [insert()] });
  finished(w, { key: key(w), drawn: [] });
  state(w, 'approved');
  approve(w);
  const [version, made, before] = [w.now(), key(w), prints(w)];
  commandEditorDraft(w.db, w.item.id, getEditorDraft(w.db, w.item.id).rev, setOver(12, 15, over('ast_pic')));
  assert.equal(w.now().id, version.id);
  assert.deepEqual(w.now().package, version.package);
  assert.deepEqual([key(w), prints(w)], [made, before]);
  const draft = getEditorDraft(w.db, w.item.id);
  assert.equal(draft.project.package.editSettings.inserts.length, 2);
  // the section he looks at is made from the draft: it shows the draft's pictures
  assert.equal(overState({ db: w.db, version, pkg: draft.project.package, draft: true }).files.length, 2);
  applyEditorDraft(w.db, settingsFor(w.db), w.item.id, draft.rev);
  assert.notEqual(w.now().id, version.id, 'a new version');
  assert.equal(key(w).files.length, 2, 'which may change, so both are drawn');
  assert.deepEqual(JSON.parse(w.db.get('SELECT package_json FROM content_versions WHERE id = ?', version.id).package_json).editSettings.inserts.length, 1);
});

test('no such picture: no key; one: the key holds the file as it is, whether the clip has its cuts, and who made it', () => {
  assert.equal(key(overWorld()), null);
  assert.equal(key(overWorld({ inserts: [{ ...overInsert(4, 8, undefined), look: 'text', text: 'A card', file: undefined }] })), null);
  assert.deepEqual(key(overWorld({ inserts: [insert(), overInsert(12, 14, over('ast_pic'))] })), {
    v: OVER_DRAW_VERSION, geometry: true, files: [{ sha: 'sha-ast_clip', ai: false }, { sha: 'sha-ast_pic', ai: false }],
  });
  assert.equal(key(overWorld({ geometry: false, inserts: [insert()] })).geometry, false);
});

test('the fingerprint follows the file, its part, its place and its words; it does not follow a file the video does not use', () => {
  const of = (file, words = [4, 8]) => prints(overWorld({ inserts: [overInsert(...words, file)] })).plain;
  const first = of(over('ast_clip', { start: 2 }));
  assert.equal(of(over('ast_clip', { start: 2 })), first, 'the same again');
  const others = [of(over('ast_clip', { start: 2.1 })), of(over('ast_clip', { start: 2, place: 'print' })), of(over('ast_clip', { start: 2 }), [4, 9]), of(over('ast_wide', { start: 2 }))];
  assert.equal(new Set([first, ...others]).size, 5);
  const w = overWorld({ inserts: [insert()] });
  const before = prints(w);
  w.db.run("UPDATE assets SET sha256 = 'another' WHERE id = 'ast_wide'");
  assert.deepEqual(prints(w), before);
  w.db.run("UPDATE assets SET sha256 = 'another' WHERE id = 'ast_clip'");
  assert.notDeepEqual(prints(w), before, 'the file over his words is another one');
});

test('a file that is gone, replaced by another one: it stands over the same words, from the same second, and the video is made again', () => {
  const w = overWorld({ inserts: [insert()] });
  finished(w, { key: key(w), drawn: [] });
  const [before, made] = [prints(w), key(w)];
  fs.rmSync(w.db.get("SELECT path FROM assets WHERE id = 'ast_clip'").path);
  addFile(w.db, w.item.id, 'ast_again', 'screen_recording', { seconds: 10 });
  const { size, mtimeMs } = fs.statSync(w.db.get("SELECT path FROM assets WHERE id = 'ast_again'").path);
  commandEditorDraft(w.db, w.item.id, getEditorDraft(w.db, w.item.id).rev, { type: 'asset.relink', assetId: 'ast_clip', replacementAssetId: 'ast_again' }, { verifiedReplacement: 'ast_again', size, mtimeMs });
  applyEditorDraft(w.db, settingsFor(w.db), w.item.id, getEditorDraft(w.db, w.item.id).rev);
  assert.deepEqual(w.now().package.editSettings.inserts, [{ ...insert(), file: over('ast_again', { start: 2 }) }]);
  assert.notDeepEqual(key(w), made);
  assert.notEqual(prints(w).plain, before.plain);
  assert.equal(canReuseRender(w.db, settingsFor(w.db), w.item.id), false);
});

test('a file that shows no picture any more stops the video before any work, named by its sentence and by the name he knows', async () => {
  const w = overWorld({ inserts: [insert()] }); // the made-up files are no videos at all
  const make = () => renderContent({ db: w.db, secrets: null, settings: settingsFor(w.db), contentId: w.item.id });
  const sentence = w.now().package.takePlan.lines.find((l) => l.start < 4.4 && l.end > 2).text;
  await assert.rejects(make(), (err) => {
    assert.ok(err.message.includes(`"${sentence}"`) && err.message.includes('(ast_clip.bin)') && /has no picture that can be shown/.test(err.message), err.message);
    assert.match(err.hint, /choose another clip or picture/);
    return true;
  });
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', w.item.id).n, 0, 'nothing was started');
});
