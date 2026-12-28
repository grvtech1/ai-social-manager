// What Check and "Your files" say about his files over his words: whether each is in the finished video (src/qc/over-words.js),
// at which moments a screen has to be looked at (src/qc/privacy-confirm.js), and that a file in use cannot be deleted.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { assetUses } from '../src/content/asset-uses.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { checkClass } from '../src/qc/check-classes.js';
import { cardsOf, sameCard } from '../src/qc/seen-cards.js';
import { overWordsCheck } from '../src/qc/over-words.js';
import { privacyGroups } from '../src/qc/privacy-confirm.js';
import { addFile, fileRender, over, overInsert, overWorld, setOver } from './over-words-fixture.js';

const HERE = overInsert(10, 12, over('ast_clip', { start: 2 }));
const drawn = (insert, at = 5, seconds = 1.4) => ({ takeId: insert.takeId, fromWord: insert.fromWord, toWord: insert.toWord, ...insert.file, at, seconds });
const check = (w, shown) => {
  const id = fileRender(w, { overWords: { key: {}, drawn: shown } });
  return overWordsCheck({ db: w.db, settings: settingsFor(w.db), version: w.now(), render: w.db.get('SELECT * FROM renders WHERE id = ?', id) });
};

test('each of them is in the finished video: said once; a video without any has no such line', () => {
  const both = [HERE, overInsert(18, 20, over('ast_pic'))];
  const said = check(overWorld({ inserts: both }), both.map((i) => drawn(i)));
  assert.deepEqual([said.id, said.status, said.fix], ['edit.over_words', 'pass', null]);
  assert.match(said.detail, /^2 /);
  assert.equal(check(overWorld(), []), null);
});

test('a print that stands above him while his face is not found is in the video, and the check says where it stands', () => {
  const print = overInsert(18, 20, over('ast_pic', { place: 'print' }));
  const w = overWorld({ inserts: [HERE, print] });
  const said = check(w, [drawn(HERE), { ...drawn(print), place: 'above' }]);
  assert.deepEqual([said.status, said.fix], ['pass', null]);
  assert.match(said.detail, /^2 in this video\. A print stands above you, because your face was not found\.$/);
  assert.doesNotMatch(check(w, [drawn(HERE), drawn(print)]).detail, /above you/);
  assert.equal(check(w, [drawn(HERE), { ...drawn(print), place: 'full' }]).status, 'fail', 'any other place is not his choice');
});

test('one is not in it: named by its sentence and its file, with the reason and what to do; it has to be repaired', () => {
  const w = overWorld({ inserts: [HERE, overInsert(18, 20, over('ast_gone'))] });
  const said = check(w, [drawn(HERE)]);
  const sentence = w.pkg.takePlan.lines.find((l) => l.id === 's2:1').text;
  assert.equal(said.status, 'fail');
  assert.ok(said.detail.includes(`"${sentence}"`) && said.detail.includes('ast_gone.bin') && said.detail.includes('gone from this computer'), said.detail);
  assert.match(said.fix, /Edit/);
  assert.equal(checkClass('edit.over_words').kind, 'hard');
});

test('one that another picture hides in part is not called there: for how long it is seen, and why', () => {
  const w = overWorld({ inserts: [HERE, overInsert(18, 20, over('ast_pic'))] });
  const said = check(w, [drawn(HERE, 5, 0.4), drawn(overInsert(18, 20, over('ast_pic')), 9, 1.3)]);
  assert.equal(said.status, 'warn', 'a few frames at the edge of a cut are nothing, a second is');
  assert.match(said.detail, /^Only a part of it is in this video: ".*" \(ast_clip\.bin\): it is seen for 0\.4 of 1\.4 s, another picture stands there\.$/);
  assert.match(said.fix, /Edit/);
  const later = overInsert(18, 20, over('ast_clip'));
  const split = check(overWorld({ inserts: [later], scenes: { s2: { layout: 'split' } } }), [drawn(later, 9, 0.4)]);
  assert.match(split.detail, /0\.4 of 1\.4 s, the video is split there/);
});

test('the reasons are said in words: the split video, a cut sentence, a file that was changed since', () => {
  const reason = (options, shown = []) => check(overWorld({ inserts: [HERE], ...options }), shown).detail;
  assert.match(reason({ layout: 'split' }), /the video is split/);
  assert.match(reason({ lines: { 'hook:2': { status: 'dropped' } } }), /the sentence is not in the video/);
  assert.match(reason({}, [{ ...drawn(HERE), start: 3 }]), /made before/);
});

test('a screen over his words is looked at where it plays', () => {
  const w = overWorld({ inserts: [HERE] });
  w.db.run("UPDATE assets SET privacy_checked = 0 WHERE id = 'ast_clip'");
  const id = fileRender(w, { scenes: [], overWords: { key: {}, drawn: [drawn(HERE, 5.0333, 1.4), drawn(HERE, 9, 2)] } });
  w.db.run('UPDATE renders SET assets_json = ? WHERE id = ?', JSON.stringify([{ kind: 'screen_recording', name: 'clip.mp4', assetId: 'ast_clip', privacy_checked: false }]), id);
  const [group] = privacyGroups(w.db, w.db.get('SELECT * FROM renders WHERE id = ?', id), w.pkg);
  assert.deepEqual(group.moments, [{ start: 5.03, end: 6.43 }, { start: 9, end: 11 }]);
});

test('"Have I shown this before?" knows them: the same clip from about the same second, in a point or over his words', () => {
  const pkg = { scenes: [{ id: 'a', broll: { kind: 'recording', assetId: 'ast_clip', clipStart: 1 } }] };
  const scenes = [{ sceneId: 'a', role: 'point', start: 4, end: 9, layout: 'clipTop' }];
  const [point, mine] = cardsOf(pkg, { scenes, overWords: { drawn: [drawn(HERE, 5, 1.4)] } }, (id) => `sha of ${id}`);
  assert.deepEqual([mine.key, mine.start, mine.sceneId, mine.at, mine.shot], ['file:sha of ast_clip', 2, 'a', 5, 5.6]);
  assert.ok(sameCard(point, mine));
  assert.ok(!sameCard(mine, { ...mine, start: 6 }), 'another part of a long clip');
});

test('"Your files" keeps a file that stands over his words, in a saved version and in work that is not saved yet', async () => {
  const w = overWorld({ inserts: [HERE] });
  commandEditorDraft(w.db, w.item.id, getEditorDraft(w.db, w.item.id).rev, setOver(18, 20, over('ast_pic')));
  addFile(w.db, null, 'ast_free', 'screenshot');
  assert.deepEqual(assetUses(w.db, ['ast_clip', 'ast_pic', 'ast_free']).get('ast_clip').map((u) => [u.type, u.id, u.now]), [['video', w.item.id, true]]);
  assert.deepEqual(assetUses(w.db, ['ast_pic']).get('ast_pic').map((u) => [u.type, u.id]), [['edit', w.item.id]]);
  const router = createRouter();
  registerContent(router, { db: w.db, getSettings: () => settingsFor(w.db) });
  const remove = async (id) => {
    const route = router.match('DELETE', `/api/assets/${id}`);
    await route.handler({}, { writeHead() {}, end() {} }, route.params, new URL('http://127.0.0.1'));
  };
  await assert.rejects(remove('ast_clip'), /used in a content version/);
  await assert.rejects(remove('ast_pic'), /This file is used in/);
  await remove('ast_free');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM assets WHERE id = 'ast_free'").n, 0);
});
