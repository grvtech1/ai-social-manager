import test from 'node:test';
import assert from 'node:assert/strict';
import { isV2Shell, videoHref, videosListHref, editorHref, settingsHref, opsHref, inboxHref, analyticsHref } from '../public/js/app-links.js';

const v1Doc = { documentElement: { dataset: {} } };
const v2Doc = { documentElement: { dataset: { route: 'edit' } } };

test('isV2Shell detects dataset.route on documentElement', () => {
  assert.equal(isV2Shell(v1Doc), false);
  assert.equal(isV2Shell(v2Doc), true);
  assert.equal(isV2Shell(null), false);
});

test('v1 context preserves classic hashes cleanly', () => {
  assert.equal(videoHref('c 1/2', { doc: v1Doc }), '#/studio/c%201%2F2');
  assert.equal(videosListHref({ doc: v1Doc }), '#/studio');
  assert.equal(editorHref('c1', 'changes=1', { doc: v1Doc }), '#/editor/c1?changes=1');
  assert.equal(settingsHref('production', { doc: v1Doc }), '#/setup?tab=production');
  assert.equal(settingsHref('sound', { doc: v1Doc, v1: '' }), '#/setup');
  assert.equal(settingsHref('reel', { doc: v1Doc, v1: 'production' }), '#/setup?tab=production');
  assert.equal(settingsHref('connections', { doc: v1Doc, v1Hash: '#/publishing' }), '#/publishing');
  assert.equal(settingsHref('', { doc: v1Doc }), '#/setup');
  assert.equal(opsHref({ doc: v1Doc }), '#/operations');
  assert.equal(inboxHref({ doc: v1Doc }), '#/community');
  assert.equal(analyticsHref({ doc: v1Doc }), '#/analytics');
});

test('v2 shell routes directly to native v2 paths without redirect hops', () => {
  assert.equal(videoHref('c 1/2', { doc: v2Doc }), '#/videos/c%201%2F2');
  assert.equal(videosListHref({ doc: v2Doc }), '#/videos');
  assert.equal(editorHref('c1', 'suggest=1', { doc: v2Doc }), '#/videos/c1/edit?suggest=1');
  assert.equal(settingsHref('production', { doc: v2Doc }), '#/settings/voice');
  assert.equal(settingsHref('sound', { doc: v2Doc, v1: '' }), '#/settings/voice?tab=sound');
  assert.equal(settingsHref('reel', { doc: v2Doc, v1: 'production' }), '#/settings/voice?tab=reel');
  assert.equal(settingsHref('connections', { doc: v2Doc, v1Hash: '#/publishing' }), '#/settings/accounts');
  assert.equal(settingsHref('recordings', { doc: v2Doc }), '#/settings/voice?tab=recordings');
  assert.equal(settingsHref('', { doc: v2Doc }), '#/settings');
  assert.equal(opsHref({ doc: v2Doc }), '#/settings/system');
  assert.equal(inboxHref({ doc: v2Doc }), '#/inbox');
  assert.equal(analyticsHref({ doc: v2Doc }), '#/stats');
});
