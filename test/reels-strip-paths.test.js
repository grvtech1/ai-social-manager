// TDD (review fix L2, 3 Nov 2026): stripAbsPaths must remove the PATH, not everything after it.
// It used to replace "from the drive letter to the end of the line", which erased the real reason of an ffmpeg
// message ("...music.wav: Invalid data found when processing input"). Paths with spaces in a folder name must still be
// stripped whole (test E in reels-render-spawn.test.js).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-strip-paths.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

const { stripAbsPaths } = await import('../src/jobs/reels-render.js');

const CASES = [
  ['reason after the path (backslashes)',
    'Error opening input file C:\\tmp\\proj\\audio\\music.wav: Invalid data found when processing input',
    'Error opening input file <path>: Invalid data found when processing input'],
  ['reason after the path (forward slashes)',
    'C:/tmp/proj/audio/music.wav: Invalid data found when processing input',
    '<path>: Invalid data found when processing input'],
  ['folder with a space in its name',
    'Error reading file C:\\Users\\someone\\Documents\\Deops mentor\\my-project\\scene.json: ENOENT',
    'Error reading file <path>: ENOENT'],
  ['words after the path with no colon',
    'Cannot open C:\\tmp\\proj\\music.wav because it is corrupt',
    'Cannot open <path> because it is corrupt'],
  ['two paths in one line',
    'Impossible to open C:\\a\\b.wav and D:\\c\\d.wav: No such file',
    'Impossible to open <path> and <path>: No such file'],
  ['quoted path (the quote ends it)',
    "Impossible to open 'C:\\a b\\c.wav': Permission denied",
    "Impossible to open '<path>': Permission denied"],
  ['path at the end of the line',
    'could not write C:\\tmp\\out.wav',
    'could not write <path>'],
  ['UNC path with the reason after it',
    'Cannot read \\\\server\\share\\dir\\x.wav: Access is denied',
    'Cannot read <path>: Access is denied'],
  ['only the first line is touched, the next line is kept',
    'first C:\\x\\y.wav: bad\nsecond line stays',
    'first <path>: bad\nsecond line stays'],
  ['no path, nothing changes', 'Invalid data found when processing input', 'Invalid data found when processing input'],
  // round 2 L4: file: URLs (what node prints for a failed import) and forward-slash UNC paths
  ['file: URL with a drive', 'Cannot find module file:///C:/Users/someone/reels/a.js imported from x', 'Cannot find module <path> imported from x'],
  ['file: URL with a drive and a space in a folder name', 'import("file:///C:/Users/someone/My Docs/a.js") failed', 'import("<path>") failed'],
  ['file: URL in capitals, with a position', 'at FILE:///c:/Users/x/a.js:3:4', 'at <path>:3:4'],
  ['file: URL with a host (a network share)', 'open file://server/share/dir/f.txt: denied', 'open <path>: denied'],
  ['file: URL of a posix path', 'open file:///home/someone/f.txt now', 'open <path> now'],
  ['UNC path with forward slashes', 'copy //server/share/dir/f.txt: denied', 'copy <path>: denied'],
  ['UNC host with only a trailing backslash', 'host \\\\server\\ is down', 'host <path> is down'],
  ['device path with a drive', 'open \\\\?\\C:\\Users\\someone\\x.js now', 'open <path> now'],
  ['device path of a pipe', 'pipe \\\\.\\pipe\\name', 'pipe <path>'],
  ['web addresses and comments are not paths', 'GET https://example.com/a/b failed // note: see docs', 'GET https://example.com/a/b failed // note: see docs'],
];

for (const [name, input, expected] of CASES) {
  test(`stripAbsPaths: ${name}`, () => {
    assert.equal(stripAbsPaths(input), expected);
  });
}

test('stripAbsPaths: a long run of text without separators is handled in linear time (no regex blow-up)', () => {
  const evil = `C:\\${'a '.repeat(20000)}`;
  const t0 = Date.now();
  const out = stripAbsPaths(evil);
  assert.ok(Date.now() - t0 < 500, `took ${Date.now() - t0} ms`);
  assert.ok(!out.includes('C:\\'));
});
