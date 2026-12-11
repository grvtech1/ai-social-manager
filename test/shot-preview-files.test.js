// P1D D3: where the pictures of made shots live, and the confined way to find them (src/looks/preview-files.js).
// Rules: ids and looks are checked before they become a path (nothing leaves the preview folder); a video keeps at most 12 files and
// 40 MB; the files of an older version of the script are dropped; a copy is made only of a real picture.
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_FILES, MAX_BYTES, dropOldVersions, findPreview, previewsRoot, savePreview } from '../src/looks/preview-files.js';
import { paths } from '../src/config.js';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 3)]);

const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-prev-'));
  made.push(dir);
  const root = path.join(dir, 'previews');
  const make = (name, bytes = JPEG) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, bytes);
    return file;
  };
  return { dir, root, make };
}
const shot = (over = {}) => ({ contentId: 'cnt_a', versionId: 'ver_1', lineId: 's1', look: 'screen', ...over });
const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);

test('previewsRoot is a folder of the data folder', () => {
  const root = previewsRoot();
  assert.ok(path.resolve(root).startsWith(path.resolve(paths.data) + path.sep));
});

test('savePreview copies a jpeg into <root>/<video>/<version>/ and findPreview finds it again', () => {
  const s = scratch();
  const from = s.make('page.bin');
  const saved = savePreview({ root: s.root, ...shot(), from });
  assert.equal(saved.bytes, JPEG.length);
  const found = findPreview({ root: s.root, ...shot() });
  assert.ok(found && fs.readFileSync(found).equals(JPEG));
  assert.equal(path.extname(found), '.jpg');
  assert.ok(fs.existsSync(from), 'the source is only copied, never moved');
});

test('a png stays a png; a file that is no picture is refused and nothing is written', () => {
  const s = scratch();
  savePreview({ root: s.root, ...shot(), from: s.make('p.bin', PNG) });
  assert.equal(path.extname(findPreview({ root: s.root, ...shot() })), '.png');
  const other = scratch();
  assert.throws(() => savePreview({ root: other.root, ...shot(), from: other.make('x.bin', Buffer.from('<html>not a picture</html>')) }), (err) => err.code === 'preview_not_picture');
  assert.deepEqual(names(other.root), []);
});

test('saving the same shot again replaces its file (one file for a line and look)', () => {
  const s = scratch();
  savePreview({ root: s.root, ...shot(), from: s.make('a.bin', JPEG) });
  savePreview({ root: s.root, ...shot(), from: s.make('b.bin', PNG) });
  const files = names(path.join(s.root, 'cnt_a', 'ver_1')).filter((n) => n.includes('.'));
  assert.equal(files.length, 1);
  assert.equal(path.extname(findPreview({ root: s.root, ...shot() })), '.png');
});

test('findPreview: nothing for a shot that was not made, for another look, for another version', () => {
  const s = scratch();
  savePreview({ root: s.root, ...shot(), from: s.make('a.bin') });
  assert.equal(findPreview({ root: s.root, ...shot({ lineId: 's2' }) }), null);
  assert.equal(findPreview({ root: s.root, ...shot({ look: '3d' }) }), null);
  assert.equal(findPreview({ root: s.root, ...shot({ versionId: 'ver_2' }) }), null);
  assert.equal(findPreview({ root: path.join(s.dir, 'nowhere'), ...shot() }), null);
});

test('traversal is refused: an id or look that is not a plain name never becomes a path', () => {
  const s = scratch();
  fs.mkdirSync(path.join(s.dir, 'secret'), { recursive: true });
  fs.writeFileSync(path.join(s.dir, 'secret', 'v.screen.jpg'), JPEG);
  fs.mkdirSync(s.root, { recursive: true });
  const evil = ['..', '../secret', '..\\secret', 'a/b', 'a\\b', '', '.', 'x\u0000y', 'a b', '%2e%2e', 'a'.repeat(81)];
  for (const bad of evil) {
    for (const field of ['contentId', 'versionId', 'lineId']) {
      assert.equal(findPreview({ root: s.root, ...shot({ [field]: bad }) }), null, `${field} = ${JSON.stringify(bad)}`);
      assert.throws(() => savePreview({ root: s.root, ...shot({ [field]: bad }), from: s.make('a.bin') }), (err) => err.code === 'validation_failed', `${field} = ${JSON.stringify(bad)}`);
    }
  }
  for (const bad of ['', '..', 'banana', '../secret', 'screen/../../x']) {
    assert.equal(findPreview({ root: s.root, ...shot({ look: bad }) }), null, bad);
  }
  assert.deepEqual(names(path.join(s.dir, 'secret')), ['v.screen.jpg']);
});

test('a link inside the folder that leaves it is not followed', (t) => {
  const s = scratch();
  const outside = path.join(s.dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 's1.screen.jpg'), JPEG);
  fs.mkdirSync(path.join(s.root, 'cnt_a'), { recursive: true });
  try {
    fs.symlinkSync(outside, path.join(s.root, 'cnt_a', 'ver_1'), 'junction');
  } catch {
    t.skip('this PC does not allow links');
    return;
  }
  assert.equal(findPreview({ root: s.root, ...shot() }), null);
});

test('a video keeps at most MAX_FILES files: the oldest of this version go first; the new one stays', () => {
  const s = scratch();
  const n = MAX_FILES + 3;
  for (let i = 1; i <= n; i += 1) {
    savePreview({ root: s.root, ...shot({ lineId: `s${i}` }), from: s.make(`p${i}.bin`) });
    const file = findPreview({ root: s.root, ...shot({ lineId: `s${i}` }) });
    fs.utimesSync(file, new Date(Date.now() - (n - i) * 1000), new Date(Date.now() - (n - i) * 1000));
  }
  const left = fs.readdirSync(path.join(s.root, 'cnt_a', 'ver_1'));
  assert.equal(left.length, MAX_FILES);
  assert.ok(findPreview({ root: s.root, ...shot({ lineId: `s${n}` }) }), 'the newest stays');
  assert.equal(findPreview({ root: s.root, ...shot({ lineId: 's1' }) }), null, 'the oldest went');
});

test('a video keeps at most MAX_BYTES; one picture bigger than that is refused', () => {
  const s = scratch();
  assert.ok(MAX_BYTES >= 1024 * 1024);
  const big = Buffer.concat([JPEG, Buffer.alloc(300, 1)]);
  savePreview({ root: s.root, ...shot({ lineId: 's1' }), from: s.make('a.bin', big), maxBytes: 700 });
  savePreview({ root: s.root, ...shot({ lineId: 's2' }), from: s.make('b.bin', big), maxBytes: 700 });
  savePreview({ root: s.root, ...shot({ lineId: 's3' }), from: s.make('c.bin', big), maxBytes: 700 });
  const total = fs.readdirSync(path.join(s.root, 'cnt_a', 'ver_1')).reduce((sum, f) => sum + fs.statSync(path.join(s.root, 'cnt_a', 'ver_1', f)).size, 0);
  assert.ok(total <= 700, `kept ${total} bytes`);
  assert.ok(findPreview({ root: s.root, ...shot({ lineId: 's3' }) }), 'the new one stays');
  assert.throws(() => savePreview({ root: s.root, ...shot({ lineId: 's4' }), from: s.make('d.bin', big), maxBytes: 100 }), (err) => err.code === 'preview_too_big' && err.status === 413);
});

test('another video is never touched by the caps or the clean-up', () => {
  const s = scratch();
  savePreview({ root: s.root, ...shot({ contentId: 'cnt_b' }), from: s.make('b.bin') });
  for (let i = 1; i <= MAX_FILES + 2; i += 1) savePreview({ root: s.root, ...shot({ lineId: `s${i}` }), from: s.make(`p${i}.bin`) });
  dropOldVersions({ root: s.root, contentId: 'cnt_a', keepVersionId: 'ver_9' });
  assert.ok(findPreview({ root: s.root, ...shot({ contentId: 'cnt_b' }) }));
});

test('files of an older version are dropped when a newer version saves one', () => {
  const s = scratch();
  savePreview({ root: s.root, ...shot({ versionId: 'ver_1' }), from: s.make('a.bin') });
  savePreview({ root: s.root, ...shot({ versionId: 'ver_2' }), from: s.make('b.bin') });
  assert.equal(findPreview({ root: s.root, ...shot({ versionId: 'ver_1' }) }), null);
  assert.ok(findPreview({ root: s.root, ...shot({ versionId: 'ver_2' }) }));
  assert.deepEqual(fs.readdirSync(path.join(s.root, 'cnt_a')), ['ver_2']);
});

test('dropOldVersions on a video with no folder does nothing, and never throws', () => {
  const s = scratch();
  assert.doesNotThrow(() => dropOldVersions({ root: s.root, contentId: 'cnt_none', keepVersionId: 'ver_1' }));
  assert.doesNotThrow(() => dropOldVersions({ root: s.root, contentId: '../x', keepVersionId: 'ver_1' }));
});
