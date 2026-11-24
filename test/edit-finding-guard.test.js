// R5 P6 / plan section 8: the receiver of the "Fix this shot" deep link. A finding belongs to a render, a render to one
// version; the editor accepts the link only when that version is the draft's current base.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OLDER_CUT_MESSAGE, findingTargetsCurrentVersion } from '../src/content/edit-finding.js';

const draft = (extra = {}) => ({ baseVersionId: 'ver_7', stale: false, ...extra });

test('a finding of a render of the draft base version targets the current version', () => {
  assert.equal(findingTargetsCurrentVersion({ renderId: 'rnd_1', versionId: 'ver_7' }, draft()), true);
});

test('a finding of another version, a stale draft, or anything unreadable does not', () => {
  assert.equal(findingTargetsCurrentVersion({ renderId: 'rnd_1', versionId: 'ver_6' }, draft()), false);
  assert.equal(findingTargetsCurrentVersion({ renderId: 'rnd_1', versionId: 'ver_7' }, draft({ stale: true })), false, 'the base is not the current version any more');
  for (const finding of [null, undefined, {}, { versionId: null }, { versionId: '' }, { versionId: 7 }, 'ver_7', [], { versionId: ['ver_7'] }]) {
    assert.equal(findingTargetsCurrentVersion(finding, draft()), false, JSON.stringify(finding));
  }
  for (const d of [null, undefined, {}, { baseVersionId: '' }, { baseVersionId: null }, 'ver_7']) {
    assert.equal(findingTargetsCurrentVersion({ versionId: 'ver_7' }, d), false, JSON.stringify(d));
  }
});

test('an empty finding never matches an empty draft base', () => {
  assert.equal(findingTargetsCurrentVersion({ versionId: undefined }, { baseVersionId: undefined }), false);
});

test('the message is the plain one the plan names', () => {
  assert.equal(OLDER_CUT_MESSAGE, 'This finding is about an older cut. Open the current version');
});

test('no deep-link route for findings exists on this branch yet, so only the helper is built (the guard has no route to sit in)', () => {
  const view = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'js', 'views', 'editor-workspace.js'), 'utf8');
  assert.doesNotMatch(view, /params\.finding|searchParams\.get\(['"]finding/, 'if this fails, wire findingTargetsCurrentVersion into that route and add its test');
});
