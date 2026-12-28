// "Show a web page" on a sentence while his changes in Edit are not saved: nothing has to be saved first, his draft goes along to the version the page
// makes, and no video is made before Next. The page and every word on it are made up.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setScenePage } from '../src/content/presenter-actions.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { createActions } from '../public/v5/features/pagecard/page.actions.js';
import { recorded } from './recording-points-helpers.js';

const SAID = 'Water your plants in the morning';
/** A captured page of the video, as the capture keeps it. */
function pageOf(db, contentId) {
  const id = newId('ast');
  const words = SAID.split(' ').map((w, i) => [w, 40 + i * 80, 60, 70, 24, 0]);
  const meta = { url: 'https://example.com/plants', css: { w: 900, h: 600 }, scale: 3, y0: 0, words, blocks: [], images: [], fields: [], pii: [] };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES (?, 'page_still', 'x.png', 'example.com (2026-01-02).png', 'h', 'web_capture', 'quoted', ?, ?, ?)", id, contentId, nowIso(), JSON.stringify(meta));
  return id;
}
const page = { marks: [{ text: 'in the morning' }] };

test('a page put on a sentence while his cuts are not saved: the cuts stay, and Next saves both', () => {
  const v = recorded();
  const assetId = pageOf(v.db, v.id);
  v.cut('p1:1');
  setScenePage(v.db, v.settings, v.id, { sceneId: 'p3', assetId, page, later: true });
  const now = v.draft();
  assert.deepEqual([now.stale, now.dirty, now.conflicts], [false, true, undefined], 'his draft went along to the version with the page');
  const lineOf = (pkg) => pkg.takePlan.lines.find((l) => l.id === 'p1:1').status;
  assert.equal(lineOf(now.project.package), 'dropped');
  v.save();
  const saved = v.version().package;
  assert.deepEqual([saved.scenes.find((s) => s.id === 'p3').broll.assetId, lineOf(saved)], [assetId, 'dropped']);
});

test('a page put on from Edit starts no video: Next makes it, with the changes he has not saved yet', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { id } = createContentItem(db, { title: 'Plants', series: 'ai-in-30', pillar: 'news' });
  addVersion(db, id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const put = (n, extra) => setScenePage(db, settings, id, { sceneId: currentVersion(db, id).package.scenes[n].id, assetId: pageOf(db, id), page, ...extra });
  const renders = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
  assert.deepEqual([put(1, { later: true }).queued, renders()], [undefined, 0]);
  assert.deepEqual([put(2, {}).queued, renders()], [true, 1], 'from every other screen it is made as before');
});

test('the page screen says so to the server only when he came from Edit', async () => {
  const sent = async (from) => {
    const bodies = [];
    const screen = { id: 'cnt_1', lineId: 's2', versionId: 'ver_1' };
    const draft = { asset: { id: 'ast_1', privacy_checked: 1 }, marks: [], stamps: [], blurImages: true, coverFields: true };
    const handle = { from, calls: { put: async (_id, body) => { bodies.push(body); } }, get: () => ({ screen, draft, places: [], ui: { busy: '' } }), set() {}, setUi() {}, gone: () => false, done() {} };
    await createActions(handle).send();
    return bodies[0];
  };
  assert.equal((await sent('edit')).later, true);
  assert.equal((await sent('plan')).later, undefined);
});
