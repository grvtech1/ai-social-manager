// R5 final review, finding 6: GET /editor/history/:index belongs to the Changes log of "Suggest edits", so it is behind the same
// switch (settings.aiEdit.proposals) as the propose routes. Off = the same plain 404 "not enabled"; the owner's own routes do not change.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';
import { commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { batchOf, fixture } from './edit-history-helpers.js';

const withFlag = (settings, proposals) => ({ ...settings, aiEdit: { ...settings.aiEdit, proposals } });

function client({ db, item }, getSettings) {
  const router = createRouter();
  registerEditor(router, { db, getSettings });
  return async (method, suffix) => {
    const url = new URL(`http://127.0.0.1/api/content/${item.id}/editor${suffix}`);
    const route = router.match(method, url.pathname);
    assert.ok(route, `no route for ${method} ${suffix}`);
    let result;
    const res = { writeHead() {}, end(value) { result = JSON.parse(value); } };
    await route.handler(Readable.from([]), res, route.params, url);
    return result.data;
  };
}

test('with Suggest edits off the history step is a plain 404 "not enabled", and the editor read still works', async () => {
  const f = fixture();
  const call = client(f, () => withFlag(f.settings, false));
  commandsEditorDraft(f.db, f.item.id, { commands: batchOf(1), by: 'ai', why: 'because', expectedRev: getEditorDraft(f.db, f.item.id).rev });
  await assert.rejects(call('GET', '/history/0'), (e) => e.status === 404 && e.code === 'suggest_not_enabled' && /not switched on/.test(e.message));
  assert.equal((await call('GET', '')).history.length, 1, "the owner's own read of the draft and its list of steps is unchanged");
});

test('with the switch missing from the settings it is off too; on, the step is read as before', async () => {
  const f = fixture();
  commandsEditorDraft(f.db, f.item.id, { commands: batchOf(1), by: 'ai', why: 'because', expectedRev: getEditorDraft(f.db, f.item.id).rev });
  await assert.rejects(client(f, () => ({}))('GET', '/history/0'), (e) => e.status === 404);
  await assert.rejects(client(f, () => undefined)('GET', '/history/0'), (e) => e.status === 404);
  const step = await client(f, () => withFlag(f.settings, true))('GET', '/history/0');
  assert.equal(step.index, 0);
});

test('the switch is read at every request: turning it off closes the step again', async () => {
  const f = fixture();
  commandsEditorDraft(f.db, f.item.id, { commands: batchOf(1), by: 'ai', why: 'because', expectedRev: getEditorDraft(f.db, f.item.id).rev });
  let on = true;
  const call = client(f, () => withFlag(f.settings, on));
  assert.equal((await call('GET', '/history/0')).index, 0);
  on = false;
  await assert.rejects(call('GET', '/history/0'), (e) => e.status === 404);
});
