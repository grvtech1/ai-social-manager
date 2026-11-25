import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { forArea } = await import('../public/v2/features/bridges/bridges.route.js');
const videosBridge = await import('../public/v2/features/bridges/videos.bridge.js');

test('videos tools bridge exposes quick deep links and forwards params.tab when present', async () => {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const calls = [];
  const deps = {
    paint: (el, m) => { el.markup = String(m); },
    mount: (host, arg) => { calls.push(arg); return { destroy() {} }; },
  };
  const h = await forArea('videos').render(pageEl, ['v_42', 'tools'], { tab: 'fullai' }, deps);
  const topMarkup = pageEl.childNodes[0].markup;
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=fullai"/);
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=shots"/);
  assert.match(topMarkup, /href="#\/videos\/v_42\/tools\?tab=qc"/);
  assert.equal((topMarkup.match(/btn-primary/g) ?? []).length, 0);
  assert.deepEqual(calls[0], { view: 'detail', params: { id: 'v_42', tab: 'fullai' } });
  h.destroy();

  const forwarded = [];
  const bh = videosBridge.mountLegacy(doc.createElement('div'), { view: 'detail', params: { id: 'v_42', tab: 'shots' } }, {
    say: () => {},
    paint: () => {},
    load: async () => ({ render: async (el, rest, params) => { forwarded.push({ rest, params }); } }),
  });
  await bh.ready;
  assert.deepEqual(forwarded, [{ rest: ['v_42'], params: { tab: 'shots' } }]);
  bh.destroy();
});

test('editor workspace, captions step, editroom sync, and studio tab deep-link hooks are wired cleanly', () => {
  const ew = fs.readFileSync(path.join(ROOT, 'public/js/views/editor-workspace.js'), 'utf8');
  assert.match(ew, /ew-keys/);
  assert.match(ew, /e\.key === '\[' \|\| e\.key === '\]'/);
  assert.match(ew, /lower === 's'/);

  const step = fs.readFileSync(path.join(ROOT, 'public/js/views/editor-workspace-step.js'), 'utf8');
  assert.match(step, /data-cue-seek=/);
  assert.match(step, /ctx\.previewVideo\?\.\(\)/);

  const er = fs.readFileSync(path.join(ROOT, 'public/js/views/studio-editroom.js'), 'utf8');
  assert.match(er, /syncPlaying/);
  assert.match(er, /classList\.toggle\('is-playing'/);

  const st = fs.readFileSync(path.join(ROOT, 'public/js/views/studio.js'), 'utf8');
  assert.match(st, /requestedTab/);
});
