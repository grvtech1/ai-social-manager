// P1D D5 round 3 (security): where a made clip may be read from. The guard looks at the PATH first (inside the uploads folder, an .mp4)
// and touches the file system only after that, with the real path (a link or junction cannot lead out). A saved row is not trusted.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { clipPath } from '../src/looks/clip-files.js';

const ROOT = path.resolve('uploads-root');
const spy = (real = (p) => p) => {
  const calls = [];
  const native = (p) => { calls.push(p); return real(p); };
  return { calls, fs: { realpathSync: { native } } };
};

test('a good path inside the folder gives its real path; the file system is asked only then', () => {
  const s = spy();
  const file = path.join(ROOT, 'ast_1.mp4');
  assert.equal(clipPath(file, { root: ROOT, fsApi: s.fs }), file);
  assert.ok(s.calls.includes(file) && s.calls.includes(ROOT));
  assert.equal(clipPath(path.join(ROOT, 'ast_2.MP4'), { root: ROOT, fsApi: spy().fs }) !== null, true, 'the extension is not case sensitive');
});

test('a network path, a parent folder, the folder itself, an empty or odd value: refused before any file system call', () => {
  const odd = [
    '\\\\evil.example\\share\\clip.mp4', '//evil.example/share/clip.mp4', path.join(ROOT, '..', 'clip.mp4'), path.join(ROOT, '..', 'uploads-root-2', 'clip.mp4'),
    ROOT, '', null, undefined, 42, {}, 'C:\\other\\clip.mp4',
  ];
  for (const p of odd) {
    const s = spy();
    assert.equal(clipPath(p, { root: ROOT, fsApi: s.fs }), null, String(p));
    assert.deepEqual(s.calls, [], `no file system call for ${String(p)}`);
  }
});

test('a file that is not an .mp4 is refused before any file system call', () => {
  for (const name of ['page.html', 'clip.mp4.html', 'clip', 'clip.exe', 'clip.mp4 ', '.mp4']) {
    const s = spy();
    assert.equal(clipPath(path.join(ROOT, name), { root: ROOT, fsApi: s.fs }), null, name);
    assert.deepEqual(s.calls, [], name);
  }
});

test('a link or junction that leads out of the folder, or a file that is gone, is refused', () => {
  const file = path.join(ROOT, 'ast_1.mp4');
  const out = spy((p) => (p === file ? path.resolve('elsewhere', 'real.mp4') : p));
  assert.equal(clipPath(file, { root: ROOT, fsApi: out.fs }), null);
  const gone = { realpathSync: { native: () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } } };
  assert.equal(clipPath(file, { root: ROOT, fsApi: gone }), null);
});
