// He picks an opening he sees. When the script was changed meanwhile (another tab, a rewrite), the same place in the list can
// hold other words: then nothing is changed (no version, no render, no OK taken back) and he is told to look again.
// The list says which script version it shows; the choice sends that version and the words back.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { addVersion, currentVersion, getItem } from '../src/content/store.js';
import { recordHookPick } from '../src/ai-picks/record-hook.js';
import { getPick } from '../src/ai-picks/store.js';
import { registerHooks } from '../src/web/api-hooks.js';
import { registerAiPicks } from '../src/web/api-ai-picks.js';
import { quiet, seedItem } from './p1b-fixtures.js';

const CHANGED = 'The script changed. Look at the openings again.';
const NEW_WORDS = 'Neela wala rasta sabse aasan hai, dekho.';

function world(name) {
  const db = freshDb(name);
  const settings = settingsFor(db);
  const { item, version } = seedItem(db, settings);
  const routes = {};
  const router = { get: (p, h) => { routes[`GET ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } };
  registerHooks(router, { db, getSettings: () => settings, log: quiet });
  registerAiPicks(router, { db, getSettings: () => settings, log: quiet });
  const call = async (route, params, body, url) => {
    let text = '';
    const res = { writeHead() {}, setHeader() {}, end: (b) => { text = String(b ?? ''); } };
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body ?? {}))]), { headers: { 'content-type': 'application/json' } });
    await routes[route](req, res, params, url);
    return JSON.parse(text).data;
  };
  const approve = () => {
    const now = currentVersion(db, item.id);
    db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', now.id, item.id);
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', ?)", item.id, now.id, new Date().toISOString());
  };
  /** Everything a choice can change. */
  const all = () => ({
    versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n,
    renders: db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n,
    approved: getItem(db, item.id).approved_version_id,
    revoked: db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_1'")?.revoked_at ?? null,
  });
  return {
    db, item, version, approve, all, close: () => db.close(),
    list: () => call('GET /api/content/:id/hooks', { id: item.id }),
    choose: (body) => call('POST /api/content/:id/hooks/choose', { id: item.id }, body),
    undo: (pickId, body) => call('POST /api/ai-picks/:id/undo', { id: pickId }, body, new URL(`http://x/?content=${item.id}`)),
    /** Another tab changes the script: `over` on top of the current package. */
    rewrite: (over) => addVersion(db, item.id, { ...currentVersion(db, item.id).package, ...over }, { createdBy: 'owner' }),
  };
}
const pickOf = (option, index) => ({ index, versionId: option.versionId, text: option.text });
const stale = (err) => err.status === 409 && err.message === CHANGED;

test('the list says which version of the script each opening is from; the choice of what he sees is saved once', async () => {
  const w = world('seen-list');
  const list = await w.list();
  assert.ok(list.every((h) => h.versionId === w.version.id));
  const out = await w.choose(pickOf(list[2], 2));
  assert.equal(out.unchanged, false);
  assert.equal(w.all().versions, 2);
  const again = await w.choose(pickOf(list[2], 2));          // the same press twice: that opening is in use now
  assert.equal(again.unchanged, true);
  assert.equal(w.all().versions, 2);
  w.close();
});

test('another tab put other words in that place: nothing is changed and the approval stays', async () => {
  const w = world('seen-words');
  const list = await w.list();
  const { hooks } = currentVersion(w.db, w.item.id).package;
  w.rewrite({ hooks: hooks.map((h, i) => (i === 2 ? { ...h, text: NEW_WORDS } : h)) });
  w.approve();
  const before = w.all();
  await assert.rejects(w.choose(pickOf(list[2], 2)), stale);
  assert.deepEqual(w.all(), before);
  assert.doesNotMatch(currentVersion(w.db, w.item.id).package.scenes[0].narration, /Neela/);
  w.close();
});

test('the openings only changed places, or only another line was changed: he looks again first', async () => {
  const w = world('seen-order');
  const list = await w.list();
  const { hooks } = currentVersion(w.db, w.item.id).package;
  w.rewrite({ hooks: [hooks[2], hooks[1], hooks[0]] });
  const before = w.all();
  await assert.rejects(w.choose(pickOf(list[2], 2)), stale);
  await assert.rejects(w.choose(pickOf(list[2], 0)), stale, 'also when these words stand there now: it is another script');
  assert.deepEqual(w.all(), before);
  w.close();
});

test('a choice whose words are not the ones in that place, or that does not say what he saw, is refused', async () => {
  const w = world('seen-mismatch');
  const list = await w.list();
  const before = w.all();
  await assert.rejects(w.choose({ index: 0, versionId: w.version.id, text: list[2].text }), stale);
  await assert.rejects(w.choose({ index: 0 }), stale);
  await assert.rejects(w.choose({ index: 0, versionId: w.version.id }), stale);
  await assert.rejects(w.choose({ index: 9, versionId: w.version.id, text: 'x' }), (err) => err.status === 422);
  assert.deepEqual(w.all(), before);
  w.close();
});

test('the opening in use stays "nothing to do", also from an older list; other words in that place do not', async () => {
  const w = world('seen-in-use');
  const list = await w.list();
  w.rewrite({ hookRationale: 'a small change' });
  w.approve();
  const before = w.all();
  assert.equal((await w.choose(pickOf(list[1], 1))).unchanged, true);
  await assert.rejects(w.choose({ ...pickOf(list[1], 1), text: 'Laal wala rasta.' }), stale);
  assert.deepEqual(w.all(), before);
  w.close();
});

test('Undo of an AI pick from an older page: nothing is changed, the pick stays open; from the page of now it works', async () => {
  const w = world('seen-undo');
  const pkg = currentVersion(w.db, w.item.id).package;
  const pick = recordHookPick(w.db, { contentId: w.item.id, versionId: w.version.id, pkg, swap: { from: 0, to: 1 } });
  const next = w.rewrite({ hookRationale: 'a small change' });
  w.approve();
  const before = w.all();
  await assert.rejects(w.undo(pick.id, { versionId: w.version.id }), stale);
  assert.deepEqual(w.all(), before);
  assert.equal(getPick(w.db, pick.id).undoneAt, null);
  await assert.rejects(w.undo(pick.id, { versionId: next.id, index: 2 }), (err) => err.status === 422);
  const out = await w.undo(pick.id, { versionId: next.id });
  assert.equal(out.kind, 'hook');
  assert.equal(currentVersion(w.db, w.item.id).package.recommendedHook, 0);
  w.close();
});

test('the older look sends what its card showed', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { sent.push(JSON.parse(options.body)); return new Response(JSON.stringify({ ok: true, data: { unchanged: false } }), { headers: { 'Content-Type': 'application/json' } }); });
  const before = { confirm: globalThis.confirm, document: globalThis.document };
  t.after(() => Object.assign(globalThis, before));
  globalThis.confirm = () => true;
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, append() {}, appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {}, querySelector: () => null });
  globalThis.document = { cookie: '', querySelector: () => null, getElementById: el, createElement: el, body: el() };
  const { wireHooksCard } = await import('../public/js/views/studio-hooks.js');
  const card = {};
  let refreshed = 0;
  wireHooksCard({ querySelector: () => card }, { id: 'cnt_1', state: 'scripted' }, [{ text: 'Laal', versionId: 'ver_1' }, { text: 'Neela', versionId: 'ver_1' }], async () => { refreshed += 1; });
  card.onclick({ target: { closest: () => ({ dataset: { choose: '1' }, disabled: false }) } });
  for (let i = 0; i < 10; i += 1) await new Promise((r) => { setTimeout(r, 0); });
  assert.deepEqual(sent, [{ index: 1, versionId: 'ver_1', text: 'Neela' }]);
  assert.equal(refreshed, 1);
});
