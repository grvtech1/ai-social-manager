// The still of "Captions and sound": words, size and place are the ones the video is burned with, and the picture is one the renderer drew.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { captionOfAss, captionStill } from '../src/content/caption-still.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { captionStyle, lookCommand, sizeCommand } from '../public/v5/features/edit/cap.model.js';
import { mixCommand, mixOf, placeCommand } from '../public/v5/features/edit/controls.model.js';
import { sfxCommand } from '../public/v5/features/edit/sound.model.js';

function fixture(patch = {}) {
  const db = freshDb('captions-still');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } }, ...patch });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const change = (command) => commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, command);
  return { db, settings, item, change };
}

/** A render as the renderer leaves it: its folder, the clean scene picture and its row. */
function fakeRender(db, contentId, version, { status = 'preview', scenes = [0] } = {}) {
  const id = newId('rnd');
  const dir = path.join(paths.media, contentId, id);
  fs.mkdirSync(dir, { recursive: true });
  for (const i of scenes) fs.writeFileSync(path.join(dir, `scene_${i}.png`), 'png');
  const timings = { scenes: version.package.scenes.map((s) => ({ sceneId: s.id, speech: 4 })) };
  db.run('INSERT INTO renders (id, content_id, version_id, status, dir, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, contentId, version.id, status, dir, JSON.stringify(timings), nowIso());
  return { id, dir };
}

test('captionOfAss: the words, the size and the place as the burned file says them', () => {
  const head = 'Style: Caption,Inter,76,a,b,c,d,1,0,0,0,100,100,0,0,1,4,0,2,72,150,470,1';
  const plain = `${head}\nDialogue: 0,0:00:00.00,0:00:02.00,Caption,,0,0,0,,{\\c&H00FFFF&}made{\\r} up, words\\Nhere`;
  assert.deepEqual(captionOfAss(plain), { lines: [['made', 'up,', 'words'], ['here']], size: 76, x: 501, bottom: 1450 });
  const placed = `${head}\nDialogue: 0,0:00:00.00,0:00:02.00,Caption,,0,0,0,,{\\an2\\pos(540,652.8)\\fs91}two words`;
  assert.deepEqual(captionOfAss(placed), { lines: [['two', 'words']], size: 91, x: 540, bottom: 652.8 });
});

test('the still says what the video will show: the settings\' size at the usual place, then his size and place', () => {
  const { db, settings, item, change } = fixture();
  const first = captionStill(db, settings, item.id);
  assert.equal(first.picture, null, 'no render yet: no picture');
  assert.deepEqual([first.presenter, first.kinetic, first.hand], [false, false, false]);
  assert.equal(first.caption.size, 76);
  assert.equal(first.caption.x, 501);
  assert.equal(first.caption.bottom, 1450);
  const words = first.caption.lines.flat();
  assert.ok(words.length >= 1 && words.length <= 5, 'one caption, not the whole line');
  assert.ok(currentVersion(db, item.id).package.scenes[0].narration.replace(/\s+/g, ' ').includes(words[0]), 'its words are the words of the first line');

  change(sizeCommand('big', captionStyle(getEditorDraft(db, item.id).project.package, settings), settings));
  assert.equal(captionStill(db, settings, item.id).caption.size, 91);
  change(placeCommand('top', 'auto'));
  const top = captionStill(db, settings, item.id).caption;
  assert.ok(Math.abs(top.bottom - 1920 * 0.34) <= 1, `top: ${top.bottom}`);
  assert.ok(top.x <= 540 && top.x > 500, `in the middle, a wide one as near to it as the safe edge lets it: ${top.x}`);
  assert.equal(top.size, 91, 'at a place he chose the letters keep their size');
  change(lookCommand('box', captionStyle(getEditorDraft(db, item.id).project.package, settings)));
  assert.deepEqual(captionStill(db, settings, item.id).caption, top, 'a look changes no word, size or place');
});

test('the picture is the renderer\'s own scene picture, only while that line still reads the same', () => {
  const { db, settings, item } = fixture();
  const version = currentVersion(db, item.id);
  const { dir } = fakeRender(db, item.id, version);
  assert.equal(captionStill(db, settings, item.id).picture, `/files/${path.relative(paths.data, path.join(dir, 'scene_0.png')).split(path.sep).join('/')}`);

  const scenes = version.package.scenes.map((s) => ({ ...s, narration: `New made up words for ${s.id} here.` }));
  addVersion(db, item.id, { ...version.package, scenes }, { createdBy: 'test' });
  assert.equal(captionStill(db, settings, item.id).picture, null, 'the old picture shows other words');
});

test('a render outside the media folder is never shown', () => {
  const { db, settings, item } = fixture();
  const version = currentVersion(db, item.id);
  const outside = path.join(paths.data, `outside-${Date.now()}`);
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'scene_0.png'), 'png');
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, 'preview', ?, ?)", newId('rnd'), item.id, version.id, outside, nowIso());
  assert.equal(captionStill(db, settings, item.id).picture, null);
});

test('GET .../editor/caption-still answers, and changes nothing', async () => {
  const { db, settings, item } = fixture();
  const router = createRouter();
  registerEditorResources(router, { db, getSettings: () => settings });
  const found = router.match('GET', `/api/content/${item.id}/editor/caption-still`);
  assert.ok(found, 'the route is registered');
  const res = { writeHead() {}, setHeader() {}, end(body) { this.body = String(body); } };
  const before = db.get('SELECT COUNT(*) AS n FROM content_versions').n;
  await found.handler({}, res, found.params);
  const answer = JSON.parse(res.body);
  assert.equal(answer.ok, true);
  assert.equal(answer.data.caption.bottom, 1450);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n, before);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
});

test('a line that plays a clip is not shown as a picture: the video has the clip there, the file only the drawn card', () => {
  const { db, settings, item } = fixture();
  const version = currentVersion(db, item.id);
  const scenes = version.package.scenes.map((s, i) => (i === 0 ? { ...s, broll: { kind: 'stock', assetId: 'ast_made_up' } } : s));
  addVersion(db, item.id, { ...version.package, scenes }, { createdBy: 'test' });
  const first = fakeRender(db, item.id, currentVersion(db, item.id));
  assert.equal(captionStill(db, settings, item.id).picture, null, 'only the clip line has a file');
  fs.writeFileSync(path.join(first.dir, 'scene_1.png'), 'png');
  assert.ok(captionStill(db, settings, item.id).picture.endsWith('/scene_1.png'));
});

test('a picture drawn in another card style is not shown', () => {
  const { db, settings, item } = fixture();
  const version = currentVersion(db, item.id);
  addVersion(db, item.id, { ...version.package, cardStyle: 'blue' }, { createdBy: 'test' });
  fakeRender(db, item.id, currentVersion(db, item.id));
  assert.ok(captionStill(db, settings, item.id).picture);
  addVersion(db, item.id, { ...version.package, cardStyle: 'pink' }, { createdBy: 'test' });
  assert.equal(captionStill(db, settings, item.id).picture, null);
});

test('on the real draft each press of this screen is one step, so taking them back leaves the work from before exactly', () => {
  const { db, settings, item, change } = fixture();
  change({ type: 'style.set', cardStyle: 'pink' }); // work he did on Edit and did not save
  const before = getEditorDraft(db, item.id);
  const look = () => captionStyle(getEditorDraft(db, item.id).project.package, settings);
  const presses = [() => lookCommand('box', look()), () => sizeCommand('big', look(), settings), () => placeCommand('top', 'auto'),
    () => mixCommand(mixOf(getEditorDraft(db, item.id).project.package), 'voice', 'up'), () => sfxCommand('off', { sfx: true })];
  let { rev } = before;
  for (const press of presses) {
    const answer = change(press());
    assert.equal(answer.rev, rev + 1);
    rev = answer.rev;
  }
  assert.equal(getEditorDraft(db, item.id).history.length, before.history.length + presses.length);
  for (let left = presses.length; left > 0; left -= 1) rev = undoEditorDraft(db, item.id, rev).rev;
  const after = getEditorDraft(db, item.id);
  assert.deepEqual(after.project, before.project);
  assert.equal(after.dirty, true, 'the work from before is still there');
});
