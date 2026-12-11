// App v5 P1B (PR B5 review N1): one strict allow-list for the addresses that reach an <img> or <video> src. Only a path under a
// known folder of this app; never another site, a protocol, a parent folder, or an encoded way around those.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownPath, ownFile, FRAME_PREFIXES } from '../public/v5/core/own-path.js';
import { previewView, coverView } from '../public/v5/features/post/post.view.js';
import { previewView as previewView_edit } from '../public/v5/features/edit/preview.view.js';
import { coverChoices } from '../public/v5/features/post/cover.model.js';

test('ownPath: only a path under /files/, /api/takes/ or /v5/looks/ (with something after it)', () => {
  assert.deepEqual([...FRAME_PREFIXES], ['/files/', '/api/takes/', '/v5/looks/']);
  assert.equal(ownPath('/files/pages/a.png'), '/files/pages/a.png');
  assert.equal(ownPath('/api/takes/ast_1/frame?t=1'), '/api/takes/ast_1/frame?t=1');
  assert.equal(ownPath('/v5/looks/riso.jpg'), '/v5/looks/riso.jpg');
  assert.equal(ownPath('/files/a%20b.png'), '/files/a%20b.png', 'an encoded space is fine');
  for (const bad of ['/files/', '/api/admin/x', '/v5/other.png', '/filesx/a.png', '//evil.example/x.png', 'https://evil.example/x.png',
    'javascript:alert(1)', '/files/../data/app.db', '/files/%2e%2e/x', '/files/%2E%2E/x', '/files/a%2fb', '/files/a%5cb', '/files/a\\b',
    '/files/%252e%252e/x', '/files/a b.png', '/files/a\nb.png', '', null, undefined, 5, {}]) {
    assert.equal(ownPath(bad), null, `refused: ${String(bad)}`);
  }
});

test('".." is refused only as a whole path segment: a file name that holds two dots is fine', () => {
  assert.equal(ownPath('/files/my..cut.mp4'), '/files/my..cut.mp4');
  assert.equal(ownPath('/files/a..b/c.png'), '/files/a..b/c.png');
  assert.equal(ownPath('/files/clip...mp4'), '/files/clip...mp4');
  for (const bad of ['/files/a/../b', '/files/a/..', '/files/..', '/files/../', '/files/a/..?x=1', '/files/a/..#x']) assert.equal(ownPath(bad), null, bad);
  assert.equal(ownFile('/files/my..cut.mp4'), true);
});

test('ownPath can be narrowed to the folders one screen needs', () => {
  assert.equal(ownPath('/api/takes/a/frame', ['/files/']), null);
  assert.equal(ownPath('/files/a.png', ['/files/']), '/files/a.png');
});

test('ownFile (the Post screen): only /files/ addresses, by the same rules', () => {
  assert.equal(ownFile('/files/r/cover.png'), true);
  assert.equal(ownFile('/api/takes/a/frame'), false);
  assert.equal(ownFile('/files/%252e%252e/x'), false);
  assert.equal(ownFile('/files/../x'), false);
});

test('the Edit preview uses it too: a refused video or poster address draws no video / no poster', () => {
  assert.match(String(previewView_edit({ url: '/files/r/final.mp4', poster: '/api/takes/ast_1/frame?t=1' })), /<video[^>]*src="\/files\/r\/final\.mp4"[^>]*poster="\/api\/takes\/ast_1\/frame\?t=1"/);
  assert.doesNotMatch(String(previewView_edit({ url: '/files/%252e%252e/x.mp4' })), /<video/);
  assert.doesNotMatch(String(previewView_edit({ url: '/files/../x.mp4' })), /<video/);
  assert.doesNotMatch(String(previewView_edit({ url: '/files/r/final.mp4', poster: '/api/takes/%2e%2e/x' })), /poster=/);
  assert.doesNotMatch(String(previewView_edit({ url: '/files/r/final.mp4', poster: '/api/takes/a/../x' })), /poster=/);
});

test('the Post preview and the cover buttons use it: a refused address draws no video and no picture', () => {
  assert.doesNotMatch(String(previewView({ videoUrl: '/files/%252e%252e/x.mp4', posterUrl: '/files/../p.png' })), /<video/);
  const model = coverChoices({ renderId: 'r', chosen: null, runs: [{ run: 'R', candidates: [{ id: '1A', url: '/files/r/%252e/c.png' }, { id: '1B', url: '/files/r/c.png' }] }] });
  const out = String(coverView(model));
  assert.equal((out.match(/<img /g) ?? []).length, 1);
  assert.match(out, /src="\/files\/r\/c\.png"/);
});
