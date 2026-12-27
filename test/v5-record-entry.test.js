// UI3 step 6: every way in to the Record screen is a plain link to #/record/<id>, and the screen is on the v5 route list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES } from '../public/v5/core/routes.js';
import { resolveRoute } from '../public/v5/core/router.js';
import { statePageView } from '../public/v5/features/edit/edit.view.js';
import { startView } from '../public/v5/features/make/start.view.js';

test('#/record/<id> is a known v5 route that keeps the id', () => {
  assert.ok('record' in ROUTES);
  assert.deepEqual(resolveRoute('#/record/abc-1', Object.keys(ROUTES)), { name: 'record', rest: ['abc-1'], params: {} });
  assert.equal(resolveRoute('#/record/abc?mode=prompter', Object.keys(ROUTES)).params.mode, 'prompter');
});

test('Edit with no recording yet offers to record it here, next to the upload', () => {
  const out = String(statePageView({ mode: 'noTake', id: 'v1' }));
  assert.match(out, /href="#\/record\/v1">Record it here instead/);
  assert.match(out, /<div id="e-add"><\/div>/); // the shared part (add/add.part.js) is drawn here
  assert.doesNotMatch(String(statePageView({ mode: 'noTake' })), /#\/record/, 'no video id, no link');
});

test('Make offers its own recording next to the other ways', () => {
  const ui = { open: '', loading: false, error: false, data: null, picked: '', ask: { said: '', bad: false }, stopping: false, stopError: false };
  const out = String(startView(ui, { id: 'v 1', canWrite: true }));
  assert.match(out, /href="#\/record\/v%201">With your own recording/);
});

test('the Script screen and Home link to it (source check: both views are large)', () => {
  assert.match(fs.readFileSync('public/v5/features/script/script.view.js', 'utf8'), /href="#\/record\/\$\{encodeURIComponent\(id\)\}">\$\{ENTRY\.script\}/);
  assert.match(fs.readFileSync('public/v5/features/home/home.route.js', 'utf8'), /chooserView\(recordChoices\(snapshot\.videos\)\)/);
});
