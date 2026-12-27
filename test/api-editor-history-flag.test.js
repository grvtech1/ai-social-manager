// "What changed" on the Edit screen lists his own changes, so one step's words (GET /editor/history/:index) do not hang on the "Suggest edits"
// switch (settings.aiEdit.proposals). Asking for suggestions still does.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorPropose } from '../src/web/api-editor-propose.js';
import { createRouter } from '../src/web/http.js';
import { commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { batchOf, fixture } from './edit-history-helpers.js';

const withFlag = (settings, proposals) => ({ ...settings, aiEdit: { ...settings.aiEdit, proposals } });

function client({ db, item }, getSettings) {
  const router = createRouter();
  registerEditor(router, { db, getSettings });
  registerEditorPropose(router, { db, getSettings });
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
const oneStep = (f) => commandsEditorDraft(f.db, f.item.id, { commands: batchOf(1), by: 'ai', why: 'because', expectedRev: getEditorDraft(f.db, f.item.id).rev });

test('with Suggest edits off, a step of his edit is still read: the list of changes does not hang on that switch', async () => {
  const f = fixture();
  oneStep(f);
  for (const settings of [() => withFlag(f.settings, false), () => ({}), () => undefined]) {
    const step = await client(f, settings)('GET', '/history/0');
    assert.equal(step.index, 0);
    assert.ok(Array.isArray(step.summary.items));
  }
});

test('Suggest edits itself still needs the switch: asking for suggestions and reading them are a plain 404 when it is off', async () => {
  const f = fixture();
  oneStep(f);
  const call = client(f, () => withFlag(f.settings, false));
  for (const [method, suffix] of [['POST', '/propose'], ['GET', '/proposal']]) {
    await assert.rejects(call(method, suffix), (e) => e.status === 404 && e.code === 'suggest_not_enabled', `${method} ${suffix}`);
  }
});
